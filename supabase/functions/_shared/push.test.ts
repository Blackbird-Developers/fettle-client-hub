import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkPushReceipts, sendPushToUser } from "./push.ts";

// A stand-in for the service-role client: records what push.ts does to each table.
function fakeAdmin(tables: Record<string, Record<string, unknown>[]>) {
  const calls: { table: string; op: string; args: unknown[] }[] = [];
  const admin = {
    from(table: string) {
      let op = "select";
      const builder: Record<string, unknown> = {};
      const chain = (name: string) => (...args: unknown[]) => {
        if (name === "delete" || name === "insert") op = name;
        calls.push({ table, op: name, args });
        return builder;
      };
      for (const name of ["select", "eq", "lt", "in", "limit", "delete", "insert"]) builder[name] = chain(name);
      builder.maybeSingle = () => Promise.resolve({ data: (tables[table] ?? [])[0] ?? null, error: null });
      builder.then = (resolve: (value: unknown) => unknown) =>
        resolve({ data: op === "select" ? tables[table] ?? [] : null, error: null });
      return builder;
    },
  };
  return { admin, calls };
}

const expoReply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

describe("push", () => {
  beforeEach(() => {
    vi.stubGlobal("Deno", { env: { get: () => undefined } });
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends the Android channel and high priority, and keeps ticket ids", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      expoReply({
        data: [
          { status: "ok", id: "ticket-1" },
          { status: "error", message: "bad", details: { error: "DeviceNotRegistered" } },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { admin, calls } = fakeAdmin({
      profiles: [{ notification_preferences: {} }],
      device_tokens: [{ expo_push_token: "ExponentPushToken[aaa]" }, { expo_push_token: "ExponentPushToken[bbb]" }],
    });

    const delivered = await sendPushToUser(admin, "user-1", "session_reminders", {
      title: "Session reminder",
      body: "Tomorrow at 10:00.",
      path: "sessions/123",
    });

    expect(delivered).toBe(1);
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent[0]).toMatchObject({
      to: "ExponentPushToken[aaa]",
      channelId: "default",
      priority: "high",
      data: { url: "myfettle://sessions/123" },
    });
    expect(calls).toContainEqual({
      table: "push_tickets",
      op: "insert",
      args: [[{ ticket_id: "ticket-1", expo_push_token: "ExponentPushToken[aaa]" }]],
    });
    expect(calls).toContainEqual({ table: "device_tokens", op: "in", args: ["expo_push_token", ["ExponentPushToken[bbb]"]] });
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("Expo ticket error"));
  });

  it("logs receipt errors, removes dead tokens and clears checked tickets", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      expoReply({
        data: {
          "ticket-1": { status: "ok" },
          "ticket-2": { status: "error", message: "no key", details: { error: "InvalidCredentials" } },
          "ticket-3": { status: "error", details: { error: "DeviceNotRegistered" } },
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { admin, calls } = fakeAdmin({
      push_tickets: [
        { ticket_id: "ticket-1", expo_push_token: "ExponentPushToken[aaa]" },
        { ticket_id: "ticket-2", expo_push_token: "ExponentPushToken[bbb]" },
        { ticket_id: "ticket-3", expo_push_token: "ExponentPushToken[ccc]" },
        { ticket_id: "ticket-4", expo_push_token: "ExponentPushToken[ddd]" },
      ],
    });

    const result = await checkPushReceipts(admin);

    expect(result).toEqual({ checked: 3, errors: 2 });
    expect(fetchMock.mock.calls[0][0]).toContain("/push/getReceipts");
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("InvalidCredentials"));
    expect(calls).toContainEqual({ table: "device_tokens", op: "in", args: ["expo_push_token", ["ExponentPushToken[ccc]"]] });
    // ticket-4 had no receipt yet, so it stays for the next run.
    expect(calls).toContainEqual({ table: "push_tickets", op: "in", args: ["ticket_id", ["ticket-1", "ticket-2", "ticket-3"]] });
  });

  it("never throws when Expo is down", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network")));
    const { admin } = fakeAdmin({ push_tickets: [{ ticket_id: "ticket-1", expo_push_token: "ExponentPushToken[aaa]" }] });
    await expect(checkPushReceipts(admin)).resolves.toEqual({ checked: 0, errors: 0 });
  });
});

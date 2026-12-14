import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchAppNotificationSettings,
  readNotificationPreferences,
  saveNotificationPreferences,
  withNotificationPreference,
} from "./notificationPreferences";

type Op = [string, unknown[]];
type Result = { data: unknown; error: unknown; count?: number | null };

// A stand-in for the Supabase query builder: records each chained call and
// resolves to whatever respond() returns for that table.
const h = vi.hoisted(() => {
  const state = {
    calls: [] as { table: string; ops: [string, unknown[]][] }[],
    respond: (_table: string, _ops: [string, unknown[]][]): unknown => ({ data: null, error: null }),
  };
  function from(table: string) {
    const ops: [string, unknown[]][] = [];
    state.calls.push({ table, ops });
    const builder: Record<string, unknown> = {};
    for (const name of ["select", "update", "eq", "maybeSingle"]) {
      builder[name] = (...args: unknown[]) => {
        ops.push([name, args]);
        return builder;
      };
    }
    builder.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(state.respond(table, ops)).then(resolve, reject);
    return builder;
  }
  return { state, from };
});

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: h.from } }));

function respondWith(byTable: Record<string, Result>) {
  h.state.respond = (table: string) => byTable[table];
}

beforeEach(() => {
  h.state.calls = [];
  respondWith({});
});

describe("readNotificationPreferences", () => {
  it("treats missing keys as on, like the push sender does", () => {
    expect(readNotificationPreferences({})).toEqual({
      session_reminders: true,
      booking_updates: true,
      payment_reminders: true,
      credit_updates: true,
    });
  });

  it("only an explicit false switches one off", () => {
    expect(
      readNotificationPreferences({ session_reminders: false, booking_updates: "no", payment_reminders: null }),
    ).toEqual({
      session_reminders: false,
      booking_updates: true,
      payment_reminders: true,
      credit_updates: true,
    });
  });

  it("copes with a value that isn't an object", () => {
    expect(readNotificationPreferences(null).credit_updates).toBe(true);
    expect(readNotificationPreferences([false]).session_reminders).toBe(true);
  });
});

describe("withNotificationPreference", () => {
  it("writes all four keys and keeps keys it doesn't know", () => {
    expect(withNotificationPreference({ quiet_hours: "22-07", credit_updates: false }, "session_reminders", false)).toEqual({
      quiet_hours: "22-07",
      session_reminders: false,
      booking_updates: true,
      payment_reminders: true,
      credit_updates: false,
    });
  });
});

describe("fetchAppNotificationSettings", () => {
  it("reports the app and the saved settings for a client with a phone registered", async () => {
    respondWith({
      device_tokens: { data: null, error: null, count: 1 },
      profiles: { data: { notification_preferences: { payment_reminders: false } }, error: null },
    });

    const settings = await fetchAppNotificationSettings("user-1");

    expect(settings.hasApp).toBe(true);
    expect(settings.raw).toEqual({ payment_reminders: false });
    expect(settings.preferences.payment_reminders).toBe(false);
    expect(settings.preferences.session_reminders).toBe(true);

    const devices = h.state.calls.find((c) => c.table === "device_tokens");
    expect(devices?.ops).toEqual([
      ["select", ["id", { count: "exact", head: true }]],
      ["eq", ["user_id", "user-1"]],
    ]);
    const profile = h.state.calls.find((c) => c.table === "profiles");
    expect(profile?.ops).toContainEqual(["eq", ["user_id", "user-1"]]);
  });

  it("reports no app when no phone is registered", async () => {
    respondWith({
      device_tokens: { data: null, error: null, count: 0 },
      profiles: { data: { notification_preferences: {} }, error: null },
    });

    expect((await fetchAppNotificationSettings("user-1")).hasApp).toBe(false);
  });

  it("throws when either read fails", async () => {
    respondWith({
      device_tokens: { data: null, error: { message: "denied" }, count: null },
      profiles: { data: null, error: null },
    });

    await expect(fetchAppNotificationSettings("user-1")).rejects.toEqual({ message: "denied" });
  });
});

describe("saveNotificationPreferences", () => {
  const next = { session_reminders: false, booking_updates: true, payment_reminders: true, credit_updates: true };

  it("updates the client's own profile row", async () => {
    respondWith({ profiles: { data: [{ notification_preferences: next }], error: null } });

    await saveNotificationPreferences("user-1", next);

    const ops: Op[] = h.state.calls[0].ops;
    expect(h.state.calls[0].table).toBe("profiles");
    expect(ops).toEqual([
      ["update", [{ notification_preferences: next }]],
      ["eq", ["user_id", "user-1"]],
      ["select", ["notification_preferences"]],
    ]);
  });

  it("fails when no row was updated", async () => {
    respondWith({ profiles: { data: [], error: null } });

    await expect(saveNotificationPreferences("user-1", next)).rejects.toThrow("could not be found");
  });

  it("fails when the update is refused", async () => {
    respondWith({ profiles: { data: null, error: { message: "denied" } } });

    await expect(saveNotificationPreferences("user-1", next)).rejects.toEqual({ message: "denied" });
  });
});

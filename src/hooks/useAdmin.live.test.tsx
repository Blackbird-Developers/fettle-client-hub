// @vitest-environment jsdom
import "@/test/setupDom";
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blankFollowup } from "@/lib/customerFollowups";
import { useLiveToContactCount, useUpdateFollowup } from "./useAdmin";

const db = vi.hoisted(() => ({ followups: [] as unknown[], saves: [] as unknown[], isAdmin: true, rpcError: null as { code: string } | null }));

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "admin-1" } }) }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: async (name: string, args?: unknown) => {
      if (name !== "mark_customer_contacted") return { data: db.isAdmin, error: null };
      if (db.rpcError) return { data: null, error: db.rpcError };
      db.saves.push({ name, args });
      return { data: { customer_key: "email:a@example.com", contacted: true }, error: null };
    },
    auth: { getSession: async () => ({ data: { session: { access_token: "token" } } }) },
    from: () => ({
      select: async () => ({ data: db.followups, error: null }),
      upsert: (row: unknown) => {
        db.saves.push(row);
        return { select: () => ({ single: async () => ({ data: row, error: null }) }) };
      },
    }),
  },
}));

const fetchMock = vi.fn();
const MIN = 60_000;
const ended = (id: number, minutesAgo: number, nextAt: number | null = null) => ({
  id,
  customerKey: `email:c${id}@example.com`,
  startsAt: Date.now() - (minutesAgo + 50) * MIN,
  endsAt: Date.now() - minutesAgo * MIN,
  nextAt,
});

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient();
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  Object.assign(db, { followups: [], saves: [], isAdmin: true, rpcError: null });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe("useLiveToContactCount", () => {
  const respond = (sessions: unknown[]) =>
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ sessions, incompleteDates: [] }) });

  it("counts clients with nothing booked next and no contact since their session", async () => {
    respond([ended(1, 5), ended(2, 60), ended(3, 90, Date.now() + 9999 * MIN), ended(4, -20)]);
    db.followups = [
      { ...blankFollowup("email:c2@example.com"), contacted: true, contacted_at: new Date().toISOString() },
    ];
    const { result } = renderHook(() => useLiveToContactCount(), { wrapper });
    await waitFor(() => expect(result.current).toBe(1));
  });

  it("asks for nothing when the signed-in person isn't an admin", async () => {
    db.isAdmin = false;
    const { result } = renderHook(() => useLiveToContactCount(), { wrapper });
    await new Promise((r) => setTimeout(r, 30));
    expect(result.current).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("useUpdateFollowup", () => {
  const save = async (contactedAgain?: boolean) => {
    const { result } = renderHook(() => useUpdateFollowup(), { wrapper });
    await act(() =>
      result.current.mutateAsync({ customerKey: "email:a@example.com", patch: { contacted: true }, contactedAgain })
    );
    return db.saves;
  };

  it("saves a new time when they were already marked for an earlier session", async () => {
    expect(await save(true)).toEqual([
      { name: "mark_customer_contacted", args: { p_customer_key: "email:a@example.com" } },
    ]);
  });

  it("takes the old mark off first if the database update isn't applied yet", async () => {
    db.rpcError = { code: "PGRST202" };
    expect(await save(true)).toEqual([
      { customer_key: "email:a@example.com", contacted: false },
      { customer_key: "email:a@example.com", contacted: true },
    ]);
  });

  it("saves once otherwise", async () => {
    expect(await save()).toEqual([{ customer_key: "email:a@example.com", contacted: true }]);
  });

  it("reloads the sales tasks and the no-answer list too", async () => {
    const client = new QueryClient();
    const reloaded = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useUpdateFollowup(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await act(() => result.current.mutateAsync({ customerKey: "email:a@example.com", patch: { contacted: true } }));
    expect(reloaded.mock.calls.map(([filters]) => filters?.queryKey?.[0]).sort()).toEqual([
      "customer-contact-history",
      "customer-followups",
      "no-answer-sequences",
      "sales-tasks",
    ]);
  });
});

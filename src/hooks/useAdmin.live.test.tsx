// @vitest-environment jsdom
import "@/test/setupDom";
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blankFollowup } from "@/lib/customerFollowups";
import { useLiveToContactCount, useUpdateFollowup } from "./useAdmin";

const db = vi.hoisted(() => ({ followups: [] as unknown[], saves: [] as unknown[], isAdmin: true }));

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "admin-1" } }) }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: async () => ({ data: db.isAdmin, error: null }),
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
  Object.assign(db, { followups: [], saves: [], isAdmin: true });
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

  it("takes off an earlier session's mark first, so the new one is dated", async () => {
    expect(await save(true)).toEqual([
      { customer_key: "email:a@example.com", contacted: false },
      { customer_key: "email:a@example.com", contacted: true },
    ]);
  });

  it("saves once otherwise", async () => {
    expect(await save()).toEqual([{ customer_key: "email:a@example.com", contacted: true }]);
  });
});

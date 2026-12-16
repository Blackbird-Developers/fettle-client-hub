// @vitest-environment jsdom
import "@/test/setupDom";
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONTACT_MUTATION_KEY, reloadContactAfterSave } from "@/lib/contactSync";
import { CONTACT_SYNC_DELAY_MS, useContactSync } from "./useContactSync";

const live = vi.hoisted(() => ({
  isAdmin: true,
  filter: null as unknown,
  changed: () => {},
  status: (_status: string) => {},
  removed: 0,
}));

vi.mock("@/hooks/useAdmin", () => ({ useIsAdmin: () => ({ data: live.isAdmin }) }));
vi.mock("@/integrations/supabase/client", () => {
  const channel = {
    on: (_type: string, filter: unknown, callback: () => void) => {
      live.filter = filter;
      live.changed = callback;
      return channel;
    },
    subscribe: (callback: (status: string) => void) => {
      live.status = callback;
      return channel;
    },
  };
  return { supabase: { channel: () => channel, removeChannel: () => live.removed++ } };
});

let client: QueryClient;
let reloaded: ReturnType<typeof vi.spyOn>;
const reloadedKeys = () =>
  (reloaded.mock.calls as unknown as [{ queryKey: string[] }][]).map(([filters]) => filters.queryKey[0]).sort();
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
const EVERYTHING = ["customer-contact-history", "customer-followups", "no-answer-sequences", "sales-tasks"];
/** A save that stays in progress. */
const startSave = () =>
  void client.getMutationCache().build(client, {
    mutationKey: CONTACT_MUTATION_KEY,
    mutationFn: () => new Promise(() => {}),
  }).execute(undefined);

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(live, { isAdmin: true, filter: null, removed: 0, changed: () => {}, status: () => {} });
  client = new QueryClient();
  reloaded = vi.spyOn(client, "invalidateQueries");
});
afterEach(() => vi.useRealTimers());

describe("useContactSync", () => {
  it("reloads contact status, history, sequences and tasks once for changes close together", () => {
    renderHook(() => useContactSync(), { wrapper });
    expect(live.filter).toEqual({ event: "INSERT", schema: "public", table: "admin_contact_pings" });
    act(() => {
      live.changed();
      live.changed();
      vi.advanceTimersByTime(CONTACT_SYNC_DELAY_MS);
    });
    expect(reloadedKeys()).toEqual(EVERYTHING);
  });

  it("catches up after a dropped connection, but not on the first one", () => {
    renderHook(() => useContactSync(), { wrapper });
    act(() => {
      live.status("SUBSCRIBED");
      vi.advanceTimersByTime(CONTACT_SYNC_DELAY_MS);
    });
    expect(reloaded).not.toHaveBeenCalled();
    act(() => {
      live.status("CHANNEL_ERROR");
      live.status("SUBSCRIBED");
      vi.advanceTimersByTime(CONTACT_SYNC_DELAY_MS);
    });
    expect(reloadedKeys()).toEqual(EVERYTHING);
  });

  it("leaves the reload to a save that's still in progress", () => {
    renderHook(() => useContactSync(), { wrapper });
    startSave();
    act(() => {
      live.changed();
      vi.advanceTimersByTime(CONTACT_SYNC_DELAY_MS);
    });
    expect(reloaded).not.toHaveBeenCalled();
  });

  it("listens only for admins and stops when they leave", () => {
    live.isAdmin = false;
    renderHook(() => useContactSync(), { wrapper }).unmount();
    expect(live.filter).toBeNull();
    live.isAdmin = true;
    renderHook(() => useContactSync(), { wrapper }).unmount();
    expect(live.removed).toBe(1);
  });
});

describe("reloadContactAfterSave", () => {
  it("waits for the last of several saves", () => {
    startSave();
    startSave();
    reloadContactAfterSave(client);
    expect(reloaded).not.toHaveBeenCalled();
    client.getMutationCache().clear();
    startSave();
    reloadContactAfterSave(client);
    expect(reloadedKeys()).toEqual(EVERYTHING);
  });
});

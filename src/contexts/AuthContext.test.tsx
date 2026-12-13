// @vitest-environment jsdom
import "@/test/setupDom";
import { act, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "./AuthContext";

type AuthCallback = (event: string, session: unknown) => void;

const h = vi.hoisted(() => ({
  onAuth: null as null | ((event: string, session: unknown) => void),
  initialSession: null as unknown,
  invoke: vi.fn(async (_fn: string, _options?: unknown) => ({ data: { synced: 0 }, error: null })),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      onAuthStateChange: (cb: AuthCallback) => {
        h.onAuth = cb;
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
      getSession: async () => ({ data: { session: h.initialSession } }),
    },
    from: () => ({
      select: () => ({
        eq: (_col: string, userId: string) => ({
          maybeSingle: async () => ({
            data: { id: "p", user_id: userId, email: "client@example.test", first_name: "Test", last_name: "Client", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, created_at: "" },
            error: null,
          }),
        }),
      }),
    }),
    functions: { invoke: h.invoke },
    rpc: async () => ({ error: null }),
  },
}));

function session(userId: string) {
  // A password sign-in token: { amr: [{ method: "password" }] }.
  const payload = btoa(JSON.stringify({ amr: [{ method: "password", timestamp: 1 }] }));
  return { access_token: `x.${payload}.y`, user: { id: userId, email: `${userId}@example.test`, user_metadata: {} } };
}

const syncCalls = () => h.invoke.mock.calls.filter((call) => call[0] === "sync-acuity-packages").length;

function renderProvider() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthProvider>
        <p>app</p>
      </AuthProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  h.invoke.mockClear();
  h.onAuth = null;
  h.initialSession = null;
});

describe("pulling in bundles bought on fettle.ie", () => {
  it("happens after a password sign-in, which doesn't reload the app", async () => {
    renderProvider();
    await act(async () => {}); // getSession: signed out
    expect(syncCalls()).toBe(0);

    act(() => h.onAuth!("SIGNED_IN", session("u1")));

    await waitFor(() => expect(syncCalls()).toBe(1));
  });

  it("happens once when the app loads already signed in", async () => {
    h.initialSession = session("u1");
    renderProvider();
    act(() => h.onAuth!("INITIAL_SESSION", session("u1")));
    act(() => h.onAuth!("SIGNED_IN", session("u1")));

    await waitFor(() => expect(syncCalls()).toBe(1));
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(syncCalls()).toBe(1);
  });

  it("isn't repeated for the same person in this browser session", async () => {
    renderProvider();
    await act(async () => {});
    act(() => h.onAuth!("SIGNED_IN", session("u1")));
    await waitFor(() => expect(syncCalls()).toBe(1));

    act(() => h.onAuth!("SIGNED_IN", session("u1")));
    act(() => h.onAuth!("TOKEN_REFRESHED", session("u1")));
    await act(async () => new Promise((r) => setTimeout(r, 20)));

    expect(syncCalls()).toBe(1);
  });

  it("runs again when someone else signs in on the same tab", async () => {
    renderProvider();
    await act(async () => {});
    act(() => h.onAuth!("SIGNED_IN", session("u1")));
    await waitFor(() => expect(syncCalls()).toBe(1));

    act(() => h.onAuth!("SIGNED_OUT", null));
    act(() => h.onAuth!("SIGNED_IN", session("u2")));

    await waitFor(() => expect(syncCalls()).toBe(2));
  });

  it("doesn't start on a token refresh alone", async () => {
    renderProvider();
    await act(async () => {});
    act(() => h.onAuth!("TOKEN_REFRESHED", session("u1")));
    await act(async () => new Promise((r) => setTimeout(r, 20)));

    expect(syncCalls()).toBe(0);
  });
});

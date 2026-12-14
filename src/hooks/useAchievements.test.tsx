// @vitest-environment jsdom
import "@/test/setupDom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ReactNode } from "react";
import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACHIEVEMENTS, useAwardAchievement } from "./useAchievements";

const db = vi.hoisted(() => ({ error: null as null | { code: string; message: string } }));

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      insert: () => ({
        select: () => ({
          single: async () => (db.error ? { data: null, error: db.error } : { data: { id: "a1" }, error: null }),
        }),
      }),
    }),
  },
}));

function award() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useAwardAchievement(), { wrapper }).result.current;
}

beforeEach(() => {
  db.error = null;
});

describe("loyalty badges", () => {
  it("uses the same thresholds as the database's insert check", () => {
    const sql = readFileSync(
      resolve(__dirname, "../../supabase/migrations/20261214190000_loyalty_badges_server_check.sql"),
      "utf8"
    );
    const inDatabase = Object.fromEntries(
      [...sql.matchAll(/when '([a-z_]+)' then (\d+)/g)].map((m) => [m[1], Number(m[2])])
    );
    const inApp = Object.fromEntries(
      ACHIEVEMENTS.filter((a) => a.type === "sessions").map((a) => [a.id, a.threshold])
    );
    expect(inDatabase).toEqual(inApp);
  });

  it("treats a badge the database refuses as nothing to award", async () => {
    db.error = { code: "42501", message: "new row violates row-level security policy" };
    await expect(award().mutateAsync("ten_sessions")).resolves.toBeNull();
  });

  it("still ignores a badge that's already there", async () => {
    db.error = { code: "23505", message: "duplicate key" };
    await expect(award().mutateAsync("first_session")).resolves.toBeNull();
  });

  it("reports other errors", async () => {
    db.error = { code: "08006", message: "connection failure" };
    await expect(award().mutateAsync("first_session")).rejects.toMatchObject({ code: "08006" });
  });
});

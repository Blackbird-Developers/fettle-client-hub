// @vitest-environment jsdom
import "@/test/setupDom";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CohortsResponse } from "@/lib/adminCohorts";
import { cohortReport, parseCohortParams } from "../../../../supabase/functions/admin-analytics/cohorts.ts";
import { type SessionRow, buildHistories } from "../../../../supabase/functions/admin-analytics/logic.ts";
import { CohortsBoard } from "./CohortsBoard";

const state = vi.hoisted(() => ({ data: null as unknown, queries: [] as string[] }));
vi.mock("@/hooks/useAdmin", () => ({
  useAdminCohorts: (query: string) => {
    state.queries.push(query);
    return { data: state.data, error: null, isPending: false, isFetching: false, refetch: vi.fn() };
  },
}));

const NOW = Date.now();
const DAY = 86_400_000;
let id = 1;
const s = (c: string, daysAgo: number): SessionRow => ({
  id: id++, customerKey: `email:${c}@example.com`, at: NOW - daysAgo * DAY, createdAt: NOW - (daysAgo + 7) * DAY, kind: "therapy",
  bookedByClient: true, calendarId: 1, canceled: false, category: "individual", bookingSource: "website",
});

function response(): CohortsResponse {
  const params = parseCohortParams(new URLSearchParams("count=6"));
  if (typeof params === "string") throw new Error(params);
  const rows = [s("a", 100), s("a", 93), s("a", 60), s("b", 95)];
  const report = cohortReport({ histories: buildHistories(rows), extras: { bundleSessionIds: new Set(), freeCalls: new Map(), portalEmails: new Set() }, calendars: [{ id: 1, name: "Therapist One" }], params, now: NOW });
  return { generatedAt: "", data: { lastRefreshedAt: new Date().toISOString(), historyComplete: true, historyFrom: null }, params, ...report };
}

let location = "";
function Probe() {
  location = useLocation().search;
  return null;
}

beforeEach(() => {
  cleanup();
  state.queries = [];
  state.data = response();
});

describe("CohortsBoard", () => {
  it("shows the grid with an all-cohorts row and asks for the settings in the URL", () => {
    render(
      <MemoryRouter initialEntries={["/admin/churn/cohorts?count=6&service=couples"]}>
        <CohortsBoard />
        <Probe />
      </MemoryRouter>
    );
    expect(state.queries.at(-1)).toBe("action=cohorts&count=6&service=couples");
    const grid = screen.getByRole("heading", { name: "Retention by starting month" }).closest("section")!;
    const allRow = within(grid).getByText("All cohorts").closest("tr")!;
    expect(within(allRow).getByText("2")).toBeTruthy();
    expect(within(allRow).getAllByText("100%").length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: "What goes with coming back" })).toBeTruthy();
    expect(location).toBe("?count=6&service=couples");
  });

  it("says when the server side isn't deployed yet", () => {
    state.data = { generatedAt: "", progression: {} };
    render(
      <MemoryRouter>
        <CohortsBoard />
      </MemoryRouter>
    );
    expect(screen.getByText("The Cohorts page isn't switched on yet")).toBeTruthy();
  });
});

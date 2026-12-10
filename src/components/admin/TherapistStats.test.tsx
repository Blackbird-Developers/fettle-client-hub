// @vitest-environment jsdom
import "@/test/setupDom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TherapistPage, TherapistsTable } from "./TherapistStats";
import type { TherapistStatsResponse } from "@/lib/adminTherapistStats";
import { buildHistories, type SessionRow } from "../../../supabase/functions/admin-analytics/logic.ts";
import { therapistStatsReport } from "../../../supabase/functions/admin-analytics/therapistStats.ts";

const at = (iso: string) => Date.parse(iso);
const DAY = 86400000;
const row = (id: number, key: string, when: number, calendarId: number): SessionRow => ({
  id,
  customerKey: key,
  at: when,
  createdAt: when - DAY,
  kind: "therapy",
  bookedByClient: true,
  calendarId,
  canceled: false,
  category: "individual",
  bookingSource: "hub",
});

function response(calendarId: number | null): TherapistStatsResponse {
  const start = at("2026-08-03T10:00:00Z");
  const report = therapistStatsReport({
    histories: buildHistories([
      ...[0, 1, 2, 3].map((w) => row(10 + w, "email:a@x.ie", start + w * 7 * DAY, 1)),
      row(20, "email:b@x.ie", start, 1),
      row(30, "email:c@x.ie", start, 2),
      row(31, "email:c@x.ie", start + 7 * DAY, 2),
    ]),
    followups: new Map(),
    calendars: [
      { id: 1, name: "Lisa Byrne" },
      { id: 2, name: "Mark Ryan" },
    ],
    params: { range: { from: "2026-08-01", to: "2026-09-30" }, calendarId },
    now: at("2026-12-10T12:00:00Z"),
  });
  return { ...report, generatedAt: "2026-12-10T12:00:00Z", data: { lastRefreshedAt: "2026-12-10T11:00:00Z", historyComplete: true, historyFrom: null } };
}

vi.mock("@/hooks/useAdmin", () => ({ useAdminTherapistStats: vi.fn() }));

afterEach(cleanup);

describe("TherapistsTable", () => {
  it("lists every therapist under the Fettle average and opens one", () => {
    const onPick = vi.fn();
    render(<TherapistsTable data={response(null)} onPick={onPick} />);
    expect(screen.getByText("Fettle average")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Lisa Byrne" }));
    expect(onPick).toHaveBeenCalledWith(1);
  });
});

describe("TherapistPage", () => {
  it("shows the therapist's retention, sessions per client and months", () => {
    render(<TherapistPage data={response(1)} calendarId={1} onBack={() => {}} />);
    expect(screen.getByRole("heading", { name: "Lisa Byrne" })).toBeTruthy();
    expect(screen.getByText("Retention rate")).toBeTruthy();
    // Finished clients: 4 sessions and 1 session.
    expect(screen.getByText("2.5")).toBeTruthy();
    expect(screen.getByText("Aug 2026")).toBeTruthy();
    expect(screen.getByText(/Fewer than 10 of Lisa Byrne's clients/)).toBeTruthy();
  });
});

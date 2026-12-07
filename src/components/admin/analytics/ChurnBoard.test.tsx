// @vitest-environment jsdom
import "@/test/setupDom";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChurnCustomer, ChurnResponse } from "@/lib/adminChurn";
import { churnReport, parseChurnParams } from "../../../../supabase/functions/admin-analytics/churn.ts";
import { type SessionRow, buildHistories } from "../../../../supabase/functions/admin-analytics/logic.ts";
import { ChurnBoard } from "./ChurnBoard";

const state = vi.hoisted(() => ({ data: null as unknown, customers: [] as unknown[], queries: [] as string[] }));

vi.mock("@/hooks/useAdmin", () => ({
  useAdminChurn: (query: string) => {
    state.queries.push(query);
    return { data: state.data, error: null, isPending: false, isFetching: false, refetch: vi.fn() };
  },
  useChurnCustomers: (query: string | null) => ({
    data: query ? { generatedAt: "", range: { from: "2026-10-01", to: "2026-10-31" }, customers: state.customers } : undefined,
    error: null,
    isPending: false,
    refetch: vi.fn(),
  }),
  useFollowupsForPage: () => ({ followups: [], unavailable: null, outcomesUnavailable: null }),
}));
vi.mock("@/components/admin/FollowupActions", () => ({ FollowupActions: () => <button type="button">Contact</button> }));

const NOW = Date.parse("2026-12-07T12:00:00Z");
const DAY = 86_400_000;
let id = 1;
const s = (c: string, at: string, over: Partial<SessionRow> = {}): SessionRow => ({
  id: id++, customerKey: `email:${c}@example.com`, at: Date.parse(at), createdAt: Date.parse(at) - 7 * DAY, kind: "therapy",
  bookedByClient: true, calendarId: 1, canceled: false, category: "individual", bookingSource: null, ...over,
});

function response(): ChurnResponse {
  const params = parseChurnParams(new URLSearchParams("from=2026-10-01&to=2026-10-31&compare=off"));
  if (typeof params === "string") throw new Error(params);
  const rows = [s("a", "2026-10-05T10:00Z"), s("b", "2026-10-06T10:00Z", { calendarId: 2 }), s("b", "2026-10-25T10:00Z", { calendarId: 2 }), s("b", "2026-11-10T10:00Z", { calendarId: 2 })];
  const report = churnReport({ histories: buildHistories(rows), followups: new Map(), calendars: [{ id: 1, name: "Therapist One" }, { id: 2, name: "Therapist Two" }], params, now: NOW });
  return { generatedAt: "", data: { lastRefreshedAt: "2026-12-07T09:00:00Z", historyComplete: true, historyFrom: null, reasonsAvailable: true }, params, ...report };
}

const customer: ChurnCustomer = {
  customerKey: "email:a@example.com", name: "Ann Example", email: "a@example.com", phone: null, lastSessionAt: "2026-10-05T10:00:00Z",
  sessionType: "Individual", service: "individual", calendarId: 1, therapist: "Therapist One", sessionNumber: 1, status: "churned",
  churnedOn: "2026-11-04", reasons: ["no_reason"], nextSessionAt: null,
};

beforeEach(() => {
  cleanup();
  state.queries = [];
  state.data = response();
  state.customers = [customer];
});

describe("ChurnBoard", () => {
  it("shows the rate, the service and therapist tables, and asks without a comparison", () => {
    render(<ChurnBoard range={{ from: "2026-10-01", to: "2026-10-31" }} compare={null} />);
    expect(state.queries.at(-1)).toBe("action=churn&from=2026-10-01&to=2026-10-31&compare=off");
    expect(screen.getAllByText("50%").length).toBeGreaterThan(0);
    const therapists = screen.getByRole("heading", { name: "By therapist" }).closest("section")!;
    expect(within(therapists).getByText("Therapist One")).toBeTruthy();
    expect(within(therapists).getAllByText("small sample").length).toBe(2);
    expect(screen.getByText("No reason recorded")).toBeTruthy();
  });

  it("lists the clients behind a number, with contact actions", async () => {
    render(<ChurnBoard range={{ from: "2026-10-01", to: "2026-10-31" }} compare={null} />);
    await userEvent.click(screen.getByRole("button", { name: /Clients lost/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Clients who churned")).toBeTruthy();
    expect(within(dialog).getByText("Ann Example")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Contact" })).toBeTruthy();
  });

  it("says when the server side isn't deployed yet", () => {
    state.data = { generatedAt: "", progression: {} };
    render(<ChurnBoard range={{ from: "2026-10-01", to: "2026-10-31" }} compare={null} />);
    expect(screen.getByText("The Churn tab isn't switched on yet")).toBeTruthy();
  });
});

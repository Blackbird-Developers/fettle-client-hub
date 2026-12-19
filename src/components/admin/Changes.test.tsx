// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type BaseMetricId,
  type ChangesResponse,
  type DailySeries,
  type SiteChange,
  BASE_METRICS,
  dayDiff,
  shiftDate,
} from "../../../supabase/functions/admin-changes/readout";
import { ChangesBody } from "./Changes";

const logMutate = vi.fn();
const removeMutate = vi.fn();
vi.mock("@/hooks/useAdmin", () => ({
  useAdminChanges: () => ({}),
  useLogChange: () => ({ mutate: logMutate, isPending: false }),
  useRemoveChange: () => ({ mutate: removeMutate, isPending: false }),
}));
vi.mock("@/lib/adminAnalytics", () => ({ todayInDublin: () => "2026-12-19" }));

// Sample data only.
const FROM = "2025-11-01";
const TO = "2026-12-18";

/** New clients wobble around 4 a day until 1 Nov 2026 and 10 a day after; everything else is steady. */
function sampleSeries(): DailySeries {
  const length = dayDiff(FROM, TO) + 1;
  const fill = (metric: BaseMetricId, date: string) => {
    const wobble = (Number(date.slice(8)) % 3) - 1;
    if (metric === "new_clients") return (date > "2026-11-01" ? 10 : 4) + wobble;
    if (metric === "website_opened") return 20;
    if (metric === "website_booked") return 2;
    return 5;
  };
  return {
    from: FROM,
    to: TO,
    metrics: Object.fromEntries(
      BASE_METRICS.map((id) => [id, { since: FROM, values: Array.from({ length }, (_, i) => fill(id, shiftDate(FROM, i))) }])
    ) as DailySeries["metrics"],
  };
}

const change = (id: string, changedOn: string, extra: Partial<SiteChange> = {}): SiteChange => ({
  id,
  changedOn,
  area: "website",
  title: `Change ${id}`,
  details: null,
  page: null,
  metric: null,
  link: null,
  source: "history",
  addedBy: null,
  createdAt: "2026-12-19T09:00:00Z",
  ...extra,
});

const DATA: ChangesResponse = {
  generatedAt: "2026-12-19T09:00:00Z",
  series: sampleSeries(),
  changes: [
    change("pricing", "2026-12-16", {
      title: "Pricing page redesign",
      page: "/pricing/ (page 644)",
      metric: "new_clients",
      link: "https://fettle.ie/pricing/",
    }),
    change("email", "2026-12-10", { area: "email", title: "Day-7 check-in email switched on", metric: "bookings" }),
    change("cards", "2026-11-01", { title: "Therapist cards", metric: "new_clients", details: "Clear card design." }),
    change("steady", "2026-10-01", { area: "hub", title: "Steady change", metric: "bookings" }),
  ],
};

const rowOf = (title: string) => screen.getByText(title).closest("tr")!;

describe("ChangesBody", () => {
  beforeEach(() => {
    logMutate.mockReset();
    removeMutate.mockReset();
  });

  it("lists the changes with the figure each should move and its result", () => {
    render(<ChangesBody data={DATA} />);
    expect(screen.getByText("4 changes, newest first. Open one to see every figure around it.")).toBeInTheDocument();

    const cards = within(rowOf("Therapist cards"));
    expect(cards.getByText("1 Nov 2026")).toBeInTheDocument();
    expect(cards.getByText("New clients")).toBeInTheDocument();
    expect(cards.getByText("Went up")).toBeInTheDocument();

    const pricing = within(rowOf("Pricing page redesign"));
    expect(pricing.getByText("Website · /pricing/ (page 644)")).toBeInTheDocument();
    expect(pricing.getByText("Too early: 2 of 14 days")).toBeInTheDocument();

    expect(within(rowOf("Day-7 check-in email switched on")).getByText("Too early: 8 of 14 days")).toBeInTheDocument();
    expect(within(rowOf("Steady change")).getByText("No clear change")).toBeInTheDocument();
  });

  it("says when a change has no figure picked, or no figures before it", () => {
    const data: ChangesResponse = {
      ...DATA,
      changes: [
        change("none", "2026-12-12", { title: "No figure picked" }),
        change("early", "2025-11-05", { title: "Before the figures start", metric: "bookings" }),
      ],
    };
    render(<ChangesBody data={data} />);
    expect(within(rowOf("No figure picked")).getByText("None picked")).toBeInTheDocument();
    const early = within(rowOf("Before the figures start"));
    expect(early.getByText("No figures yet")).toBeInTheDocument();
    expect(early.getByText("No figures to compare")).toBeInTheDocument();
  });

  it("filters the log by where the change was made", async () => {
    const user = userEvent.setup();
    render(<ChangesBody data={DATA} />);
    await user.click(screen.getByRole("button", { name: "Email" }));
    expect(screen.getByText("1 change, newest first. Open one to see every figure around it.")).toBeInTheDocument();
    expect(screen.queryByText("Pricing page redesign")).not.toBeInTheDocument();
    expect(screen.getByText("Day-7 check-in email switched on")).toBeInTheDocument();
  });

  it("opens a change to show every figure, the other changes in its weeks and Christmas", async () => {
    const user = userEvent.setup();
    render(<ChangesBody data={DATA} />);
    await user.click(screen.getByRole("button", { name: "Open Pricing page redesign" }));
    expect(screen.getByText("Before: 2 Dec 2026 to 15 Dec 2026. After: 17 Dec 2026 to 30 Dec 2026. The day itself is left out.")).toBeInTheDocument();
    expect(screen.getByText("These weeks include Christmas, when bookings run unlike other weeks.")).toBeInTheDocument();
    expect(screen.getByText("10 Dec 2026: Day-7 check-in email switched on")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /fettle\.ie\/pricing\// })).toHaveAttribute("href", "https://fettle.ie/pricing/");
    // Every figure, including a rate with its parts.
    const rate = within(screen.getByRole("cell", { name: "Website form conversion" }).closest("tr")!);
    expect(rate.getByText("10.0% (28 of 280)")).toBeInTheDocument();
    expect(rate.getByText("10.0% (4 of 40)")).toBeInTheDocument();
  });

  it("lists the first few other changes in the same weeks, with the rest behind Show all", async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 8 }, (_, i) => change(`n${i}`, `2026-12-0${i + 2}`, { title: `Nearby ${i + 1}` }));
    render(<ChangesBody data={{ ...DATA, changes: [...DATA.changes, ...many] }} />);
    await user.click(screen.getByRole("button", { name: "Open Pricing page redesign" }));
    expect(screen.getByText("9 other changes went live in them:")).toBeInTheDocument();
    // Nearest first: the 10 Dec email, then 9 Dec back to 5 Dec.
    expect(screen.getByText("10 Dec 2026: Day-7 check-in email switched on")).toBeInTheDocument();
    expect(screen.getByText("5 Dec 2026: Nearby 4")).toBeInTheDocument();
    expect(screen.queryByText("2 Dec 2026: Nearby 1")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show all 9" }));
    expect(screen.getByText("2 Dec 2026: Nearby 1")).toBeInTheDocument();
  });

  it("asks before removing a change", async () => {
    const user = userEvent.setup();
    render(<ChangesBody data={DATA} />);
    await user.click(screen.getByRole("button", { name: "Open Therapist cards" }));
    expect(screen.getByText("Clear card design.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove from the log" }));
    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(removeMutate).toHaveBeenCalledWith("cards", expect.anything());
  });

  it("logs a change once it's filled in properly", async () => {
    const user = userEvent.setup();
    render(<ChangesBody data={DATA} />);
    await user.click(screen.getByRole("button", { name: "Log a change" }));
    const dialog = within(screen.getByRole("dialog"));

    await user.click(dialog.getByRole("button", { name: "Log the change" }));
    expect(dialog.getByRole("alert")).toHaveTextContent("Pick where the change was made.");
    expect(logMutate).not.toHaveBeenCalled();

    await user.click(dialog.getByRole("combobox", { name: "Where" }));
    await user.click(screen.getByRole("option", { name: "Website" }));
    await user.type(dialog.getByLabelText("What changed"), "New hero image on the home page");
    await user.click(dialog.getByRole("combobox", { name: "The figure it should move" }));
    await user.click(screen.getByRole("option", { name: "Website form conversion" }));
    await user.type(dialog.getByLabelText("Link (optional)"), "http://fettle.ie/");
    await user.click(dialog.getByRole("button", { name: "Log the change" }));
    expect(dialog.getByRole("alert")).toHaveTextContent("https://");

    await user.clear(dialog.getByLabelText("Link (optional)"));
    await user.type(dialog.getByLabelText("Link (optional)"), "https://fettle.ie/");
    await user.click(dialog.getByRole("button", { name: "Log the change" }));
    expect(logMutate).toHaveBeenCalledWith(
      {
        changedOn: "2026-12-19",
        area: "website",
        title: "New hero image on the home page",
        details: null,
        page: null,
        metric: "website_conversion",
        link: "https://fettle.ie/",
      },
      expect.anything()
    );
  });
});

// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addDaysToKey, dublinDateKey } from "@/lib/booking/time";
import { Availability } from "./Availability";

vi.mock("./AvailabilityInsights", () => ({ AvailabilityInsights: () => <p>Availability vs bookings tab</p> }));

vi.mock("@/hooks/useTherapistDirectory", () => {
  const therapist = (id: number, name: string) => ({ id, name, status: "active", calendarid: String(900 + id), appointmentidindividual: String(id) });
  const therapists = [therapist(1, "Aoife Example"), therapist(2, "Una Walsh"), therapist(3, "Zoe Full")];
  const publicTypeIds = new Set(["1", "2", "3"]);
  return { useTherapistDirectory: () => ({ therapists, publicTypeIds, loading: false, error: null, refetch: vi.fn() }) };
});

const day = (n: number) => addDaysToKey(dublinDateKey(new Date()), n);
const beacon = vi.fn(() => true);
const open: Record<string, number | null> = { "1": 5, "2": 2, "3": null };

beforeEach(() => {
  beacon.mockClear();
  delete (window as { dataLayer?: unknown }).dataLayer;
  Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const p = new URL(url, "https://example.test").searchParams;
    const n = open[p.get("appointmentTypeId")!];
    const date = n === null ? "" : day(n);
    const body = p.get("action") === "get-availability"
      ? date && date.startsWith(p.get("month")!) ? [{ date }] : []
      : p.get("date") === date ? [{ time: `${date}T12:00:00+0000` }] : [];
    return new Response(JSON.stringify(body));
  }));
});

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Availability />
    </QueryClientProvider>
  );
}

describe("Availability", () => {
  it("lists the soonest therapist first and those with nothing open last", async () => {
    renderPage();
    expect(await screen.findByText(/2 of 3 therapists have times/)).toBeInTheDocument();
    const names = screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[0].textContent);
    expect(names).toEqual(["Una Walsh", "Aoife Example", "Zoe Full"]);
    expect(screen.getByText("No open times")).toBeInTheDocument();
  });

  it("never sends booking events", async () => {
    renderPage();
    await screen.findByText(/2 of 3 therapists have times/);
    await userEvent.type(screen.getByLabelText("Search therapist"), "una");
    expect(await screen.findByText(/1 of 1 therapists have times/)).toBeInTheDocument();
    window.dispatchEvent(new Event("pagehide"));
    expect((window as { dataLayer?: unknown }).dataLayer).toBeUndefined();
    expect(beacon).not.toHaveBeenCalled();
    expect(vi.mocked(fetch).mock.calls.every(([u]) => !String(u).includes("track-booking-funnel"))).toBe(true);
  });
});

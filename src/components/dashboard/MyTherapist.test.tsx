// @vitest-environment jsdom
import "@/test/setupDom";
import type { ReactElement } from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MyTherapist } from "./MyTherapist";
import { BookAgainPrompt } from "./BookAgainPrompt";

// Synthetic names and calendars only. 12862331 and 14071650 are the care
// team's calendars (lib/booking/clientTherapists).
const data = vi.hoisted(() => ({
  appointments: [] as { id: number; calendarID: number; calendar: string; type: string; datetime: string; canceled: boolean }[],
}));

vi.mock("@/hooks/useAcuity", () => ({
  useAcuityAppointments: () => ({ appointments: data.appointments, loading: false, error: null, refetch: vi.fn() }),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1", email: "client@example.com" } }) }));
vi.mock("@/hooks/useTherapistImages", () => ({ useTherapistImages: () => ({ images: new Map(), profiles: new Map() }) }));
vi.mock("@/hooks/useUserPackages", () => ({ useActivePackages: () => ({ packages: [], totalRemainingSessions: 0 }) }));
vi.mock("@/hooks/useTherapistDirectory", () => ({ useTherapistRows: () => ({ data: [] }) }));
vi.mock("@/hooks/useReferrals", () => ({ useReferrals: () => ({ data: { balance_cents: 0 } }), formatEuros: () => "€0" }));
vi.mock("@/components/booking/BookingModal", () => ({ BookingModal: () => null }));

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
let nextId = 1;
const appt = (calendarID: number, calendar: string, type: string, ago: number, canceled = false) => ({
  id: nextId++,
  calendarID,
  calendar,
  type,
  datetime: daysAgo(ago),
  canceled,
});
const session = (ago: number, canceled = false) =>
  appt(5000001, "Sam Rivers", "Individual Session with Sam Rivers", ago, canceled);

const renderIn = (ui: ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

beforeEach(() => {
  data.appointments = [];
});

describe("MyTherapist", () => {
  it("lists only the therapist, counting sessions without care calls or cancellations", () => {
    data.appointments = [
      session(40),
      session(30),
      session(20, true),
      appt(12862331, "Care Sample A", "Let's Talk - Finding your Path", 50),
      appt(14071650, "Care Sample B", "Fettle After session care call", 29),
    ];
    renderIn(<MyTherapist />);
    expect(screen.getByText("Your Therapist")).toBeInTheDocument();
    expect(screen.getByText("Sam Rivers")).toBeInTheDocument();
    expect(screen.getByText("2 sessions together")).toBeInTheDocument();
    expect(screen.queryByText(/Care Sample/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Swipe to see all/)).not.toBeInTheDocument();
  });

  it("shows the empty state (no card) when the only appointment was a care call", () => {
    data.appointments = [appt(12862331, "Care Sample A", "Let's Talk - Finding your Path", 3)];
    const { container } = renderIn(<MyTherapist />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("BookAgainPrompt", () => {
  it("offers a rebook with the last therapist, not a later care call", () => {
    data.appointments = [session(30), appt(14071650, "Care Sample B", "Fettle After session care call", 25)];
    renderIn(<BookAgainPrompt />);
    expect(screen.getByText(/since your session with Sam/)).toBeInTheDocument();
    expect(screen.queryByText(/Care/)).not.toBeInTheDocument();
  });

  it("isn't shown to a client whose only appointment was a care call", () => {
    data.appointments = [appt(12862331, "Care Sample A", "Let's Talk - Finding your Path", 30)];
    const { container } = renderIn(<BookAgainPrompt />);
    expect(container).toBeEmptyDOMElement();
  });
});

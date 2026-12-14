// @vitest-environment jsdom
import "@/test/setupDom";
import type { ReactNode } from "react";
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Dashboard from "./Dashboard";

type Appointment = { canceled: boolean; type: string; calendar: string; calendarID: number; datetime: string };
const data = vi.hoisted(() => ({
  appointments: [] as Appointment[],
  loading: false,
  error: null as string | null,
}));

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1", email: "alex@example.com" } }) }));
vi.mock("@/hooks/useAcuity", () => ({
  useAcuityAppointments: () => ({ appointments: data.appointments, loading: data.loading, error: data.error }),
}));
vi.mock("@/components/layout/DashboardLayout", () => ({ DashboardLayout: ({ children }: { children: ReactNode }) => <>{children}</> }));

// Every card is a marker; FirstStepCard and PackagesPromo have their own tests.
// (Plain text in brackets: vi.mock factories run before JSX is available.)
const { marker } = vi.hoisted(() => ({ marker: (name: string) => () => `[${name}]` }));
vi.mock("@/components/dashboard/WelcomeHeader", () => ({ WelcomeHeader: marker("welcome") }));
vi.mock("@/components/dashboard/QuickStats", () => ({ QuickStats: marker("quick stats") }));
vi.mock("@/components/dashboard/UpcomingSessions", () => ({ UpcomingSessions: marker("upcoming sessions") }));
vi.mock("@/components/dashboard/RecentActivity", () => ({ RecentActivity: marker("recent activity") }));
vi.mock("@/components/dashboard/ProgressDashboard", () => ({ ProgressDashboard: marker("progress") }));
vi.mock("@/components/dashboard/PackageSessionsCounter", () => ({ PackageSessionsCounter: marker("bundle sessions") }));
vi.mock("@/components/dashboard/AddBundleCodeCard", () => ({ AddBundleCodeCard: marker("bundle code card") }));
vi.mock("@/components/dashboard/AchievementBadges", () => ({ AchievementBadges: marker("loyalty rewards") }));
vi.mock("@/components/dashboard/MyTherapist", () => ({ MyTherapist: marker("my therapist") }));
vi.mock("@/components/dashboard/BookAgainPrompt", () => ({ BookAgainPrompt: marker("book again") }));
vi.mock("@/components/dashboard/UnpaidSessionsBanner", () => ({ UnpaidSessionsBanner: marker("unpaid banner") }));
vi.mock("@/components/dashboard/InsurancePrompt", () => ({ InsurancePrompt: marker("insurance question") }));
vi.mock("@/components/dashboard/FirstStepCard", () => ({ FirstStepCard: marker("first step") }));
vi.mock("@/components/dashboard/PackagesPromo", () => ({
  PackagesPromo: ({ showCard = true }: { showCard?: boolean }) => (showCard ? "[bundle deals card]" : "[bundle list only]"),
}));

const therapy: Appointment = {
  canceled: false,
  type: "Individual Session with Elaine O'Dwyer",
  calendar: "Elaine O'Dwyer",
  calendarID: 4567890,
  datetime: "2026-12-20T18:00:00+0000",
};
const freeCall: Appointment = { ...therapy, type: "Let's Talk: Free 15 Minute Consultation", calendar: "Alex", calendarID: 1 };

const shown = (name: string) => document.body.textContent?.includes(`[${name}]`) ?? false;

beforeEach(() => {
  data.appointments = [];
  data.loading = false;
  data.error = null;
});

describe("Dashboard", () => {
  it("gives a new client one first step and holds back the cards about paying", () => {
    render(<Dashboard />);

    expect(shown("first step")).toBe(true);
    expect(shown("upcoming sessions")).toBe(false);
    expect(shown("book again")).toBe(false);
    expect(shown("bundle code card")).toBe(false);
    expect(shown("loyalty rewards")).toBe(false);
    // The bundle list still opens from a /packages link.
    expect(shown("bundle list only")).toBe(true);
    expect(shown("bundle deals card")).toBe(false);
    // Kept: the insurance question, bundle sessions, progress.
    expect(shown("insurance question")).toBe(true);
    expect(shown("bundle sessions")).toBe(true);
    expect(shown("progress")).toBe(true);
  });

  it("still counts a client with only a free call or a cancelled session as new", () => {
    data.appointments = [freeCall, { ...therapy, canceled: true }];
    render(<Dashboard />);
    expect(shown("first step")).toBe(true);
  });

  it("shows the full dashboard once the client has booked with a therapist", () => {
    data.appointments = [freeCall, therapy];
    render(<Dashboard />);

    expect(shown("first step")).toBe(false);
    for (const card of ["book again", "upcoming sessions", "bundle code card", "loyalty rewards", "bundle deals card", "insurance question"]) {
      expect(shown(card), card).toBe(true);
    }
  });

  it("keeps the paying cards back while sessions load, so they don't flash up", () => {
    data.loading = true;
    render(<Dashboard />);

    expect(shown("first step")).toBe(false);
    expect(shown("upcoming sessions")).toBe(true);
    expect(shown("bundle code card")).toBe(false);
    expect(shown("loyalty rewards")).toBe(false);
    expect(shown("bundle list only")).toBe(true);
  });

  it("shows the full dashboard if sessions can't be loaded", () => {
    data.error = "Failed to fetch appointments";
    render(<Dashboard />);
    expect(shown("first step")).toBe(false);
    expect(shown("bundle deals card")).toBe(true);
    expect(shown("loyalty rewards")).toBe(true);
  });
});

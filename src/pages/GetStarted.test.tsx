// @vitest-environment jsdom
import "@/test/setupDom";
import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import GetStarted from "./GetStarted";

const data = vi.hoisted(() => ({ credits: 0 }));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u1", email: "alex@example.com" }, profile: { first_name: "Alex" } }),
}));
vi.mock("@/hooks/useUserPackages", () => ({
  useActivePackages: () => ({
    packages: data.credits ? [{ package_id: null, remaining_sessions: data.credits }] : [],
    isLoading: false,
  }),
}));
vi.mock("@/components/layout/DashboardLayout", () => ({ DashboardLayout: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@/components/booking/PackageBookingModal", () => ({ PackageBookingModal: () => null }));

const KEY = "fettle:bundle-funnel";

function startFunnel(therapy: string, category: "individual" | "couples" | "youth") {
  localStorage.setItem(
    KEY,
    JSON.stringify({ therapy, bundleSize: null, category, packageId: null, appointmentTypeId: null, status: "pending-auth", savedAt: Date.now() })
  );
}

function renderPage() {
  render(
    <MemoryRouter initialEntries={["/get-started"]}>
      <Routes>
        <Route path="/get-started" element={<GetStarted />} />
        <Route path="/book" element={<p>booking wizard</p>} />
        <Route path="/dashboard" element={<p>dashboard page</p>} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  localStorage.clear();
  data.credits = 0;
});

describe("/get-started", () => {
  it("books the first session in the /book wizard, with the topic filled in, and ends the funnel", async () => {
    startFunnel("anxiety", "individual");
    data.credits = 6;
    const user = userEvent.setup();
    renderPage();

    expect(screen.getByText(/We've filled in anxiety therapy from your bundle/)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Book your first session" });
    expect(link).toHaveAttribute("href", "/book?service=individual&topic=anxiety");
    expect(JSON.parse(localStorage.getItem(KEY)!).status).toBe("active");

    await user.click(link);
    expect(await screen.findByText("booking wizard")).toBeInTheDocument();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("sends couples bundles to the wizard's couples flow", () => {
    startFunnel("marriage", "couples");
    data.credits = 3;
    renderPage();
    expect(screen.getByRole("link", { name: "Book your first session" })).toHaveAttribute("href", "/book?service=couples");
    expect(screen.getByText(/couples therapists who are a good fit/)).toBeInTheDocument();
  });

  it("waits for the bundle before offering to book", () => {
    startFunnel("anxiety", "individual");
    renderPage();
    expect(screen.queryByRole("link", { name: "Book your first session" })).not.toBeInTheDocument();
    expect(screen.getByText("Available as soon as your bundle is ready.")).toBeInTheDocument();
  });
});

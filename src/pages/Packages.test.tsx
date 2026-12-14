// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Packages from "./Packages";
import { PACKAGES_INTENT_KEY } from "@/lib/packagesIntent";

const auth = vi.hoisted(() => ({ user: null as null | { id: string } }));
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: auth.user, loading: false }),
}));

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/packages" element={<Packages />} />
        <Route path="/login" element={<p>login page</p>} />
        <Route path="/dashboard" element={<p>dashboard page</p>} />
        <Route path="/get-started" element={<p>get started page</p>} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  auth.user = null;
});

describe("/packages", () => {
  it("sends a signed-out visitor to sign in, keeping the bundle intent for another tab", async () => {
    renderAt("/packages");

    expect(await screen.findByText("login page")).toBeInTheDocument();
    expect(localStorage.getItem(PACKAGES_INTENT_KEY)).not.toBeNull();
    expect(sessionStorage.getItem("show-packages-modal")).toBeNull();
  });

  it("sends a signed-in client to the dashboard, where the bundle modal opens", async () => {
    auth.user = { id: "u1" };
    renderAt("/packages");

    expect(await screen.findByText("dashboard page")).toBeInTheDocument();
    expect(localStorage.getItem(PACKAGES_INTENT_KEY)).not.toBeNull();
  });

  it("still sends therapy-page bundle links to the funnel, not the bundle modal", async () => {
    renderAt("/packages?bundle=6&therapy=anxiety");

    expect(await screen.findByText("login page")).toBeInTheDocument();
    expect(localStorage.getItem(PACKAGES_INTENT_KEY)).toBeNull();
    expect(localStorage.getItem("fettle:bundle-funnel")).not.toBeNull();
  });

  it("continues the funnel for a client who signed in but hasn't reached /get-started yet", async () => {
    auth.user = { id: "u1" };
    localStorage.setItem("fettle:bundle-funnel", JSON.stringify(funnel("pending-auth")));
    renderAt("/packages");

    expect(await screen.findByText("get started page")).toBeInTheDocument();
  });

  it("shows the bundle list, not /get-started again, once the client has been through it", async () => {
    auth.user = { id: "u1" };
    localStorage.setItem("fettle:bundle-funnel", JSON.stringify(funnel("active")));
    renderAt("/packages");

    expect(await screen.findByText("dashboard page")).toBeInTheDocument();
    expect(localStorage.getItem(PACKAGES_INTENT_KEY)).not.toBeNull();
  });
});

function funnel(status: "pending-auth" | "active") {
  return { therapy: "anxiety", bundleSize: 6, category: "individual", packageId: null, appointmentTypeId: null, status, savedAt: Date.now() };
}

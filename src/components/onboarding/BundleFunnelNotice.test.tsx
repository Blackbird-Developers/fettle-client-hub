// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import { BundleFunnelNotice } from "./BundleFunnelNotice";
import { setPackagesIntent } from "@/lib/packagesIntent";
import { saveBundleFunnelIntent } from "@/lib/bundleFunnel";

function renderNotice(mode: "login" | "signup" | "verify", fallback?: React.ReactNode) {
  render(
    <MemoryRouter>
      <BundleFunnelNotice mode={mode} fallback={fallback} />
    </MemoryRouter>
  );
}

beforeEach(() => localStorage.clear());

describe("BundleFunnelNotice after a plain /packages link", () => {
  beforeEach(() => setPackagesIntent());

  it("on sign-in, says why and offers sign-up up front", () => {
    renderNotice("login");

    expect(screen.getByText("Your session bundle")).toBeInTheDocument();
    expect(screen.getByText(/Sign in to choose your bundle/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "I'm new to Fettle, create an account" })).toHaveAttribute("href", "/signup");
  });

  it("on sign-up and the check-your-email screen, says what comes next", () => {
    renderNotice("signup");
    expect(screen.getByText(/Create your free account, then choose your bundle/)).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("on the check-your-email screen, says the bundles open after verifying", () => {
    renderNotice("verify");
    expect(screen.getByText(/the bundles will open on your dashboard/)).toBeInTheDocument();
  });
});

describe("BundleFunnelNotice", () => {
  it("prefers the therapy-page bundle, which says which bundle", () => {
    setPackagesIntent();
    saveBundleFunnelIntent({
      therapy: "anxiety",
      bundleSize: 6,
      category: "individual",
      packageId: null,
      appointmentTypeId: null,
    });
    renderNotice("login");

    expect(screen.getByText(/Your .*anxiety therapy/)).toBeInTheDocument();
    expect(screen.queryByText("Your session bundle")).not.toBeInTheDocument();
  });

  it("shows the fallback when there's no bundle link", () => {
    renderNotice("login", <p>fallback here</p>);

    expect(screen.getByText("fallback here")).toBeInTheDocument();
    expect(screen.queryByText(/bundle/)).not.toBeInTheDocument();
  });
});

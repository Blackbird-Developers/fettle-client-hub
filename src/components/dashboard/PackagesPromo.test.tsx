// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen } from "@testing-library/react";
import { setPackagesIntent } from "@/lib/packagesIntent";
import { describe, expect, it, vi } from "vitest";
import { PackagesPromo } from "./PackagesPromo";
import { bundlesInCategory, maxBundleSaving } from "@/lib/sessionBundles";

vi.mock("@/components/booking/PackageBookingModal", () => ({
  PackageBookingModal: ({ open }: { open: boolean }) => (open ? <p>bundle list</p> : null),
}));
vi.mock("@/pages/Packages", () => ({ getAndClearPackagesIntent: () => false }));

const euros = (text: string) => Number(text.replace(/[^\d.]/g, ""));

describe("PackagesPromo", () => {
  it("shows each individual bundle's real saving, never more", () => {
    render(<PackagesPromo />);
    const individual = bundlesInCategory("individual");

    const shown = screen.getAllByText(/^Save €/).map((el) => euros(el.textContent ?? ""));
    expect(shown).toEqual(individual.map((b) => b.savings));
    expect(screen.getByText("Save €13.50")).toBeInTheDocument();
    expect(screen.getByText("Save €42")).toBeInTheDocument();
    expect(screen.getByText("Save €90")).toBeInTheDocument();
  });

  it("claims 'up to' only what its bundles give", () => {
    render(<PackagesPromo />);
    const badge = screen.getByText(/^Save up to/);

    expect(badge).toHaveTextContent("Save up to €90");
    expect(euros(badge.textContent ?? "")).toBeLessThanOrEqual(maxBundleSaving(bundlesInCategory("individual")));
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
  });

  it("gives the single price and the lowest bundle price per session", () => {
    render(<PackagesPromo />);
    expect(screen.getByText(/Individual sessions: €95 each • Packages: from €85\/session/)).toBeInTheDocument();
  });

  it("can hide the card but still opens the bundle list from a /packages link", () => {
    setPackagesIntent();
    render(<PackagesPromo showCard={false} />);
    expect(screen.queryByText("Session Packages")).not.toBeInTheDocument();
    expect(screen.getByText("bundle list")).toBeInTheDocument();
  });
});

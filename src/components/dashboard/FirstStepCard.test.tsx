// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FirstStepCard } from "./FirstStepCard";

const data = vi.hoisted(() => ({ credits: 0 }));
vi.mock("@/hooks/useUserPackages", () => ({ useActivePackages: () => ({ totalRemainingSessions: data.credits }) }));
vi.mock("@/components/bundles/AddBundleCode", () => ({ AddBundleCode: () => <p>bundle code form</p> }));

function renderCard() {
  render(
    <MemoryRouter>
      <FirstStepCard />
    </MemoryRouter>
  );
}

beforeEach(() => {
  data.credits = 0;
});

describe("FirstStepCard", () => {
  it("gives one button into the /book wizard", () => {
    renderCard();
    expect(screen.getByRole("heading", { name: "Book your first session" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Book your first session" })).toHaveAttribute("href", "/book");
    expect(screen.getByRole("link", { name: "Go to My Sessions" })).toHaveAttribute("href", "/sessions");
    expect(screen.queryByText(/in your bundle/)).not.toBeInTheDocument();
  });

  it("mentions bundle sessions the client already has", () => {
    data.credits = 6;
    renderCard();
    expect(screen.getByText(/in your bundle, ready to use when you book/)).toHaveTextContent("You have 6 sessions in your bundle");
  });

  it("opens the bundle code form on request", async () => {
    renderCard();
    const toggle = screen.getByRole("button", { name: /Have a bundle code\? Add it/ });
    expect(screen.queryByText("bundle code form")).not.toBeInTheDocument();
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("bundle code form")).toBeInTheDocument();
  });
});

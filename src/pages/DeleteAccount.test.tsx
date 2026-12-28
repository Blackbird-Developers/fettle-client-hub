// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import DeleteAccount from "./DeleteAccount";

describe("Delete account page", () => {
  it("opens without signing in and says how to delete, what goes and what is kept", () => {
    render(
      <MemoryRouter initialEntries={["/delete-account"]}>
        <DeleteAccount />
      </MemoryRouter>
    );

    expect(screen.getByRole("heading", { name: "Delete your MyFettle account" })).toBeInTheDocument();
    expect(screen.getByText("Type DELETE MY ACCOUNT to confirm.")).toBeInTheDocument();
    expect(screen.getByText("What is deleted")).toBeInTheDocument();
    expect(screen.getByText("What we keep")).toBeInTheDocument();
    expect(screen.getByText(/any referral credit you haven't used/)).toBeInTheDocument();
    expect(screen.getByText(/Fettle: Therapy for All/)).toBeInTheDocument();
    expect(screen.getByText(/7 years after your last session/)).toBeInTheDocument();
    expect(screen.getByText("Sessions left on a bundle")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "hello@fettle.ie" })).toHaveAttribute(
      "href",
      "mailto:hello@fettle.ie?subject=Delete%20my%20MyFettle%20account"
    );
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
  });
});

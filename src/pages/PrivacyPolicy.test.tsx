// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import PrivacyPolicy from "./PrivacyPolicy";

describe("Privacy policy", () => {
  it("covers the app, and its date only changes when the wording does", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2030-05-01T12:00:00Z"));
    render(
      <MemoryRouter>
        <PrivacyPolicy />
      </MemoryRouter>
    );
    vi.useRealTimers();

    expect(screen.getByText("The MyFettle app")).toBeInTheDocument();
    expect(screen.getByText(/we store an identifier for your phone/)).toBeInTheDocument();
    expect(screen.getByText(/their partner's name and, if they choose, pronouns/)).toBeInTheDocument();
    expect(screen.getByText(/Last updated:/)).not.toHaveTextContent("2030");
    expect(screen.getByText(/7 years after your last session/)).toBeInTheDocument();
    expect(screen.getByText(/01 913 1090/)).toBeInTheDocument();
  });
});

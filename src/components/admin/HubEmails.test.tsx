// @vitest-environment jsdom
import "@/test/setupDom";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { HubEmails } from "./HubEmails";

function Location() {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
}

function renderPage(path = "/admin/email/hub") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <HubEmails />
      <Location />
    </MemoryRouter>
  );
}

const list = () => screen.getByRole("navigation", { name: "Hub emails" });

describe("HubEmails", () => {
  it("lists the hub's emails and opens the first one", () => {
    renderPage();
    expect(screen.getByText(/13 emails go out from the hub today/)).toBeInTheDocument();
    expect(within(list()).getByRole("button", { name: /Payment reminder/ })).toBeInTheDocument();
    expect(within(list()).getByRole("button", { name: /Booking confirmed: card payment/ })).toHaveAttribute(
      "aria-current",
      "true"
    );
    expect(screen.getByTitle("Preview of Booking confirmed: card payment")).toBeInTheDocument();
  });

  it("opens an email when picked, and keeps it in the address", () => {
    renderPage();
    fireEvent.click(within(list()).getByRole("button", { name: /Payment reminder/ }));
    expect(screen.getByText("Payment reminder for your upcoming session")).toBeInTheDocument();
    expect(screen.getByText("unpaid-session-reminders")).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("?email=payment_reminder");
  });

  it("opens the email named in the address", () => {
    renderPage("/admin/email/hub?email=therapist_setup");
    expect(screen.getByText("Your Fettle therapist area is ready")).toBeInTheDocument();
  });

  it("filters by who gets the email", () => {
    renderPage();
    fireEvent.click(screen.getByRole("radio", { name: /Staff/ }));
    expect(within(list()).getAllByRole("button").map((b) => b.querySelector("span span")?.textContent)).toEqual([
      "New live chat",
      "Bundle code refused",
    ]);
  });

  it("explains emails that aren't sent, with no preview", () => {
    renderPage("/admin/email/hub?email=bundle_bought");
    fireEvent.click(screen.getByRole("radio", { name: /Not sent/ }));
    expect(screen.getByText(/a bundle bought in the hub gets no email from the hub/)).toBeInTheDocument();
    expect(screen.getByText("Nothing sends this email, so there's no preview.")).toBeInTheDocument();
    expect(screen.queryByTitle(/Preview of/)).not.toBeInTheDocument();
  });

  it("shows the plain-text version where there is one", () => {
    renderPage("/admin/email/hub?email=booking_confirmed_referral");
    fireEvent.click(screen.getByRole("radio", { name: "Plain text" }));
    expect(screen.getByText(/Paid with your referral credit/)).toBeInTheDocument();
    expect(screen.queryByTitle(/Preview of/)).not.toBeInTheDocument();
  });
});

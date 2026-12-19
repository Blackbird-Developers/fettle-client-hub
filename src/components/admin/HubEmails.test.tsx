// @vitest-environment jsdom
import "@/test/setupDom";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HubEmailCoverage } from "@/hooks/useHubEmailStats";
import type { FirstSessionBookings } from "@/lib/firstSessionBookings";
import type { HubEmailImpactRow } from "@/lib/hubEmailImpact";
import type { HubEmailStatsRow } from "@/lib/hubEmailStats";
import { EMAIL_SWITCH_IDS, type EmailSwitches } from "../../../supabase/functions/admin-hub-emails/switches.ts";
import { HubEmails } from "./HubEmails";

// Made-up figures; the hooks are replaced so nothing is fetched.
const figures = vi.hoisted(() => ({
  stats: { data: undefined as HubEmailStatsRow[] | undefined, isError: false },
  coverage: { data: undefined as HubEmailCoverage | undefined },
  impact: { data: undefined as HubEmailImpactRow[] | undefined, isError: false },
  importer: { mutate: vi.fn(), isPending: false, isSuccess: false, isError: false, data: undefined, error: null },
  switches: { data: undefined as EmailSwitches | undefined, isError: false },
  firstSession: { data: undefined as FirstSessionBookings | undefined, isError: false },
}));
vi.mock("@/hooks/useHubEmailStats", () => ({
  useHubEmailStats: () => figures.stats,
  useHubEmailCoverage: () => figures.coverage,
  useHubEmailImpact: () => figures.impact,
  useImportHubEmails: () => figures.importer,
  useHubEmailSwitches: () => figures.switches,
  useFirstSessionBookings: () => figures.firstSession,
}));

/** The settings in Supabase, all off apart from those given. */
const switchesWith = (on: Partial<EmailSwitches>): EmailSwitches => ({
  ...(Object.fromEntries(EMAIL_SWITCH_IDS.map((id) => [id, false])) as EmailSwitches),
  ...on,
});

const row = (email_type: string, sent: number, extra: Partial<HubEmailStatsRow> = {}): HubEmailStatsRow => ({
  email_type,
  sent,
  failed: 0,
  delivered: sent,
  opened: 0,
  clicked: 0,
  bounced: 0,
  complained: 0,
  recipients: sent,
  imported: 0,
  last_sent: "2026-12-14T08:30:00Z",
  ...extra,
});

beforeEach(() => {
  figures.stats = {
    data: [
      row("payment_reminder", 12, { delivered: 11, opened: 7, clicked: 2, bounced: 1, recipients: 10, failed: 1 }),
      row("booking_confirmed_card", 8, { opened: 4 }),
    ],
    isError: false,
  };
  figures.coverage = {
    data: { hubSince: "2026-12-15T09:00:00Z", liveSince: "2026-12-15T09:00:00Z", imported: 0, portalSince: "2026-10-19T08:30:00Z" },
  };
  figures.impact = {
    data: [
      {
        email_type: "payment_reminder",
        unit: "people",
        window_days: 3,
        counted: 8,
        done: 5,
        waiting: 2,
        unmatched: 0,
        data_as_of: "2026-12-15T21:47:00Z",
      },
      {
        email_type: "booking_confirmed_card",
        unit: "bookings",
        window_days: null,
        counted: 6,
        done: 5,
        waiting: 2,
        unmatched: 0,
        data_as_of: "2026-12-15T21:47:00Z",
      },
    ],
    isError: false,
  };
  figures.importer.mutate.mockReset();
  figures.switches = { data: undefined, isError: false };
  figures.firstSession = { data: undefined, isError: false };
});

/** Made-up bookings after the first-session email. */
const firstSessionFigures = (over: Partial<FirstSessionBookings> = {}): FirstSessionBookings => ({
  email: { clients: 2, booked: 1, waiting: 1, viaLinks: 0, sameTherapist: 1, untagged: 2 },
  holdout: { clients: 0, booked: 0, waiting: 0 },
  failed: 0,
  outcomeDays: 30,
  linksTaggedFrom: "2026-12-19",
  minToCompare: 30,
  dataAsOf: "2026-12-19T07:30:00Z",
  ...over,
});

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
    expect(screen.getByText(/14 emails go out from the hub today/)).toBeInTheDocument();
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

  it("shows an email as sending once its setting in Supabase is on", () => {
    figures.switches = {
      data: switchesWith({ payment_reminder: true, portal_invite_clients: true, checkin: true }),
      isError: false,
    };
    renderPage("/admin/email/hub?email=checkin");
    expect(screen.getByText(/15 emails go out from the hub today/)).toBeInTheDocument();
    const checkin = within(list()).getByRole("button", { name: /Day-7 check-in/ });
    expect(checkin).not.toHaveTextContent("Switched off");
    expect(screen.getByText("On: CHECKIN_EMAILS_LIVE is true in Supabase.")).toBeInTheDocument();
    // Still off in Supabase, so still switched off here.
    expect(within(list()).getByRole("button", { name: /After a first session/ })).toHaveTextContent("Switched off");
  });

  it("shows an email as switched off when its setting in Supabase is off", () => {
    figures.switches = { data: switchesWith({ portal_invite_clients: true }), isError: false };
    renderPage("/admin/email/hub?email=payment_reminder");
    expect(within(list()).getByRole("button", { name: /Payment reminder/ })).toHaveTextContent("Switched off");
    expect(screen.getByText(/Off: each run only reports who it would remind/)).toBeInTheDocument();
  });

  it("explains a bundle email's setting for bookings made outside My Fettle", () => {
    figures.switches = { data: switchesWith({}), isError: false };
    renderPage("/admin/email/hub?email=bundle_low");
    expect(within(list()).getByRole("button", { name: /Bundle running low/ })).not.toHaveTextContent("Switched off");
    expect(screen.getByText(/Other bookings .* don't yet/)).toBeInTheDocument();
  });

  it("falls back to the page's own list, and says so, when the settings can't be read", () => {
    figures.switches = { data: undefined, isError: true };
    renderPage("/admin/email/hub?email=checkin");
    expect(within(list()).getByRole("button", { name: /Day-7 check-in/ })).toHaveTextContent("Switched off");
    expect(screen.getByText(/Couldn't read the setting in Supabase just now/)).toBeInTheDocument();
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

  it("shows how each email did in the chosen period", () => {
    renderPage("/admin/email/hub?email=payment_reminder");
    expect(screen.getByText("Last 30 days: 20 sent, 95% delivered, 58% opened, 11% clicked.")).toBeInTheDocument();
    expect(within(list()).getByRole("button", { name: /Payment reminder/ })).toHaveTextContent("12 sent");
    expect(within(list()).getByRole("button", { name: /Therapist area set-up/ })).toHaveTextContent("0 sent");
    const block = screen.getByRole("region", { name: "Figures" });
    expect(within(block).getByText("to 10 people")).toBeInTheDocument();
    expect(within(block).getByText("64%")).toBeInTheDocument();
    expect(within(block).getByText(/1 more wasn't sent/)).toBeInTheDocument();
    expect(screen.getByText("Counting since 15 Dec 2026.")).toBeInTheDocument();
  });

  it("offers Resend's last 30 days once recording has started, and only until they're in", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Bring in Resend's last 30 days" }));
    expect(figures.importer.mutate).toHaveBeenCalledTimes(1);
  });

  it("says where the early figures came from after the import", () => {
    figures.coverage = {
      data: { hubSince: "2026-11-15T10:00:00Z", liveSince: "2026-12-15T09:00:00Z", imported: 400, portalSince: null },
    };
    renderPage();
    expect(screen.queryByRole("button", { name: /Bring in/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Counting since 15 Nov 2026\. Until 15 Dec 2026 the figures come from Resend's history/)).toBeInTheDocument();
  });

  it("shows no counts before recording starts", () => {
    figures.stats = { data: [], isError: false };
    figures.coverage = { data: { hubSince: null, liveSince: null, imported: 0, portalSince: null } };
    renderPage("/admin/email/hub?email=password_reset");
    expect(screen.queryByRole("button", { name: /Bring in/ })).not.toBeInTheDocument();
    expect(within(list()).getByRole("button", { name: /Password reset/ })).not.toHaveTextContent("sent");
    expect(screen.getByText(/No figures yet/)).toBeInTheDocument();
  });

  it("keeps the page working when the figures can't be loaded", () => {
    figures.stats = { data: undefined, isError: true };
    renderPage();
    expect(screen.getAllByText("Figures aren't available yet.").length).toBeGreaterThan(0);
    expect(screen.getByTitle("Preview of Booking confirmed: card payment")).toBeInTheDocument();
  });

  it("has no figures for the Supabase sign-up email", () => {
    renderPage("/admin/email/hub?email=signup_confirmation");
    expect(screen.getByText("Supabase sends this one, so the hub has no figures for it.")).toBeInTheDocument();
  });

  it("shows what people did after the email", () => {
    renderPage("/admin/email/hub?email=payment_reminder");
    const tile = screen.getByRole("group", { name: "Impact" });
    expect(within(tile).getByText("63%")).toBeInTheDocument();
    expect(within(tile).getByText("Impact: paid for a session within 3 days")).toBeInTheDocument();
    expect(within(tile).getByText("5 of 8 people paid for a session within 3 days.")).toBeInTheDocument();
    expect(within(tile).getByText("2 more people are still inside the 3 days.")).toBeInTheDocument();
    expect(screen.getByText(/not what it caused: some would have done it anyway/)).toBeInTheDocument();
    expect(screen.getByText(/Payments and bookings count up to 15 Dec, 21:47/)).toBeInTheDocument();
  });

  it("explains why staff alerts have no impact figure", () => {
    renderPage("/admin/email/hub?email=chat_alert");
    expect(screen.queryByRole("group", { name: "Impact" })).not.toBeInTheDocument();
    expect(screen.getByText(/doesn't record which chat it was about/)).toBeInTheDocument();
  });

  it("compares every email side by side and opens one from the table", () => {
    renderPage("/admin/email/hub?view=compare");
    const table = screen.getByRole("table");
    const card = within(table).getByRole("button", { name: "Booking confirmed: card payment" }).closest("tr")!;
    expect(within(card).getAllByRole("cell").map((cell) => cell.textContent)).toEqual([
      "Booking confirmed: card paymentClients",
      "8",
      "50%",
      "0%",
      "83%2 still counting",
      "the session went ahead",
    ]);
    const alert = within(table).getByRole("button", { name: "New live chat" }).closest("tr")!;
    expect(alert).toHaveTextContent("Not measured (staff alert)");
    expect(within(table).queryByRole("button", { name: "Confirm your email" })).not.toBeInTheDocument();
    expect(within(table).queryByRole("button", { name: "Bundle bought" })).not.toBeInTheDocument();

    fireEvent.click(within(table).getByRole("button", { name: "Payment reminder" }));
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("?email=payment_reminder");
    expect(screen.getByRole("group", { name: "Impact" })).toBeInTheDocument();
  });

  it("switches between each email and the comparison", () => {
    renderPage();
    fireEvent.click(screen.getByRole("radio", { name: "Compare all" }));
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("?view=compare");
    fireEvent.click(screen.getByRole("radio", { name: "Each email" }));
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows the bookings after the first-session email", () => {
    figures.stats = { data: [row("first_session", 2, { opened: 1 })], isError: false };
    figures.firstSession = { data: firstSessionFigures(), isError: false };
    renderPage("/admin/email/hub?email=first_session");
    const block = screen.getByRole("region", { name: "Bookings after this email" });
    const tile = (label: string) => within(block).getByText(label).parentElement!;
    expect(tile("Booked again")).toHaveTextContent(/^1Booked again50% of 2 people so far$/);
    expect(tile("Through the email")).toHaveTextContent(/^0Through the emailcounted for emails from 19 Dec 2026$/);
    expect(tile("Same therapist")).toHaveTextContent(/^1Same therapistas their first session$/);
    expect(tile("Without the email")).toHaveTextContent(/^n\/aWithout the emailno one in this group yet$/);
    expect(within(block).getByText("1 person who got it is still inside their 30 days.")).toBeInTheDocument();
    expect(within(block).getByText(/The 1 in 5 who get no email show how many/)).toBeInTheDocument();
    expect(within(block).getByText(/Bookings count up to 19 Dec, 07:30/)).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Impact" })).not.toBeInTheDocument();
  });

  it("says so when the first-session bookings can't be loaded", () => {
    figures.stats = { data: [row("first_session", 2)], isError: false };
    figures.firstSession = { data: undefined, isError: true };
    renderPage("/admin/email/hub?email=first_session");
    expect(screen.getByText("Bookings aren't available right now.")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Figures" })).toHaveTextContent("Sent");
  });

  it("shows the first-session email's bookings in the comparison", () => {
    figures.firstSession = { data: firstSessionFigures(), isError: false };
    renderPage("/admin/email/hub?view=compare");
    const table = screen.getByRole("table");
    const first = within(table).getByRole("button", { name: "After a first session" }).closest("tr")!;
    const cells = within(first).getAllByRole("cell").map((cell) => cell.textContent);
    expect(cells.slice(-2)).toEqual(["50%1 still counting", "booked again within 30 days (see the email for the group without it)"]);
    const receipt = within(table).queryByRole("button", { name: /receipt/i })?.closest("tr");
    if (receipt) expect(receipt).not.toHaveTextContent("staff alert");
  });

  it("keeps the figures when impact can't be loaded", () => {
    figures.impact = { data: undefined, isError: true };
    renderPage("/admin/email/hub?email=payment_reminder");
    expect(screen.getByText("Impact isn't available yet.")).toBeInTheDocument();
    expect(screen.getByText("Last 30 days: 20 sent, 95% delivered, 58% opened, 11% clicked.")).toBeInTheDocument();
  });
});

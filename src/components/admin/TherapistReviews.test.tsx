// @vitest-environment jsdom
import "@/test/setupDom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminTherapistReview } from "@/lib/therapistReviews";
import { TherapistReviews } from "./TherapistReviews";

const state = vi.hoisted(() => ({
  rows: [] as unknown[],
  error: null as { code?: string; message: string } | null,
  calls: [] as { fn: string; args?: unknown }[],
}));

vi.mock("@/hooks/useAdmin", () => ({ useIsAdmin: () => ({ data: true }) }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (fn: string, args?: unknown) => {
      state.calls.push({ fn, args });
      if (fn === "admin_therapist_reviews") {
        return { range: () => Promise.resolve({ data: state.error ? null : state.rows, error: state.error }) };
      }
      if (fn === "admin_therapist_review_client") {
        return Promise.resolve({
          data: [{ client_name: "Ann Archer", client_email: "ann@example.test", session_at: "2026-12-01T10:00:00Z" }],
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    },
  },
}));

const review = (id: string, overrides: Partial<AdminTherapistReview> = {}): AdminTherapistReview => ({
  id,
  therapist_name: "Sam Example",
  rating: 5,
  comment: `Comment ${id}`,
  public_consent: false,
  created_at: "2026-12-02T10:00:00Z",
  updated_at: null,
  status: "new",
  status_updated_at: null,
  status_updated_by_email: null,
  ...overrides,
});

const called = (fn: string) => state.calls.filter((call) => call.fn === fn);

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TherapistReviews />
    </QueryClientProvider>
  );
  return userEvent.setup();
}

const row = (text: string) => screen.getByText(text).closest("tr")!;

beforeEach(() => {
  state.rows = [
    review("one", { public_consent: true }),
    review("two", { therapist_name: "Jo Sample", rating: 2, status: "read" }),
  ];
  state.error = null;
  state.calls = [];
});

describe("TherapistReviews", () => {
  it("lists each review and whether it can be shared, without the client", async () => {
    renderPage();
    expect(await screen.findByText("Comment one")).toBeInTheDocument();
    expect(within(row("Comment one")).getByText("Can be shared")).toBeInTheDocument();
    expect(within(row("Comment two")).getByText("Private")).toBeInTheDocument();
    expect(within(row("Comment two")).getByRole("img", { name: "2 out of 5" })).toBeInTheDocument();
    expect(screen.getByText("3.5 / 5")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Show client" })).toHaveLength(2);
    expect(called("admin_therapist_review_client")).toHaveLength(0);
  });

  it("shows one client when asked, and hides them again", async () => {
    const user = renderPage();
    await screen.findByText("Comment one");
    await user.click(within(row("Comment one")).getByRole("button", { name: "Show client" }));

    expect(await screen.findByText("Ann Archer")).toBeInTheDocument();
    expect(called("admin_therapist_review_client")).toEqual([
      { fn: "admin_therapist_review_client", args: { p_review_id: "one" } },
    ]);
    expect(within(row("Comment two")).getByRole("button", { name: "Show client" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Hide" }));
    expect(screen.queryByText("Ann Archer")).toBeNull();
  });

  it("filters by status, therapist and low ratings", async () => {
    const user = renderPage();
    await screen.findByText("Comment one");

    await user.click(screen.getByRole("radio", { name: "Read (1)" }));
    expect(screen.queryByText("Comment one")).toBeNull();
    await user.click(screen.getByRole("radio", { name: "All (2)" }));

    await user.click(screen.getByRole("combobox", { name: "Rating" }));
    await user.click(screen.getByRole("option", { name: "3 stars or fewer" }));
    expect(screen.queryByText("Comment one")).toBeNull();
    expect(screen.getByText("Comment two")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));

    await user.click(screen.getByRole("combobox", { name: "Therapist" }));
    await user.click(screen.getByRole("option", { name: "Sam Example" }));
    expect(screen.getByText("Comment one")).toBeInTheDocument();
    expect(screen.queryByText("Comment two")).toBeNull();
  });

  it("saves a status", async () => {
    const user = renderPage();
    await screen.findByText("Comment one");
    await user.click(screen.getByRole("combobox", { name: "Status for the review of Sam Example" }));
    await user.click(screen.getByRole("option", { name: "Actioned" }));
    await waitFor(() =>
      expect(called("set_therapist_review_status")).toEqual([
        { fn: "set_therapist_review_status", args: { p_review_id: "one", p_status: "actioned" } },
      ])
    );
  });

  it("says when the database update isn't applied yet", async () => {
    state.error = { code: "PGRST202", message: "Could not find the function" };
    renderPage();
    expect(await screen.findByText("Not set up yet")).toBeInTheDocument();
  });
});

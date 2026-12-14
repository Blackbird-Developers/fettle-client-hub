// @vitest-environment jsdom
import "@/test/setupDom";
import type { ReactNode } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InsuranceCard } from "./InsuranceCard";
import { InsurancePrompt } from "@/components/dashboard/InsurancePrompt";
import { InsuranceQuestion } from "@/components/book/steps/DoneStep";
import { AfterBookingInsurance } from "@/components/booking/AfterBookingInsurance";

// A tiny stand-in for the client_insurance table (one row per user) and the
// member's profile row (just the insurance snooze).
const db = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  upserts: [] as Record<string, unknown>[],
  deletes: 0,
  fail: false,
  snoozedUntil: null as string | null,
  profileUpdates: [] as Record<string, unknown>[],
  profileFail: false,
}));

vi.mock("@/integrations/supabase/client", () => {
  const result = (data: unknown) => Promise.resolve(db.fail ? { data: null, error: { message: "nope" } } : { data, error: null });
  return {
    supabase: {
      from: (table: string) => {
        if (table === "profiles") {
          const profileResult = (data: unknown) =>
            Promise.resolve(db.profileFail ? { data: null, error: { message: "column does not exist" } } : { data, error: null });
          return {
            select: () => ({ eq: () => ({ maybeSingle: () => profileResult({ insurance_prompt_snoozed_until: db.snoozedUntil }) }) }),
            update: (values: Record<string, unknown>) => ({
              eq: () => {
                db.profileUpdates.push(values);
                if (!db.profileFail) db.snoozedUntil = values.insurance_prompt_snoozed_until as string;
                return profileResult(null);
              },
            }),
          };
        }
        if (table !== "client_insurance") throw new Error(`unexpected table ${table}`);
        return {
          select: () => ({ eq: () => ({ maybeSingle: () => result(db.row) }) }),
          upsert: (row: Record<string, unknown>) => {
            db.upserts.push(row);
            if (!db.fail) db.row = { ...row, updated_at: `2026-12-12T10:00:0${db.upserts.length}Z` };
            return { select: () => ({ single: () => result(db.row) }) };
          },
          delete: () => ({
            eq: () => {
              db.deletes += 1;
              db.row = null;
              return result(null);
            },
          }),
        };
      },
      rpc: vi.fn(),
    },
  };
});
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "user-1" }, profile: null }) }));
vi.mock("@/hooks/useAdmin", () => ({ useIsAdmin: () => ({ data: false }) }));

function wrap(node: ReactNode, path = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>{node}</MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  db.row = null;
  db.upserts = [];
  db.deletes = 0;
  db.fail = false;
  db.snoozedUntil = null;
  db.profileUpdates = [];
  db.profileFail = false;
  window.localStorage.clear();
});

describe("Profile › Health insurance", () => {
  it("saves insurer, plan, policy holder and renewal month, and shows what the plan pays back", async () => {
    const user = userEvent.setup();
    wrap(<InsuranceCard />);

    await user.selectOptions(await screen.findByLabelText("Your health insurer"), "laya");
    await user.selectOptions(screen.getByLabelText("Your plan"), "Prime");
    expect(screen.getByTestId("insurance-cover")).toHaveTextContent(
      "Laya Prime pays back up to €40 a session, 20 sessions a year. Insurers decide each claim, so it's worth checking your cover with Laya on 021 202 2000."
    );
    await user.click(screen.getByLabelText("Yes"));
    await user.selectOptions(screen.getByLabelText("When does your policy renew? (optional)"), "3");
    await user.click(screen.getByRole("button", { name: "Save insurance details" }));

    await waitFor(() => expect(db.upserts).toHaveLength(1));
    expect(db.upserts[0]).toEqual({
      user_id: "user-1",
      insurer: "laya",
      insurer_other: null,
      plan_name: "Prime",
      plan_listed: true,
      main_policy_holder: true,
      renewal_month: 3,
      source: "profile",
    });
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
  });

  it("lets members type a plan that isn't listed", async () => {
    const user = userEvent.setup();
    wrap(<InsuranceCard />);
    await user.selectOptions(await screen.findByLabelText("Your health insurer"), "vhi");
    await user.selectOptions(screen.getByLabelText("Your plan"), "__unlisted__");
    await user.type(screen.getByLabelText("Your plan's name"), "Company scheme 2");
    expect(screen.queryByTestId("insurance-cover")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save insurance details" }));
    await waitFor(() => expect(db.upserts[0]).toMatchObject({ insurer: "vhi", plan_name: "Company scheme 2", plan_listed: false }));
  });

  it("asks for another insurer's name before saving", async () => {
    const user = userEvent.setup();
    wrap(<InsuranceCard />);
    await user.selectOptions(await screen.findByLabelText("Your health insurer"), "other");
    await user.click(screen.getByRole("button", { name: "Save insurance details" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Add your insurer's name.");
    expect(db.upserts).toHaveLength(0);
    await user.type(screen.getByLabelText("Insurer's name"), "Acme Health");
    await user.click(screen.getByRole("button", { name: "Save insurance details" }));
    await waitFor(() => expect(db.upserts[0]).toMatchObject({ insurer: "other", insurer_other: "Acme Health" }));
  });

  it("asks for nothing else when there's no insurance", async () => {
    const user = userEvent.setup();
    wrap(<InsuranceCard />);
    await user.selectOptions(await screen.findByLabelText("Your health insurer"), "none");
    expect(screen.queryByLabelText("Your plan")).not.toBeInTheDocument();
    expect(screen.queryByText("Are you the main policy holder? (optional)")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save insurance details" }));
    await waitFor(() => expect(db.upserts[0]).toMatchObject({ insurer: "none", plan_name: null }));
  });

  it("shows the saved answer and removes it", async () => {
    db.row = {
      user_id: "user-1",
      insurer: "irish_life",
      insurer_other: null,
      plan_name: "Horizon 4",
      plan_listed: true,
      main_policy_holder: false,
      renewal_month: 9,
      source: "dashboard",
      updated_at: "2026-12-01T09:00:00Z",
    };
    const user = userEvent.setup();
    wrap(<InsuranceCard />);
    expect(await screen.findByLabelText("Your health insurer")).toHaveValue("irish_life");
    expect(screen.getByLabelText("Your plan")).toHaveValue("Horizon 4");
    expect(screen.getByLabelText("No, someone else is")).toBeChecked();
    expect(screen.getByText("With some insurers only the main policy holder can claim for other people on the policy.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove my insurance details" }));
    await waitFor(() => expect(db.deletes).toBe(1));
    expect(await screen.findByText("Your insurance details are removed.")).toBeInTheDocument();
    expect(screen.getByLabelText("Your health insurer")).toHaveValue("");
  });

  it("fills in the answer from a calculator link for members who haven't told us", async () => {
    const user = userEvent.setup();
    wrap(<InsuranceCard />, "/profile?insurer=laya&plan=prime");
    expect(await screen.findByLabelText("Your health insurer")).toHaveValue("laya");
    expect(screen.getByLabelText("Your plan")).toHaveValue("Prime");
    expect(screen.getByText("We've filled this in from the insurance calculator. Check it and save it to your account.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove my insurance details" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save insurance details" }));
    await waitFor(() => expect(db.upserts[0]).toMatchObject({ insurer: "laya", plan_name: "Prime", plan_listed: true, source: "calculator" }));
  });

  it("keeps a saved answer over a calculator link", async () => {
    db.row = { user_id: "user-1", insurer: "vhi", insurer_other: null, plan_name: "One Plan", plan_listed: true, main_policy_holder: null, renewal_month: null, source: "profile", updated_at: "2026-12-01T09:00:00Z" };
    wrap(<InsuranceCard />, "/profile?insurer=laya&plan=Prime");
    expect(await screen.findByLabelText("Your health insurer")).toHaveValue("vhi");
    expect(screen.queryByText(/filled this in from the insurance calculator/)).not.toBeInTheDocument();
  });

  it("says when saving fails", async () => {
    const user = userEvent.setup();
    wrap(<InsuranceCard />);
    await user.selectOptions(await screen.findByLabelText("Your health insurer"), "pomas");
    db.fail = true;
    await user.click(screen.getByRole("button", { name: "Save insurance details" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't save that. Please try again.");
  });
});

describe("Dashboard › insurance prompt", () => {
  it("asks members who haven't told us, and saves No insurance in one tap", async () => {
    const user = userEvent.setup();
    const { container } = wrap(<InsurancePrompt />);
    expect(await screen.findByText("Do you have health insurance?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "No insurance" }));
    await waitFor(() => expect(db.upserts[0]).toMatchObject({ insurer: "none", source: "dashboard" }));
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("opens the form on an insurer, then shows the plan's cover once saved", async () => {
    const user = userEvent.setup();
    wrap(<InsurancePrompt />);
    await user.click(await screen.findByRole("button", { name: "Vhi" }));
    expect(screen.getByLabelText("Your health insurer")).toHaveValue("vhi");
    await user.selectOptions(screen.getByLabelText("Your plan"), "One Plan");
    await user.click(screen.getByRole("button", { name: "Save insurance details" }));
    expect(await screen.findByText("Your health insurance")).toBeInTheDocument();
    expect(screen.getByText("Vhi One Plan pays back up to €25 a session, 6 sessions a year.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Change your insurance details" })).toHaveAttribute("href", "/profile#insurance");
  });

  it("waits after Not now", async () => {
    const user = userEvent.setup();
    const { container, unmount } = wrap(<InsurancePrompt />);
    await user.click(await screen.findByRole("button", { name: "Not now" }));
    expect(container).toBeEmptyDOMElement();
    unmount();
    const again = wrap(<InsurancePrompt />);
    await waitFor(() => expect(db.upserts).toHaveLength(0));
    expect(again.container).toBeEmptyDOMElement();
  });

  it("keeps Not now on the profile for 30 days, so other devices wait too", async () => {
    const user = userEvent.setup();
    const before = Date.now();
    wrap(<InsurancePrompt />);
    await user.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(() => expect(db.profileUpdates).toHaveLength(1));
    const until = Date.parse(db.profileUpdates[0].insurance_prompt_snoozed_until as string);
    expect(until - before).toBeGreaterThanOrEqual(30 * 86_400_000 - 1000);
    expect(until - before).toBeLessThan(30 * 86_400_000 + 60_000);
  });

  it("stays quiet on a device where Not now wasn't pressed", async () => {
    db.snoozedUntil = new Date(Date.now() + 10 * 86_400_000).toISOString();
    const { container } = wrap(<InsurancePrompt />);
    await waitFor(() => expect(db.upserts).toHaveLength(0));
    await new Promise((r) => setTimeout(r, 20));
    expect(container).toBeEmptyDOMElement();
  });

  it("asks again once the 30 days are up", async () => {
    db.snoozedUntil = new Date(Date.now() - 86_400_000).toISOString();
    wrap(<InsurancePrompt />);
    expect(await screen.findByText("Do you have health insurance?")).toBeInTheDocument();
  });

  it("still uses this browser's Not now if the profile can't be read", async () => {
    db.profileFail = true;
    const user = userEvent.setup();
    const { container, unmount } = wrap(<InsurancePrompt />);
    await user.click(await screen.findByRole("button", { name: "Not now" }));
    expect(container).toBeEmptyDOMElement();
    unmount();
    const again = wrap(<InsurancePrompt />);
    await new Promise((r) => setTimeout(r, 20));
    expect(again.container).toBeEmptyDOMElement();
  });

  it("asks for the plan when only the insurer is known", async () => {
    db.row = { user_id: "user-1", insurer: "laya", insurer_other: null, plan_name: null, plan_listed: false, main_policy_holder: null, renewal_month: null, source: "booking" };
    wrap(<InsurancePrompt />);
    expect(await screen.findByText("Which Laya plan are you on?")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add your plan" })).toHaveAttribute("href", "/profile#insurance");
  });

  it("stays quiet for members with no insurance or a plan we don't hold", async () => {
    db.row = { user_id: "user-1", insurer: "other", insurer_other: "Acme", plan_name: null, plan_listed: false, main_policy_holder: null, renewal_month: null, source: "profile" };
    const { container } = wrap(<InsurancePrompt />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(screen.queryByText("Do you have health insurance?")).not.toBeInTheDocument();
  });
});

describe("Booking › insurance question", () => {
  it("saves the insurer and points to the profile for the plan", async () => {
    const user = userEvent.setup();
    wrap(<InsuranceQuestion />);
    await user.click(await screen.findByRole("button", { name: "Laya" }));
    await waitFor(() => expect(db.upserts[0]).toMatchObject({ insurer: "laya", plan_name: null, source: "booking" }));
    expect(await screen.findByText("Thanks!")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add your plan in your profile" })).toHaveAttribute("href", "/profile#insurance");
  });

  it("isn't asked again once answered", async () => {
    db.row = { user_id: "user-1", insurer: "none", insurer_other: null, plan_name: null, plan_listed: false, main_policy_holder: null, renewal_month: null, source: "dashboard" };
    const { container } = wrap(<InsuranceQuestion />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});

describe("Booking pop-up › insurance question", () => {
  it("asks after booking and saves the insurer as a booking answer", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    wrap(<AfterBookingInsurance onNavigate={onNavigate} />);
    expect(await screen.findByText("Do you have health insurance? (optional)")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Irish Life" }));
    await waitFor(() => expect(db.upserts[0]).toMatchObject({ insurer: "irish_life", plan_name: null, source: "booking" }));
    expect(await screen.findByText("Thanks!")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Add your plan in your profile" });
    expect(link).toHaveAttribute("href", "/profile#insurance");
    await user.click(link);
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it("just says thanks for No insurance", async () => {
    const user = userEvent.setup();
    wrap(<AfterBookingInsurance />);
    await user.click(await screen.findByRole("button", { name: "No insurance" }));
    expect(await screen.findByText("Thanks!")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("says where to add it if saving fails", async () => {
    const user = userEvent.setup();
    wrap(<AfterBookingInsurance />);
    await screen.findByText("Do you have health insurance? (optional)");
    db.fail = true; // the save fails; the question had already loaded
    await user.click(screen.getByRole("button", { name: "Vhi" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't save that. You can add it in your profile.");
    expect(screen.getByRole("button", { name: "Vhi" })).toBeEnabled();
  });

  it("isn't asked once answered", async () => {
    db.row = { user_id: "user-1", insurer: "vhi", insurer_other: null, plan_name: null, plan_listed: false, main_policy_holder: null, renewal_month: null, source: "profile" };
    const { container } = wrap(<AfterBookingInsurance />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});

// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "./Sidebar";

const state = vi.hoisted(() => ({
  isAdmin: true,
  counts: { live: 0, chats: 0, sales: 0, followUps: 0, noAnswer: 0, feedback: 0, reviews: 0 },
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "u1", email: "staff@example.com" },
    profile: { first_name: "Sam", last_name: "Staff", email: "staff@example.com" },
    signOut: vi.fn(),
  }),
}));
vi.mock("@/hooks/useAdmin", () => ({
  useIsAdmin: () => ({ data: state.isAdmin }),
  useFollowUpsDueCount: () => state.counts.followUps,
  useLiveToContactCount: () => state.counts.live,
  useNoAnswerDueCount: () => state.counts.noAnswer,
  useNewFeedbackCount: () => state.counts.feedback,
}));
vi.mock("@/hooks/useAdminTherapistReviews", () => ({ useNewTherapistReviewCount: () => state.counts.reviews }));
vi.mock("@/hooks/useSalesTasks", () => ({ useSalesTasksDueCount: () => state.counts.sales }));
vi.mock("@/hooks/useChatInbox", () => ({ useChatUnreadCount: () => state.counts.chats }));

function renderSidebar(path = "/admin") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Sidebar />
    </MemoryRouter>
  );
}

const link = (name: string) => screen.queryByRole("link", { name: new RegExp(`^${name}`) });
const group = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });

beforeEach(() => {
  localStorage.clear();
  state.isAdmin = true;
  state.counts = { live: 0, chats: 0, sales: 0, followUps: 0, noAnswer: 0, feedback: 0, reviews: 0 };
});

describe("admin sidebar", () => {
  it("shows four links and three folded groups instead of every page", () => {
    renderSidebar();
    expect(link("Overview")).not.toBeNull();
    expect(link("Live sessions")).not.toBeNull();
    expect(link("Inbox")).not.toBeNull();
    expect(link("Availability")).not.toBeNull();
    for (const name of ["Call lists", "Reports", "Admin"]) {
      expect(group(name)).toHaveAttribute("aria-expanded", "false");
    }
    expect(link("Hot leads")).toBeNull();
    expect(link("Churn")).toBeNull();
    expect(link("Team")).toBeNull();
    expect(screen.getAllByRole("link")).toHaveLength(4);
  });

  it("adds up the counts on a folded group, and shows each one when open", async () => {
    state.counts = { live: 6, chats: 2, sales: 5, followUps: 3, noAnswer: 4, feedback: 1, reviews: 2 };
    renderSidebar();
    expect(link("Live sessions")).toHaveTextContent("6");
    expect(link("Inbox")).toHaveTextContent("2");
    expect(group("Call lists")).toHaveTextContent("12");
    expect(group("Admin")).toHaveTextContent("3");
    expect(group("Reports")).not.toHaveTextContent(/\d/);

    await userEvent.click(group("Call lists"));
    expect(group("Call lists")).not.toHaveTextContent(/\d/);
    expect(link("Sales tasks")).toHaveTextContent("5");
    expect(link("No answer")).toHaveTextContent("4");
    expect(link("Follow-ups")).toHaveTextContent("3");
  });

  it("opens the group holding the current page and keeps it open", async () => {
    renderSidebar("/admin/churn/cohorts");
    expect(group("Reports")).toHaveAttribute("aria-expanded", "true");
    expect(link("Churn")).toHaveAttribute("aria-current", "page");
    expect(link("Churn")).toHaveAttribute("href", "/admin/churn");
    // Churn's pages are tabs on the page now, not sidebar items.
    expect(link("Cohorts")).toBeNull();

    await userEvent.click(group("Reports"));
    expect(group("Reports")).toHaveAttribute("aria-expanded", "true");
    expect(link("Overview")).not.toHaveAttribute("aria-current");
  });

  it("remembers which groups were opened", async () => {
    const { unmount } = renderSidebar();
    await userEvent.click(group("Call lists"));
    expect(JSON.parse(localStorage.getItem("fettle:admin-nav-open")!)).toEqual(["calls"]);
    unmount();

    renderSidebar();
    expect(group("Call lists")).toHaveAttribute("aria-expanded", "true");
    expect(group("Reports")).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(group("Call lists"));
    expect(JSON.parse(localStorage.getItem("fettle:admin-nav-open")!)).toEqual([]);
  });

  it("ignores a stored value it doesn't recognise", () => {
    localStorage.setItem("fettle:admin-nav-open", "not json");
    renderSidebar();
    expect(group("Call lists")).toHaveAttribute("aria-expanded", "false");
  });
});

describe("client sidebar", () => {
  it("is unchanged: seven links and Book Session", () => {
    state.isAdmin = false;
    renderSidebar("/dashboard");
    const nav = screen.getByRole("navigation");
    expect(within(nav).getAllByRole("link").map((a) => a.textContent)).toEqual([
      "Dashboard",
      "My Sessions",
      "Invoices",
      "Profile",
      "Refer & Earn",
      "Help Center",
      "Feedback",
    ]);
    expect(screen.queryByRole("button", { name: /Call lists/ })).toBeNull();
    expect(link("Book Session")).not.toBeNull();
  });

  it("books in the /book wizard", () => {
    state.isAdmin = false;
    renderSidebar("/dashboard");
    expect(link("Book Session")).toHaveAttribute("href", "/book");
  });
});

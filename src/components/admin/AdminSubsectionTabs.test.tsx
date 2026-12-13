// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { getAdminSection } from "@/lib/adminNavigation";
import { AdminSubsectionTabs } from "./AdminSubsectionTabs";

function renderTabs(id: string, path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AdminSubsectionTabs section={getAdminSection(id)!} />
    </MemoryRouter>
  );
}

describe("AdminSubsectionTabs", () => {
  it("lists Churn's pages and marks the open one", () => {
    renderTabs("churn", "/admin/churn/cohorts");
    const tabs = screen.getAllByRole("link");
    expect(tabs.map((tab) => [tab.textContent, tab.getAttribute("href")])).toEqual([
      ["Churn rate", "/admin/churn/overview"],
      ["Cohorts", "/admin/churn/cohorts"],
      ["Lifetime value", "/admin/churn/ltv"],
    ]);
    expect(screen.getByRole("link", { name: "Cohorts" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Churn rate" })).not.toHaveAttribute("aria-current");
  });

  it("lists the progression ranges", () => {
    renderTabs("progression", "/admin/progression/2-3");
    expect(screen.getAllByRole("link").map((tab) => tab.textContent)).toEqual([
      "Session 1–2",
      "Session 2–3",
      "Session 3–4",
      "Session 4–5",
    ]);
  });

  it("shows nothing for a section without pages", () => {
    const { container } = renderTabs("team", "/admin/team");
    expect(container).toBeEmptyDOMElement();
  });
});

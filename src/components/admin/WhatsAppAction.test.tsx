// @vitest-environment jsdom
import "@/test/setupDom";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { WhatsAppButton, WhatsAppMenuItem } from "./WhatsAppAction";

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ profile: { first_name: "Alex" } }) }));

afterEach(cleanup);

function inMenu(node: JSX.Element) {
  render(
    <DropdownMenu open>
      <DropdownMenuTrigger>Open</DropdownMenuTrigger>
      <DropdownMenuContent>{node}</DropdownMenuContent>
    </DropdownMenu>
  );
}

describe("WhatsApp actions", () => {
  it("links to WhatsApp with the page's message, signed by the staff member", () => {
    inMenu(<WhatsAppMenuItem phone="085 123 4567" customerName="Oran Mullins" context="hot_lead" />);
    const link = screen.getByRole("menuitem", { name: "Send WhatsApp message" });
    const href = link.getAttribute("href")!;
    expect(href.startsWith("https://wa.me/353851234567?text=")).toBe(true);
    expect(decodeURIComponent(href.split("text=")[1])).toMatch(/^Hi Oran, Alex here from Fettle! Sorry we didn't get to chat/);
    expect(link.getAttribute("target")).toBe("_blank");
  });

  it("is disabled in menus, and hidden on cards, without a usable number", () => {
    inMenu(<WhatsAppMenuItem phone={null} customerName="Oran" context="general" />);
    expect(screen.getByRole("menuitem", { name: /No mobile number/ })).toHaveAttribute("aria-disabled", "true");
    cleanup();
    render(<WhatsAppButton phone="123" customerName="Oran" context="general" />);
    expect(screen.queryByRole("link")).toBeNull();
  });
});

// @vitest-environment jsdom
import "@/test/setupDom";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MemberInsuranceView } from "./MemberInsurance";
import type { AdminInsuranceRow } from "@/lib/insurance";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: null }) }));

const base: AdminInsuranceRow = {
  email: "ann@x.ie",
  name: "Ann Byrne",
  insurer: "laya",
  insurerOther: null,
  planName: "Prime",
  planListed: true,
  mainPolicyHolder: true,
  renewalMonth: 3,
  updatedAt: Date.UTC(2026, 11, 12, 10),
  source: "profile",
  calendarId: 101,
  therapist: "Lisa Kelly",
  lastSession: Date.UTC(2026, 11, 10, 10),
};

const rows: AdminInsuranceRow[] = [
  base,
  { ...base, email: "bob@x.ie", name: "Bob Ryan", insurer: "vhi", planName: "Work plan", planListed: false, calendarId: 202, therapist: "Sam Doe", source: "booking" },
  { ...base, email: "cat@x.ie", name: "Cat Ní", insurer: "none", planName: null, planListed: false, mainPolicyHolder: null, renewalMonth: null, calendarId: null, therapist: null, lastSession: null, source: "dashboard" },
];

const accreditation = new Map<number, string | null>([
  [101, "IACPFull"],
  [202, "BABCPFull"],
]);

describe("Admin › Insurance", () => {
  it("sums up the answers and lists each member", () => {
    render(<MemberInsuranceView rows={rows} accreditation={accreditation} />);
    expect(screen.getByText(/members have answered: 2 insured, 1 whose insurer may not refund their therapist\./)).toBeInTheDocument();
    const counts = screen.getByRole("list", { name: "Members by insurer" });
    expect(within(counts).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "Laya Healthcare: 1",
      "Vhi: 1",
      "No health insurance: 1",
    ]);

    const ann = screen.getByText("Ann Byrne").closest("tr")!;
    expect(ann).toHaveTextContent("Prime: up to €40 a session, 20 sessions a year");
    expect(ann).toHaveTextContent("March");
    expect(ann).toHaveTextContent("IACP Accredited");
    const cells = within(ann).getAllByRole("cell").map((c) => c.textContent);
    expect(cells[2]).toBe("Yes"); // main policy holder
    expect(cells[5]).toBe("Yes"); // insurer refunds therapist

    const bob = screen.getByText("Bob Ryan").closest("tr")!;
    expect(bob).toHaveTextContent("Work plan (typed)");
    expect(bob).toHaveTextContent("BABCP Accredited");
    expect(within(bob).getByText("May not")).toBeInTheDocument();
    expect(bob).toHaveTextContent("After booking");

    const cat = screen.getByText("Cat Ní").closest("tr")!;
    expect(cat).toHaveTextContent("No health insurance");
    expect(cat).toHaveTextContent("No therapy booking");
  });

  it("filters by insurer and to members whose insurer may not refund their therapist", async () => {
    const user = userEvent.setup();
    render(<MemberInsuranceView rows={rows} accreditation={accreditation} />);
    await user.selectOptions(screen.getByLabelText("Insurer"), "laya");
    expect(screen.getByText("Ann Byrne")).toBeInTheDocument();
    expect(screen.queryByText("Bob Ryan")).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Insurer"), "all");
    await user.click(screen.getByRole("switch"));
    expect(screen.getByText("Bob Ryan")).toBeInTheDocument();
    expect(screen.queryByText("Ann Byrne")).not.toBeInTheDocument();
    expect(screen.queryByText("Cat Ní")).not.toBeInTheDocument();
  });

  it("says so when nobody has answered yet", () => {
    render(<MemberInsuranceView rows={[]} accreditation={accreditation} />);
    expect(screen.getByText("No members have told us about their insurance yet.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});

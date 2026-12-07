import { describe, expect, it } from "vitest";
import { type ChurnCustomer, churnCustomersCsv, churnQuery, filterChurnCustomers } from "./adminChurn";

const c = (over: Partial<ChurnCustomer>): ChurnCustomer => ({
  customerKey: "email:a@example.com",
  name: "Ann",
  email: "a@example.com",
  phone: null,
  lastSessionAt: "2026-10-05T10:00:00+0000",
  sessionType: "Individual Session",
  service: "individual",
  calendarId: 1,
  therapist: "Therapist One",
  sessionNumber: 1,
  status: "churned",
  churnedOn: "2026-11-04",
  reasons: ["no_reason"],
  nextSessionAt: null,
  ...over,
});

describe("adminChurn", () => {
  it("filters the list", () => {
    const list = [c({}), c({ customerKey: "b", sessionNumber: 3, service: "youth", calendarId: 2, reasons: ["price"] }), c({ customerKey: "p", status: "paused" })];
    expect(filterChurnCustomers(list, { kind: "all" }).map((x) => x.customerKey)).toEqual(["email:a@example.com", "b"]);
    expect(filterChurnCustomers(list, { kind: "paused" }).map((x) => x.customerKey)).toEqual(["p"]);
    expect(filterChurnCustomers(list, { kind: "stage", stage: "later" }).map((x) => x.customerKey)).toEqual(["b"]);
    expect(filterChurnCustomers(list, { kind: "therapist", calendarId: 2, therapist: "T" }).map((x) => x.customerKey)).toEqual(["b"]);
    expect(filterChurnCustomers(list, { kind: "reason", reason: "price" }).map((x) => x.customerKey)).toEqual(["b"]);
  });

  it("builds the queries and a safe CSV", () => {
    expect(churnQuery({ from: "2026-10-01", to: "2026-10-31" }, null)).toBe("action=churn&from=2026-10-01&to=2026-10-31&compare=off");
    const csv = churnCustomersCsv([c({ name: "=HYPERLINK()", reasons: ["price", "timing"] })]);
    expect(csv.split("\n")[1]).toBe("'=HYPERLINK(),a@example.com,,2026-10-05,Individual,Therapist One,1,2026-11-04,Price; Timing,");
  });
});

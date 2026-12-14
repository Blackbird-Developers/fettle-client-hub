// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { type CustomerFollowup, blankFollowup } from "@/lib/customerFollowups";
import { rowKey, useContactTab } from "./useContactTab";

const ROWS = [
  { key: "email:a@x.ie" },
  { key: "email:b@x.ie" },
  { key: "email:c@x.ie" },
];

function index(
  ...rows: Partial<CustomerFollowup>[]
): Map<string, CustomerFollowup> {
  return new Map(
    rows.map((r) => [
      r.customer_key!,
      { ...blankFollowup(r.customer_key!), ...r },
    ]),
  );
}

function setup(byKey: Map<string, CustomerFollowup>, ready = true) {
  return renderHook(
    ({ byKey, ready }) => useContactTab(ROWS, rowKey, byKey, ready),
    { initialProps: { byKey, ready } },
  );
}

const keys = (rows: { key: string }[]) => rows.map((r) => r.key);

describe("useContactTab", () => {
  it("starts on Not contacted", () => {
    const { result } = setup(
      index({ customer_key: "email:b@x.ie", outcome: "booked" }),
    );
    expect(result.current.tab).toBe("not_contacted");
    expect(keys(result.current.rows)).toEqual(["email:a@x.ie", "email:c@x.ie"]);
    expect(result.current.counts.booked).toBe(1);
    expect(result.current.moved).toBe(0);
  });

  it("keeps a row updated in view until the tab changes", () => {
    const { result, rerender } = setup(index());
    rerender({
      byKey: index({ customer_key: "email:a@x.ie", outcome: "no_answer" }),
      ready: true,
    });
    expect(keys(result.current.rows)).toEqual([
      "email:a@x.ie",
      "email:b@x.ie",
      "email:c@x.ie",
    ]);
    expect(result.current.moved).toBe(1);
    expect(result.current.counts.no_answer).toBe(1);

    act(() => result.current.setTab("not_contacted"));
    expect(keys(result.current.rows)).toEqual(["email:b@x.ie", "email:c@x.ie"]);
    expect(result.current.moved).toBe(0);
  });

  it("keeps nothing while follow-ups are still loading", () => {
    const { result, rerender } = setup(index(), false);
    rerender({
      byKey: index({ customer_key: "email:a@x.ie", outcome: "booked" }),
      ready: true,
    });
    expect(keys(result.current.rows)).toEqual(["email:b@x.ie", "email:c@x.ie"]);
  });

  it("shows everyone on All", () => {
    const { result } = setup(
      index({ customer_key: "email:c@x.ie", contacted: true }),
    );
    act(() => result.current.setTab("all"));
    expect(result.current.rows).toHaveLength(3);
    expect(result.current.counts.all).toBe(3);
  });
});

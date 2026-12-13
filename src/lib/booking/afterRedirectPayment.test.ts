// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { afterRedirectPaymentPath } from "./afterRedirectPayment";
import { saveBundleFunnelIntent } from "@/lib/bundleFunnel";

beforeEach(() => localStorage.clear());

describe("after a redirect-wallet payment (Revolut Pay, PayPal)", () => {
  it("sends a session booking to My Sessions", () => {
    expect(afterRedirectPaymentPath("session")).toBe("/sessions");
    expect(afterRedirectPaymentPath(undefined)).toBe("/sessions");
  });

  it("sends a bundle buyer to the dashboard, not back to the bundle list", () => {
    expect(afterRedirectPaymentPath("package")).toBe("/dashboard");
  });

  it("lets a fettle.ie bundle-funnel buyer carry on to their first session", () => {
    saveBundleFunnelIntent({ therapy: "anxiety", bundleSize: 6, category: "individual", packageId: null, appointmentTypeId: null });
    expect(afterRedirectPaymentPath("package")).toBe("/get-started");
  });
});

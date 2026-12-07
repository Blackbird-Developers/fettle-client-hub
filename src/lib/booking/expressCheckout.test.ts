import { describe, expect, it } from "vitest";
import { EXPRESS_OPTIONS, hasWallet, paymentElementOptions } from "./expressCheckout";

describe("express checkout", () => {
  it("shows Apple Pay, Google Pay and Link as Book buttons, with nothing behind See more", () => {
    expect(EXPRESS_OPTIONS.buttonType).toEqual({ applePay: "book", googlePay: "book" });
    expect(EXPRESS_OPTIONS.layout).toEqual({ overflow: "never" });
    expect(EXPRESS_OPTIONS.paymentMethods).toMatchObject({ applePay: "always", googlePay: "always", link: "auto", paypal: "never", klarna: "never", amazonPay: "never" });
  });

  it("is shown only when Stripe lists at least one wallet", () => {
    expect(hasWallet({ availablePaymentMethods: undefined })).toBe(false);
    expect(hasWallet({ availablePaymentMethods: { applePay: false, googlePay: false, link: false } as never })).toBe(false);
    expect(hasWallet({ availablePaymentMethods: { applePay: false, googlePay: true } as never })).toBe(true);
  });

  it("keeps the wallets out of the card form and starts the country as Ireland", () => {
    expect(paymentElementOptions({ layout: "tabs" })).toEqual({
      layout: "tabs",
      wallets: { applePay: "never", googlePay: "never" },
      defaultValues: { billingDetails: { address: { country: "IE" } } },
    });
  });
});

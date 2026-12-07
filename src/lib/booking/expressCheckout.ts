import type {
  StripeExpressCheckoutElementOptions,
  StripeExpressCheckoutElementReadyEvent,
  StripePaymentElementOptions,
} from '@stripe/stripe-js';

/**
 * One-tap Apple Pay, Google Pay and Link buttons shown above the card form.
 *
 * The buttons run in their own Elements group on the same PaymentIntent, so
 * the card form's validation never blocks a wallet payment. Revolut Pay and
 * the other methods stay in the Payment Element underneath: the Express
 * Checkout Element only supports Apple Pay, Google Pay, Link, PayPal, Amazon
 * Pay and Klarna.
 *
 * Switch it off everywhere with VITE_EXPRESS_CHECKOUT=off.
 */
export const EXPRESS_CHECKOUT_ENABLED = import.meta.env.VITE_EXPRESS_CHECKOUT !== 'off';

export const EXPRESS_OPTIONS: StripeExpressCheckoutElementOptions = {
  buttonType: { applePay: 'book', googlePay: 'book' },
  buttonHeight: 48,
  // Without this, Link hides behind "See more".
  layout: { overflow: 'never' },
  paymentMethods: {
    applePay: 'always',
    googlePay: 'always',
    link: 'auto',
    paypal: 'never',
    amazonPay: 'never',
    klarna: 'never',
  },
};

/**
 * Payment Element options to use next to the express buttons: the wallets
 * aren't shown twice, and the country starts as Ireland instead of a guess
 * from the visitor's IP address.
 */
export function paymentElementOptions(base: StripePaymentElementOptions = {}): StripePaymentElementOptions {
  if (!EXPRESS_CHECKOUT_ENABLED) return base;
  return {
    ...base,
    wallets: { applePay: 'never', googlePay: 'never', ...base.wallets },
    defaultValues: { ...base.defaultValues, billingDetails: { address: { country: 'IE' }, ...base.defaultValues?.billingDetails } },
  };
}

/** True when the ready event lists at least one wallet the visitor can use. */
export function hasWallet(event: Pick<StripeExpressCheckoutElementReadyEvent, 'availablePaymentMethods'>): boolean {
  return !!event.availablePaymentMethods && Object.values(event.availablePaymentMethods).some(Boolean);
}

import { useState } from 'react';
import { Elements, ExpressCheckoutElement, useElements, useStripe } from '@stripe/react-stripe-js';
import type { Stripe, StripeElements, StripeElementsOptions } from '@stripe/stripe-js';
import { EXPRESS_CHECKOUT_ENABLED, EXPRESS_OPTIONS, hasWallet } from '@/lib/booking/expressCheckout';

/**
 * Apple Pay, Google Pay and Link buttons above the card form, with an
 * "Or pay another way" divider. Options and the on/off switch live in
 * src/lib/booking/expressCheckout.ts.
 */

export interface ExpressCheckoutProps {
  stripe: Promise<Stripe | null> | null;
  clientSecret: string;
  appearance?: StripeElementsOptions['appearance'];
  fonts?: StripeElementsOptions['fonts'];
  /** Greys the buttons out while another payment step is running. */
  disabled?: boolean;
  /**
   * Runs the same payment path as the Pay button, with the wallet's Elements
   * group. Resolve true once the payment went through or is being handled;
   * false (or a throw) closes the Apple Pay or Google Pay sheet as failed.
   * `wallet` is Stripe's expressPaymentType (apple_pay, google_pay, link…).
   */
  onConfirm: (elements: StripeElements, stripe: Stripe, wallet?: string) => Promise<boolean>;
  /** Called when a wallet button is tapped, e.g. for analytics. */
  onWalletClick?: () => void;
  /** "Or pay another way" divider label. */
  dividerLabel?: string;
}

export function ExpressCheckout({ stripe, clientSecret, appearance, fonts, ...rest }: ExpressCheckoutProps) {
  if (!EXPRESS_CHECKOUT_ENABLED || !stripe) return null;
  return (
    <Elements key={clientSecret} stripe={stripe} options={{ clientSecret, appearance, fonts }}>
      <ExpressButtons {...rest} />
    </Elements>
  );
}

type Availability = 'checking' | 'shown' | 'none';

function ExpressButtons({
  disabled,
  onConfirm,
  onWalletClick,
  dividerLabel = 'Or pay another way',
}: Omit<ExpressCheckoutProps, 'stripe' | 'clientSecret' | 'appearance' | 'fonts'>) {
  const stripe = useStripe();
  const elements = useElements();
  const [availability, setAvailability] = useState<Availability>('checking');

  if (availability === 'none') return null;
  return (
    <div
      data-testid="express-checkout"
      // Mounted but invisible until Stripe says a wallet is available, so
      // the card form doesn't jump when there's nothing to show.
      style={availability === 'checking' ? { visibility: 'hidden', height: 0, overflow: 'hidden' } : undefined}
      aria-hidden={availability === 'checking' || undefined}
    >
      <div style={{ opacity: disabled ? 0.6 : 1, pointerEvents: disabled ? 'none' : undefined }}>
        <ExpressCheckoutElement
          options={EXPRESS_OPTIONS}
          onReady={(event) => setAvailability(hasWallet(event) ? 'shown' : 'none')}
          onClick={(event) => {
            // Stripe needs resolve() within 1 second of the tap.
            event.resolve();
            onWalletClick?.();
          }}
          onConfirm={async (event) => {
            let ok = false;
            try {
              ok = !!stripe && !!elements && (await onConfirm(elements, stripe, event.expressPaymentType));
            } catch (e) {
              console.error('[Express checkout] Payment failed', e);
              ok = false;
            }
            if (!ok) event.paymentFailed({ reason: 'fail' });
          }}
        />
      </div>
      <div className="my-5 flex items-center gap-3 text-sm text-muted-foreground" role="separator">
        <span className="h-px flex-1 bg-border" />
        <span>{dividerLabel}</span>
        <span className="h-px flex-1 bg-border" />
      </div>
    </div>
  );
}

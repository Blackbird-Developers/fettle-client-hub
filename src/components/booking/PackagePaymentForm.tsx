import { useState } from 'react';
import {
  PaymentElement,
  useStripe,
  useElements,
} from '@stripe/react-stripe-js';
import type { Stripe, StripeElements } from '@stripe/stripe-js';
import { ExpressCheckout } from '@/components/booking/ExpressCheckout';
import { paymentElementOptions } from '@/lib/booking/expressCheckout';
import { Button } from '@/components/ui/button';
import { Loader2, Lock, CreditCard, CheckCircle, Gift } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { trackBundlePurchased } from '@/lib/booking/funnel';

interface PackagePaymentFormProps {
  /** The PaymentIntent's client secret, for the Apple Pay / Google Pay / Link buttons. */
  clientSecret?: string;
  stripePromise?: Promise<Stripe | null> | null;
  paymentIntentId: string;
  amount: number;
  packageName: string;
  onSuccess: (result: { package: any; receiptUrl?: string }) => void;
  onBack: () => void;
}

export function PackagePaymentForm({ 
  clientSecret,
  stripePromise,
  paymentIntentId, 
  amount, 
  packageName,
  onSuccess, 
  onBack 
}: PackagePaymentFormProps) {
  const stripe = useStripe();
  const elements = useElements();
  const { toast } = useToast();
  const [isProcessing, setIsProcessing] = useState(false);
  const [paymentSucceeded, setPaymentSucceeded] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stripe || !elements) return;
    await payWith(stripe, elements);
  };

  /**
   * Pays with the card form's Elements (Pay button) or the wallet buttons'
   * own Elements group. True when the payment went through.
   */
  const payWith = async (stripe: Stripe, elements: StripeElements): Promise<boolean> => {

    setIsProcessing(true);

    try {
      // First, submit the elements to validate the form
      // This must be called before confirmPayment()
      // submit() validates the form and returns an error if validation fails
      console.log('Submitting payment form...');
      const submitResult = await elements.submit();

      if (submitResult.error) {
        console.error('Form validation error:', submitResult.error);
        throw new Error(
          submitResult.error.message || 'Please check your payment details'
        );
      }

      console.log('Elements submitted successfully');
      console.log('Confirming payment with Stripe...');

      // Save booking data to sessionStorage BEFORE confirmPayment — if the payment
      // method (Revolut, PayPal, etc.) requires a redirect, the page will reload
      // and all React state will be lost. We persist it here so we can recover on return.
      try {
        sessionStorage.setItem('fettleRedirectPayment', JSON.stringify({
          type: 'package',
          paymentIntentId,
          savedAt: Date.now(),
        }));
      } catch (e) {
        console.error('Failed to save redirect payment data:', e);
      }

      // Then confirm payment with Stripe
      const returnUrl = window.location.origin + window.location.pathname;
      const { error: paymentError, paymentIntent } = await stripe.confirmPayment({
        elements,
        confirmParams: {
          return_url: returnUrl,
        },
        redirect: 'if_required',
      });

      if (paymentError) {
        throw new Error(paymentError.message || 'Payment failed');
      }

      if (paymentIntent && (paymentIntent.status === 'succeeded' || paymentIntent.status === 'requires_capture')) {
        setPaymentSucceeded(true);

        // Confirm and save the package
        const { data, error } = await supabase.functions.invoke('confirm-package-payment', {
          body: { paymentIntentId },
        });

        if (error) throw error;
        if (data.error) throw new Error(data.error);

        trackBundlePurchased(paymentIntentId, { package_id: data.package?.name ?? packageName, amount: amount / 100 });
        onSuccess(data);
      } else if (paymentIntent?.status === 'processing') {
        // Some payment methods (bank debits) take time to process
        toast({
          title: 'Payment Processing',
          description: 'Your payment is being processed. Your package will be activated once it clears.',
        });
        setPaymentSucceeded(true);
      } else {
        throw new Error(`Payment was not completed (status: ${paymentIntent?.status})`);
      }
      return true;
    } catch (error) {
      toast({
        title: 'Payment Failed',
        description: error instanceof Error ? error.message : 'Something went wrong',
        variant: 'destructive',
      });
      setPaymentSucceeded(false);
      return false;
    } finally {
      setIsProcessing(false);
    }
  };

  if (paymentSucceeded) {
    return (
      <div className="flex flex-col items-center justify-center py-8 space-y-4">
        <div className="h-16 w-16 rounded-full bg-green-100 flex items-center justify-center">
          <CheckCircle className="h-8 w-8 text-green-600" />
        </div>
        <div className="text-center">
          <h3 className="font-semibold text-lg">Payment Successful!</h3>
          <p className="text-muted-foreground text-sm">Activating your package...</p>
        </div>
        <Loader2 className="h-5 w-5 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="bg-accent/50 rounded-lg p-3 border border-border">
        <div className="flex justify-between items-center">
          <span className="text-sm text-muted-foreground flex items-center gap-2">
            <Gift className="h-4 w-4" />
            {packageName}
          </span>
          <span className="text-lg font-bold text-primary">€{(amount / 100).toFixed(2)}</span>
        </div>
      </div>

      {clientSecret && stripePromise && (
        <ExpressCheckout
          stripe={stripePromise}
          clientSecret={clientSecret}
          disabled={isProcessing}
          onConfirm={(elements, stripe) => payWith(stripe, elements)}
        />
      )}

      <div className="rounded-lg border border-border p-4">
        <PaymentElement options={paymentElementOptions({ layout: 'tabs' })} />
      </div>

      <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
        <Lock className="h-3 w-3" />
        <span>Secure payment powered by Stripe</span>
      </div>

      <div className="flex gap-3">
        <Button 
          type="button" 
          variant="ghost" 
          onClick={onBack} 
          className="flex-1"
          disabled={isProcessing}
        >
          Back
        </Button>
        <Button 
          type="submit" 
          className="flex-1 gap-2"
          disabled={!stripe || !elements || isProcessing}
        >
          {isProcessing ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Processing...
            </>
          ) : (
            <>
              <Lock className="h-4 w-4" />
              Pay €{(amount / 100).toFixed(2)}
            </>
          )}
        </Button>
      </div>
    </form>
  );
}

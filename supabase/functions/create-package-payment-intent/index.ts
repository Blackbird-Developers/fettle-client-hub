import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.2";
import { checkStripePromoCode } from "../_shared/stripePromoCode.ts";
import { requireSupportedAppVersion } from "../_shared/appVersion.ts";
import { paymentSheetFields } from "../_shared/paymentSheet.ts";
import { attributionMetadata } from "../_shared/attribution.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-app-version",
};

const logStep = (step: string, details?: any) => {
  const detailsStr = details ? ` - ${JSON.stringify(details)}` : '';
  console.log(`[CREATE-PACKAGE-PAYMENT-INTENT] ${step}${detailsStr}`);
};

// Package definitions with Acuity IDs
// Individual 3: https://app.acuityscheduling.com/catalog.php?owner=21301568&action=addCart&clear=1&id=1122832
// Individual 6: https://app.acuityscheduling.com/catalog.php?owner=21301568&action=addCart&clear=1&id=996385
// Individual 9: https://app.acuityscheduling.com/catalog.php?owner=21301568&action=addCart&clear=1&id=1197875
// Youth 3: https://app.acuityscheduling.com/catalog.php?owner=21301568&action=addCart&clear=1&id=1370588
// Youth 5: https://app.acuityscheduling.com/catalog.php?owner=21301568&action=addCart&clear=1&id=1975510
// Couples 3: https://app.acuityscheduling.com/catalog.php?owner=21301568&action=addCart&clear=1&id=2000708
// Couples 5: https://app.acuityscheduling.com/catalog.php?owner=21301568&action=addCart&clear=1&id=1967869
const PACKAGES: Record<number, { name: string; sessions: number; price: number }> = {
  1122832: { name: "3 Session Bundle", sessions: 3, price: 271.50 },
  996385: { name: "6 Session Bundle", sessions: 6, price: 528 },
  1197875: { name: "9 Session Bundle", sessions: 9, price: 765 },
  1370588: { name: "Youth Bundle 3 x 60min", sessions: 3, price: 325 },
  1975510: { name: "Youth Bundle 5 x 60min", sessions: 5, price: 550 },
  2000708: { name: "Couples 3 x 60 min", sessions: 3, price: 345 },
  1967869: { name: "Couples 5 x 60 min", sessions: 5, price: 575 },
};

// Promotion codes meant for new website customers only. TENOFF has no Stripe
// first-time restriction, so without this every portal client could take it
// off a bundle (same list as create-payment-intent).
const WEBSITE_ONLY_CODES = new Set(["TENOFF"]);

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const tooOld = requireSupportedAppVersion(req, corsHeaders);
  if (tooOld) return tooOld;

  try {
    logStep("Function started");

    const stripeKey = Deno.env.get("RESTRICTED_API_KEY");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");

    if (!stripeKey) throw new Error("RESTRICTED_API_KEY is not set");
    if (!supabaseUrl || !supabaseAnonKey) throw new Error("Supabase configuration missing");

    // Authenticate user
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) throw new Error("No authorization header");

    const supabaseAuth = createClient(supabaseUrl, supabaseAnonKey);
    const token = authHeader.replace("Bearer ", "");
    const { data: userData, error: userError } = await supabaseAuth.auth.getUser(token);

    if (userError || !userData.user) {
      throw new Error("User not authenticated");
    }

    const userId = userData.user.id;
    const userEmail = userData.user.email;
    logStep("User authenticated", { userId, email: userEmail });

    const body = await req.json();
    const { packageId, firstName, lastName, email, phone } = body;

    logStep("Received package data", { packageId, email });

    if (!packageId || !firstName || !lastName || !email) {
      throw new Error("Missing required fields");
    }

    const packageInfo = PACKAGES[packageId as number];
    if (!packageInfo) {
      throw new Error("Invalid package ID");
    }

    let amountInCents = Math.round(packageInfo.price * 100);
    const originalAmount = amountInCents;

    const stripe = new Stripe(stripeKey, { apiVersion: "2025-08-27.basil" });

    // ── Discount code (optional) ──────────────────────────────────────────────
    // Bundles take Stripe promotion codes only (Fettle, 3 Nov 2026). Loyalty
    // rewards are per-session and Acuity coupons are tied to appointment
    // types, so neither applies to a bundle. Like create-payment-intent, a code
    // never blocks the purchase: a problem means full price plus a
    // `couponRejected` reason for the UI.
    let discountApplied = false;
    let appliedDiscountPercent = 0;
    let appliedDiscountAmount = 0;
    let appliedPromotionCodeId = "";
    let appliedCouponId = "";
    let couponRejected: string | null = null;
    const trimmedCoupon = (body.couponCode || "").toString().trim();
    const normalizedCoupon = trimmedCoupon.toUpperCase();
    if (normalizedCoupon) {
      if (normalizedCoupon.startsWith("FETTLELOYALTY")) {
        couponRejected = "not_for_bundles";
      } else if (WEBSITE_ONLY_CODES.has(normalizedCoupon)) {
        couponRejected = "website_only";
      } else {
        const promo = await checkStripePromoCode(stripe, trimmedCoupon, originalAmount);
        if (promo.ok) {
          appliedDiscountAmount = promo.offCents;
          appliedDiscountPercent = promo.percentOff;
          appliedPromotionCodeId = promo.promotionCodeId;
          appliedCouponId = promo.couponId;
          amountInCents = originalAmount - appliedDiscountAmount;
          discountApplied = true;
        } else {
          couponRejected = promo.reason;
        }
      }
      // Stripe can't charge under €0.50; a code that would do that is refused.
      if (discountApplied && amountInCents < 50) {
        amountInCents = originalAmount;
        discountApplied = false;
        appliedDiscountPercent = 0;
        appliedDiscountAmount = 0;
        appliedPromotionCodeId = "";
        appliedCouponId = "";
        couponRejected = "below_minimum";
      }
      logStep(discountApplied ? "Discount code applied" : "Discount code rejected", {
        code: normalizedCoupon,
        reason: couponRejected,
        promotionCodeId: appliedPromotionCodeId || null,
        originalAmount,
        newAmount: amountInCents,
      });
    }
    const discountFields = {
      discountApplied,
      discountPercent: appliedDiscountPercent,
      discountAmount: appliedDiscountAmount,
      couponRejected,
    };

    // ── Referral credit (optional, opt-in via useReferralCredit) ──────────────
    // Same semantics as create-payment-intent: applied after any discount code,
    // redeemed in confirm-package-payment after the purchase succeeds. Dormant
    // unless opted in.
    let referralCreditApplied = 0;
    let referralFullyCovered = false;
    if (body.useReferralCredit === true) {
      try {
        const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
        if (serviceKey) {
          const admin = createClient(supabaseUrl, serviceKey);
          const { data: bal } = await admin.rpc("referral_available_balance", { uid: userId });
          const balance = Number(bal || 0);
          if (balance > 0) {
            let apply = Math.min(balance, amountInCents);
            const remainder = amountInCents - apply;
            if (remainder === 0) referralFullyCovered = true;
            else if (remainder < 50) apply = amountInCents - 50;
            referralCreditApplied = apply;
            if (!referralFullyCovered) amountInCents = amountInCents - apply;
            logStep("Referral credit applied", { balance, referralCreditApplied, referralFullyCovered, newAmount: amountInCents });
          }
        }
      } catch (e) {
        logStep("Referral credit skipped (non-fatal)", { error: String(e) });
        referralCreditApplied = 0;
        referralFullyCovered = false;
      }
    }

    // Fully covered by credit → no Stripe charge; client purchases via the
    // dedicated no-charge path (book-with-credit / package mode).
    if (referralFullyCovered) {
      logStep("Package fully covered by referral credit — skipping Stripe", { referralCreditApplied, originalAmount });
      return new Response(JSON.stringify({
        fullyCovered: true,
        referralCreditApplied,
        originalAmount,
        ...discountFields,
        amount: 0,
        packageName: packageInfo.name,
        sessions: packageInfo.sessions,
        packageId: packageId.toString(),
      }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 200,
      });
    }

    // Check if customer exists
    const customers = await stripe.customers.list({ email, limit: 1 });
    let customerId: string | undefined;
    if (customers.data.length > 0) {
      customerId = customers.data[0].id;
      logStep("Found existing Stripe customer", { customerId });
    } else {
      // Create new customer
      const customer = await stripe.customers.create({
        email,
        name: `${firstName} ${lastName}`,
        phone: phone || undefined,
      });
      customerId = customer.id;
      logStep("Created new Stripe customer", { customerId });
    }

    // Store package details in metadata
    const packageMetadata = {
      // Origin marker — see create-payment-intent. Marks this charge as created
      // by MyFettleHub (Stripe account is shared with the separate [Website] app).
      source: "myfettlehub",
      userId,
      packageId: packageId.toString(),
      packageName: packageInfo.name,
      sessions: packageInfo.sessions.toString(),
      firstName,
      lastName,
      email,
      phone: phone || "",
      referralCreditApplied: referralCreditApplied ? String(referralCreditApplied) : "",
      // Discount audit trail (empty unless a code was actually applied), same
      // keys as create-payment-intent.
      couponCode: discountApplied ? normalizedCoupon : "",
      discountPercent: discountApplied && appliedDiscountPercent ? String(appliedDiscountPercent) : "",
      discountAmount: discountApplied ? String(appliedDiscountAmount) : "",
      promotionCodeId: appliedPromotionCodeId,
      couponId: appliedCouponId,
      originalAmount: discountApplied ? String(originalAmount) : "",
      // Where the purchase came from; see create-payment-intent.
      ...attributionMetadata(body.attribution),
    };

    // Create payment intent
    const paymentIntent = await stripe.paymentIntents.create({
      amount: amountInCents,
      currency: "eur",
      customer: customerId,
      metadata: packageMetadata,
      automatic_payment_methods: {
        enabled: true,
      },
      description: `[MyFettleHub] ${packageInfo.name} - ${packageInfo.sessions} therapy sessions - ${firstName} ${lastName}`,
    });

    logStep("Payment intent created", { 
      paymentIntentId: paymentIntent.id, 
      amount: amountInCents,
      livemode: paymentIntent.livemode 
    });

    // For the app's PaymentSheet; null unless the buyer email is the caller's own.
    const sheet = await paymentSheetFields(stripe, customerId, email, userEmail);

    return new Response(JSON.stringify({ 
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      customerId: sheet.customerId,
      ephemeralKey: sheet.ephemeralKey,
      amount: amountInCents,
      livemode: paymentIntent.livemode,
      packageName: packageInfo.name,
      sessions: packageInfo.sessions,
      referralCreditApplied,
      originalAmount,
      ...discountFields,
    }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 200,
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    logStep("ERROR", { message: errorMessage });
    return new Response(JSON.stringify({ error: errorMessage }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 500,
    });
  }
});

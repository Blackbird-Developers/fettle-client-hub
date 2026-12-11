// Where a visit came from: campaign tags, ad click id, referring site and
// landing page. Pure logic, no Deno or network imports, shared by:
//   - the hub front end (src/lib/booking/attribution.ts), which reads it
//     from the arrival URL and keeps it for the visit;
//   - track-booking-funnel, which stores it on funnel events;
//   - create-payment-intent / create-package-payment-intent, which copy it
//     into the PaymentIntent metadata so it survives when browser events
//     are blocked.
//
// Nothing personal: the referrer is kept as a host name only and the landing
// page as a path only, so no query strings (which can hold emails) are stored.

export const CLICK_ID_TYPES = ["gclid", "gbraid", "wbraid", "fbclid", "ttclid", "msclkid"] as const;
export type ClickIdType = (typeof CLICK_ID_TYPES)[number];

export interface Attribution {
  landing_page: string | null;
  referrer_host: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_term: string | null;
  utm_content: string | null;
  click_id_type: ClickIdType | null;
  click_id: string | null;
}

/** Longest value kept per field (the funnel table has the same limits). */
export const ATTRIBUTION_MAX = {
  landing_page: 200,
  referrer_host: 255,
  utm_source: 100,
  utm_medium: 100,
  utm_campaign: 150,
  utm_term: 150,
  utm_content: 150,
  click_id: 255,
} as const;

const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"] as const;

/**
 * Referrers that are a step inside a booking, not where the visit came from:
 * payment and sign-in round trips.
 */
const IGNORED_REFERRER_HOSTS = [
  "checkout.stripe.com",
  "hooks.stripe.com",
  "js.stripe.com",
  "pay.stripe.com",
  "accounts.google.com",
  "appleid.apple.com",
];
const IGNORED_REFERRER_SUFFIXES = [".supabase.co", ".stripe.com", ".revolut.com", ".paypal.com"];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Trimmed text without control characters, cut to max; null when empty. */
export function cleanText(value: unknown, max: number): string | null {
  if (typeof value === "number" && Number.isFinite(value)) value = String(value);
  if (typeof value !== "string") return null;
  let t = "";
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (code >= 32 && code !== 127) t += ch;
  }
  t = t.trim();
  return t ? t.slice(0, max) : null;
}

/** The path of a page address (no query string or hash), or null. */
export function cleanPath(value: unknown): string | null {
  const t = cleanText(value, 2000);
  if (!t) return null;
  let path: string;
  try {
    path = new URL(t, "https://my.fettle.ie").pathname;
  } catch {
    path = t.split(/[?#]/)[0];
  }
  return path.startsWith("/") ? path.slice(0, ATTRIBUTION_MAX.landing_page) : null;
}

/** A host name, lower case without "www.", or null when it doesn't look like one. */
export function cleanHost(value: unknown): string | null {
  const t = cleanText(value, ATTRIBUTION_MAX.referrer_host)?.toLowerCase().replace(/^www\./, "");
  return t && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(t) ? t : null;
}

/** An ad click id: letters, digits and - _ . ~ only. */
export function cleanClickId(value: unknown): string | null {
  const t = cleanText(value, ATTRIBUTION_MAX.click_id);
  return t && /^[A-Za-z0-9._~-]+$/.test(t) ? t : null;
}

export function cleanClickIdType(value: unknown): ClickIdType | null {
  const t = cleanText(value, 16)?.toLowerCase();
  return t && (CLICK_ID_TYPES as readonly string[]).includes(t) ? (t as ClickIdType) : null;
}

export const EMPTY_ATTRIBUTION: Attribution = {
  landing_page: null,
  referrer_host: null,
  utm_source: null,
  utm_medium: null,
  utm_campaign: null,
  utm_term: null,
  utm_content: null,
  click_id_type: null,
  click_id: null,
};

/** Every field checked and cut to size. Anything else in `raw` is dropped. */
export function cleanAttribution(raw: unknown): Attribution {
  const o = isObj(raw) ? raw : {};
  const clickId = cleanClickId(o.click_id);
  const clickIdType = cleanClickIdType(o.click_id_type);
  return {
    landing_page: cleanPath(o.landing_page),
    referrer_host: cleanHost(o.referrer_host),
    utm_source: cleanText(o.utm_source, ATTRIBUTION_MAX.utm_source),
    utm_medium: cleanText(o.utm_medium, ATTRIBUTION_MAX.utm_medium),
    utm_campaign: cleanText(o.utm_campaign, ATTRIBUTION_MAX.utm_campaign),
    utm_term: cleanText(o.utm_term, ATTRIBUTION_MAX.utm_term),
    utm_content: cleanText(o.utm_content, ATTRIBUTION_MAX.utm_content),
    // Only as a pair: an id without its type can't be used.
    click_id_type: clickId && clickIdType ? clickIdType : null,
    click_id: clickId && clickIdType ? clickId : null,
  };
}

/** The referring site's host, unless it is this site or a payment / sign-in step. */
export function externalReferrerHost(referrer: string | null | undefined, ownHost: string): string | null {
  if (!referrer) return null;
  let host: string | null;
  try {
    host = cleanHost(new URL(referrer).hostname);
  } catch {
    return null;
  }
  const own = cleanHost(ownHost);
  if (!host || host === own) return null;
  if (IGNORED_REFERRER_HOSTS.includes(host) || IGNORED_REFERRER_SUFFIXES.some((s) => host!.endsWith(s))) return null;
  return host;
}

/**
 * Attribution from an arrival URL and document.referrer. hasCampaign is true
 * when the URL carries a utm tag or an ad click id.
 */
export function attributionFromUrl(
  href: string,
  referrer: string | null | undefined,
  ownHost: string,
): Attribution & { hasCampaign: boolean } {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return { ...EMPTY_ATTRIBUTION, hasCampaign: false };
  }
  const p = url.searchParams;
  const out: Attribution = {
    ...EMPTY_ATTRIBUTION,
    landing_page: cleanPath(url.pathname),
    referrer_host: externalReferrerHost(referrer, ownHost),
  };
  for (const key of UTM_KEYS) out[key] = cleanText(p.get(key), ATTRIBUTION_MAX[key]);
  for (const type of CLICK_ID_TYPES) {
    const id = cleanClickId(p.get(type));
    if (id) {
      out.click_id_type = type;
      out.click_id = id;
      break;
    }
  }
  const hasCampaign = UTM_KEYS.some((k) => out[k] !== null) || out.click_id !== null;
  return { ...out, hasCampaign };
}

const SESSION_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * PaymentIntent metadata from a request body's `attribution` object: the
 * funnel session id, booking_flow and the fields above. Only filled keys
 * are returned (Stripe allows 50 keys a PaymentIntent), each at most 255
 * characters (Stripe's limit is 500).
 */
export function attributionMetadata(raw: unknown): Record<string, string> {
  const o = isObj(raw) ? raw : {};
  const out: Record<string, string> = {};
  const sessionId = typeof o.funnel_session_id === "string" ? o.funnel_session_id.trim() : "";
  if (SESSION_ID_RE.test(sessionId)) out.funnel_session_id = sessionId;
  const bookingFlow = cleanText(o.booking_flow, 64);
  if (bookingFlow && /^[a-z0-9_]+$/.test(bookingFlow)) out.booking_flow = bookingFlow;
  for (const [key, value] of Object.entries(cleanAttribution(o))) {
    if (value !== null) out[key] = value;
  }
  return out;
}

import { describe, expect, it } from "vitest";
import {
  attributionFromUrl,
  attributionMetadata,
  cleanAttribution,
  cleanHost,
  cleanPath,
  externalReferrerHost,
} from "./attribution.ts";

const OWN = "my.fettle.ie";

describe("attributionFromUrl", () => {
  it("reads utm tags, the first click id and the landing path", () => {
    const a = attributionFromUrl(
      "https://my.fettle.ie/book?therapist=12&utm_source=google&utm_medium=cpc&utm_campaign=Search%20-%20Couples&utm_term=couples+therapy&utm_content=ad1&gclid=Cj0KCQ-abc_123&fbclid=IwAR0",
      "https://www.google.com/",
      OWN,
    );
    expect(a).toEqual({
      landing_page: "/book",
      referrer_host: "google.com",
      utm_source: "google",
      utm_medium: "cpc",
      utm_campaign: "Search - Couples",
      utm_term: "couples therapy",
      utm_content: "ad1",
      click_id_type: "gclid",
      click_id: "Cj0KCQ-abc_123",
      hasCampaign: true,
    });
  });

  it("counts a click id alone as a campaign", () => {
    const a = attributionFromUrl("https://my.fettle.ie/packages?fbclid=IwAR0abc", "", OWN);
    expect(a).toMatchObject({ click_id_type: "fbclid", click_id: "IwAR0abc", hasCampaign: true });
  });

  it("is not a campaign without tags or click id, but keeps referrer and landing page", () => {
    const a = attributionFromUrl("https://my.fettle.ie/packages?bundle=6&fs=fs_abc12345", "https://fettle.ie/pricing/", OWN);
    expect(a).toMatchObject({ landing_page: "/packages", referrer_host: "fettle.ie", utm_source: null, hasCampaign: false });
  });

  it("never keeps a query string or a malformed click id", () => {
    const a = attributionFromUrl("https://my.fettle.ie/book?email=a@b.ie&gclid=<script>", "https://site.ie/x?email=a@b.ie", OWN);
    expect(JSON.stringify(a)).not.toContain("a@b.ie");
    expect(a.click_id).toBeNull();
  });

  it("survives a bad URL", () => {
    expect(attributionFromUrl("not a url", null, OWN).hasCampaign).toBe(false);
  });
});

describe("externalReferrerHost", () => {
  it("drops this site and payment or sign-in steps", () => {
    expect(externalReferrerHost("https://my.fettle.ie/login", OWN)).toBeNull();
    expect(externalReferrerHost("https://checkout.stripe.com/c/pay", OWN)).toBeNull();
    expect(externalReferrerHost("https://accounts.google.com/o/oauth2", OWN)).toBeNull();
    expect(externalReferrerHost("https://abc.supabase.co/auth/v1/verify", OWN)).toBeNull();
    expect(externalReferrerHost("", OWN)).toBeNull();
  });

  it("keeps other sites, without www", () => {
    expect(externalReferrerHost("https://www.fettle.ie/our-therapists/", OWN)).toBe("fettle.ie");
    expect(externalReferrerHost("https://l.instagram.com/", OWN)).toBe("l.instagram.com");
  });
});

describe("cleaners", () => {
  it("cleanPath keeps the path only", () => {
    expect(cleanPath("/book?x=1#y")).toBe("/book");
    expect(cleanPath("https://my.fettle.ie/packages?bundle=6")).toBe("/packages");
    expect(cleanPath("")).toBeNull();
  });

  it("cleanHost refuses anything that isn't a host name", () => {
    expect(cleanHost("WWW.Google.COM")).toBe("google.com");
    expect(cleanHost("google")).toBeNull();
    expect(cleanHost("evil.com/path")).toBeNull();
  });

  it("cleanAttribution drops unknown fields and keeps click ids only as a pair", () => {
    const a = cleanAttribution({ utm_source: "  meta ", click_id: "abc", email: "a@b.ie" });
    expect(a.utm_source).toBe("meta");
    expect(a.click_id).toBeNull();
    expect(JSON.stringify(a)).not.toContain("a@b.ie");
    expect(cleanAttribution("nope").utm_source).toBeNull();
  });
});

describe("attributionMetadata", () => {
  it("returns only the filled, checked keys", () => {
    expect(
      attributionMetadata({
        funnel_session_id: "fs_abcdef123456",
        booking_flow: "hub_quiz",
        utm_source: "google",
        utm_medium: null,
        click_id_type: "gclid",
        click_id: "Cj0KCQ",
        landing_page: "/book?therapist=1",
        email: "a@b.ie",
      }),
    ).toEqual({
      funnel_session_id: "fs_abcdef123456",
      booking_flow: "hub_quiz",
      utm_source: "google",
      click_id_type: "gclid",
      click_id: "Cj0KCQ",
      landing_page: "/book",
    });
  });

  it("drops a bad session id or booking flow and copes with no attribution", () => {
    expect(attributionMetadata({ funnel_session_id: "<x>", booking_flow: "Hub Quiz!" })).toEqual({});
    expect(attributionMetadata(undefined)).toEqual({});
  });

  it("keeps every value within Stripe's 500-character limit", () => {
    const meta = attributionMetadata({ utm_campaign: "x".repeat(900), click_id_type: "gclid", click_id: "y".repeat(900) });
    for (const v of Object.values(meta)) expect(v.length).toBeLessThanOrEqual(255);
  });
});

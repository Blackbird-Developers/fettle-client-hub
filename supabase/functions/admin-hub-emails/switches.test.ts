import { describe, expect, it } from "vitest";
import { EMAIL_SWITCH_IDS, parseEmailSwitches, readEmailSwitches } from "./switches.ts";

const reader = (values: Record<string, string>) => (name: string) => values[name];

describe("readEmailSwitches", () => {
  it("is all off when nothing is set", () => {
    const switches = readEmailSwitches(reader({}));
    expect(Object.values(switches).every((on) => on === false)).toBe(true);
    expect(Object.keys(switches).sort()).toEqual([...EMAIL_SWITCH_IDS].sort());
  });

  it("is on only for exactly \"true\", as the sending functions read it", () => {
    expect(readEmailSwitches(reader({ CHECKIN_EMAILS_LIVE: "true" })).checkin).toBe(true);
    expect(readEmailSwitches(reader({ CHECKIN_EMAILS_LIVE: "TRUE" })).checkin).toBe(false);
    expect(readEmailSwitches(reader({ CHECKIN_EMAILS_LIVE: "1" })).checkin).toBe(false);
    expect(readEmailSwitches(reader({ FIRST_SESSION_EMAILS_LIVE: "true" })).first_session).toBe(true);
    expect(readEmailSwitches(reader({ UNPAID_REMINDERS_LIVE: "true" })).payment_reminder).toBe(true);
    expect(readEmailSwitches(reader({ BUNDLE_EMAILS_LIVE: "true" })).bundle_other_bookings).toBe(true);
  });

  it("sends the existing clients' invite only when the portal emails are live", () => {
    expect(readEmailSwitches(reader({})).portal_invite_clients).toBe(false);
    const live = readEmailSwitches(reader({ PORTAL_EMAILS_LIVE: "true" }));
    expect(live.portal_invite_clients).toBe(true);
    expect(live.portal_invite_enquiries).toBe(false);
  });

  it("sends the new enquiries' invite only when it is listed too", () => {
    const both = readEmailSwitches(
      reader({ PORTAL_EMAILS_LIVE: "true", PORTAL_EMAILS_CAMPAIGNS: "existing_clients, new_enquiries" })
    );
    expect(both.portal_invite_clients).toBe(true);
    expect(both.portal_invite_enquiries).toBe(true);

    const enquiriesOnly = readEmailSwitches(reader({ PORTAL_EMAILS_LIVE: "true", PORTAL_EMAILS_CAMPAIGNS: "new_enquiries" }));
    expect(enquiriesOnly.portal_invite_clients).toBe(false);
    expect(enquiriesOnly.portal_invite_enquiries).toBe(true);

    const listedButNotLive = readEmailSwitches(reader({ PORTAL_EMAILS_CAMPAIGNS: "existing_clients,new_enquiries" }));
    expect(listedButNotLive.portal_invite_enquiries).toBe(false);
  });
});

describe("parseEmailSwitches", () => {
  it("reads a full set", () => {
    const all = Object.fromEntries(EMAIL_SWITCH_IDS.map((id) => [id, id === "checkin"]));
    expect(parseEmailSwitches(all)).toEqual(all);
  });

  it("refuses anything that isn't a full set of true or false", () => {
    expect(parseEmailSwitches(null)).toBeNull();
    expect(parseEmailSwitches("on")).toBeNull();
    expect(parseEmailSwitches({ checkin: true })).toBeNull();
    const withText = Object.fromEntries(EMAIL_SWITCH_IDS.map((id) => [id, "true"]));
    expect(parseEmailSwitches(withText)).toBeNull();
  });
});

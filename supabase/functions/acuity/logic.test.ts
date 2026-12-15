import { describe, expect, it } from "vitest";
import { appointmentsForCaller } from "./logic";

const NOW = new Date("2026-12-15T12:00:00Z");
const ALEX = 12862331;
const COURTNEY = 14071650;
const THERAPIST = 4567890;

const booking = (id: number, calendarID: number | string, datetime: string, canceled = false) => ({
  id,
  calendarID,
  datetime,
  canceled,
});

const pastAlex = booking(1, ALEX, "2026-10-06T10:00:00+0100");
const pastCourtney = booking(2, String(COURTNEY), "2026-11-20T10:00:00+0000");
const cancelledAlex = booking(3, ALEX, "2026-10-01T10:00:00+0100", true);
const nextAlex = booking(4, ALEX, "2026-12-18T12:40:00+0000");
const pastTherapy = booking(5, THERAPIST, "2026-12-01T10:00:00+0000");
const nextTherapy = booking(6, THERAPIST, "2026-12-20T10:00:00+0000");
const all = [pastAlex, pastCourtney, cancelledAlex, nextAlex, pastTherapy, nextTherapy];

describe("appointmentsForCaller", () => {
  it("leaves finished care team calls out for the app", () => {
    expect(appointmentsForCaller(all, "1.0.0", NOW)).toEqual([nextAlex, pastTherapy, nextTherapy]);
  });

  it("gives the app nothing when a free call is all the client has had", () => {
    expect(appointmentsForCaller([pastAlex], "1.0.0", NOW)).toEqual([]);
  });

  it("keeps a care team call in the app until it starts", () => {
    const at = new Date(nextAlex.datetime);
    expect(appointmentsForCaller([nextAlex], "1.0.0", new Date(at.getTime() - 1000))).toEqual([nextAlex]);
    expect(appointmentsForCaller([nextAlex], "1.0.0", at)).toEqual([]);
  });

  it("returns everything to the website, which never sends an app version", () => {
    expect(appointmentsForCaller(all, null, NOW)).toEqual(all);
  });
});

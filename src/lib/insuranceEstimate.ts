// What a health insurance plan could pay back over a policy year of Fettle
// sessions, for the fettle.ie insurance calculator. Same order as the
// insurance calculator prototype Alex reviewed: the plan's refund per session,
// then the yearly visits, then the out-patient excess, then the yearly limit.
// An estimate only: insurers decide each claim.
import { type Cover, refundPerSession } from "../../supabase/functions/_shared/insurance.ts";

export interface ClaimEstimate {
  sessions: number;
  /** Price paid per session. */
  fee: number;
  /** What the sessions cost before claiming. */
  paid: number;
  /** Refund for each session, after the excess and yearly limits. */
  refunds: number[];
  /** Sum of the refunds. */
  total: number;
  /** What's left to pay after claiming. */
  net: number;
  netPerSession: number;
  /** Refunds that went to the excess instead. */
  excessUsed: number;
  /** Sessions past the plan's yearly number of visits. */
  uncovered: number;
  /** The yearly limit, when it cut the refund. */
  limitedBy: number | null;
}

const cents = (n: number) => Math.round(n * 100) / 100;

/** The yearly limit that applies: the benefit's own cap or the out-patient limit, whichever is lower. */
function yearlyLimit(cover: Cover, outpatientLimit?: number): number {
  const own = cover && cover.yearlyCap ? cover.yearlyCap : Infinity;
  return Math.min(own, outpatientLimit && outpatientLimit > 0 ? outpatientLimit : Infinity);
}

export function estimateClaims(
  cover: Cover,
  fee: number,
  sessions: number,
  options: { excess?: number; outpatientLimit?: number } = {}
): ClaimEstimate {
  const n = Math.max(0, Math.floor(sessions));
  const per = refundPerSession(cover, fee);
  const limit = yearlyLimit(cover, options.outpatientLimit);
  let excessLeft = cover ? Math.max(0, options.excess ?? 0) : 0;
  let total = 0;
  let beforeLimit = 0;
  let excessUsed = 0;
  let uncovered = 0;
  const refunds: number[] = [];

  for (let i = 0; i < n; i++) {
    const covered = !!cover && (cover.visits === null || i < cover.visits);
    if (!covered) {
      if (cover) uncovered += 1;
      refunds.push(0);
      continue;
    }
    let refund = per;
    const toExcess = Math.min(excessLeft, refund);
    excessLeft -= toExcess;
    excessUsed += toExcess;
    refund -= toExcess;
    beforeLimit += refund;
    refund = Math.max(0, Math.min(refund, limit - total));
    total += refund;
    refunds.push(cents(refund));
  }

  const paid = cents(fee * n);
  total = cents(total);
  const net = cents(paid - total);
  return {
    sessions: n,
    fee,
    paid,
    refunds,
    total,
    net,
    netPerSession: n ? cents(net / n) : 0,
    excessUsed: cents(excessUsed),
    uncovered,
    limitedBy: total < cents(beforeLimit) ? limit : null,
  };
}

export type SessionsReason = "visits" | "limit" | "no-limit" | "no-cover";

/**
 * How many sessions to show by default: the plan's yearly visits, or fewer if
 * the yearly limit runs out first; 12 when the plan lists no visit limit and 6
 * when there's no cover we know of. Between 1 and 24.
 */
export function suggestedSessions(
  cover: Cover,
  fee: number,
  outpatientLimit?: number
): { sessions: number; reason: SessionsReason } {
  if (!cover) return { sessions: 6, reason: "no-cover" };
  let sessions = cover.visits ?? 12;
  let reason: SessionsReason = cover.visits ? "visits" : "no-limit";
  const per = refundPerSession(cover, fee);
  const limit = yearlyLimit(cover, outpatientLimit);
  if (per > 0 && Number.isFinite(limit) && Math.ceil(limit / per) < sessions) {
    sessions = Math.ceil(limit / per);
    reason = "limit";
  }
  return { sessions: Math.max(1, Math.min(sessions, 24)), reason };
}

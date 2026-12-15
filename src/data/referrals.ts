/**
 * Shared constants for the "Refer & Earn" feature.
 *
 * The deal: Give €20, Get €20. No limit.
 *  - The friend signs up with a code or link and pays for their first session
 *    or bundle with real money.
 *  - That payment unlocks €20 credit for each of them. It is credit towards a
 *    later booking, never money off the friend's first one.
 *
 * Credits are spendable on individual sessions AND packages/bundles, and are
 * never paid out as cash.
 *
 * Live data now comes from the `get_referral_overview` Supabase RPC
 * (see src/hooks/useReferrals.ts). This file only holds display constants.
 */

/** Reward amount per successful referral, in euros (server source of truth: referral_reward_cents). */
export const REFERRAL_REWARD = 20;

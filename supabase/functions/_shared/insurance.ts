// Health insurers and their plans, for members telling us their insurance
// (hub Profile, dashboard and booking) and, next, the fettle.ie insurance
// calculator, so both read one list. Shared by src (imported with the .ts
// extension) and edge functions; it imports nothing.
//
// Plan cover comes from the insurance calculator prototype's research
// (checked 2026-12-10); each plan keeps its source and how it was checked. It is
// what the insurer publishes, not a promise: insurers decide each claim.
// Re-check every plan when insurers publish new tables of benefits, then update
// PLANS_CHECKED_ON.

export const PLANS_CHECKED_ON = '2026-12-10';

export type InsurerId =
  | 'laya'
  | 'vhi'
  | 'irish_life'
  | 'level_health'
  | 'garda_medical_aid'
  | 'pomas'
  | 'other'
  | 'none';

/** What a plan pays back per session. */
export type Benefit =
  | { kind: 'fixed'; amount: number; visits: number | null; yearlyCap?: number }
  | { kind: 'percent'; percent: number; max?: number; visits: number | null; yearlyCap?: number };

/** false = the plan doesn't cover it; null = not in our data. */
export type Cover = Benefit | false | null;

export interface Plan {
  name: string;
  /** Adult individual sessions (couples sessions are claimed the same way). */
  adult: Cover;
  /** Youth sessions (ages 11 to 17). */
  youth: Cover;
  /** Yearly out-patient excess in euros, when known. */
  excess?: number;
  /** Yearly limit on all out-patient benefits in euros, when known. */
  outpatientLimit?: number;
  source: string;
  sourceNote: string;
}

export interface Insurer {
  id: InsurerId;
  name: string;
  short: string;
  /** Plans we hold cover details for; empty = members type their plan. */
  plans: Plan[];
  /**
   * Accreditation bodies whose fully accredited members the insurer refunds,
   * as the codes in the therapist table's Accreditation column ("iacp" for
   * "IACPFull"). null = not known, so nobody is marked either way.
   */
  recognises: string[] | null;
  phone?: string;
  website?: string;
}

function plan(name: string, adult: Cover, youth: Cover, source: string, sourceNote: string, extra: { excess?: number; outpatientLimit?: number } = {}): Plan {
  return { name, adult, youth, ...extra, source, sourceNote };
}

const LAYA_PLANS: Plan[] = [
  plan('Prime', { kind: 'fixed', amount: 40, visits: 20 }, { kind: 'fixed', amount: 50, visits: 8 }, 'https://www.layahealthcare.ie/productsandservices/plan/scheme/prime', 'Laya plan data, checked 11 Dec 2026', { excess: 10, outpatientLimit: 7650 }),
  plan('Inspire Access', { kind: 'percent', percent: 0.5, max: 40, visits: 12 }, { kind: 'percent', percent: 0.5, visits: 10 }, 'https://www.layahealthcare.ie/productsandservices/plan/scheme/inspire-access', 'Laya plan data, checked 11 Dec 2026', { excess: 1, outpatientLimit: 7650 }),
  plan('Inspire Assist', { kind: 'percent', percent: 0.5, max: 35, visits: 12 }, { kind: 'percent', percent: 0.5, max: 25, visits: 5 }, 'https://www.layahealthcare.ie/productsandservices/plan/scheme/inspire-assist', 'Laya plan data, checked 11 Dec 2026', { excess: 1, outpatientLimit: 1500 }),
  plan('Inspire Care', { kind: 'percent', percent: 0.5, max: 30, visits: 12 }, { kind: 'percent', percent: 0.5, max: 25, visits: 5 }, 'https://www.layahealthcare.ie/productsandservices/plan/scheme/inspire-care', 'Laya plan data, checked 11 Dec 2026', { excess: 10, outpatientLimit: 1000 }),
  plan('Inspire', { kind: 'percent', percent: 0.5, visits: 10 }, { kind: 'percent', percent: 0.5, visits: 10 }, 'https://www.layahealthcare.ie/productsandservices/plan/scheme/inspire', 'Laya plan data, checked 11 Dec 2026', { excess: 10, outpatientLimit: 1000 }),
  plan('Inspire Plus', { kind: 'percent', percent: 0.5, visits: 10 }, { kind: 'percent', percent: 0.5, visits: 10 }, 'https://www.layahealthcare.ie/productsandservices/plan/scheme/inspire-plus', 'Laya plan data, checked 11 Dec 2026', { excess: 10, outpatientLimit: 1000 }),
  plan('Momentum', { kind: 'percent', percent: 0.5, visits: 12 }, false, 'https://www.layahealthcare.ie/productsandservices/plan/scheme/momentum', 'Laya plan data, checked 11 Dec 2026', { excess: 10, outpatientLimit: 2000 }),
  plan('Simply Connect Plus', { kind: 'percent', percent: 0.5, visits: null }, { kind: 'percent', percent: 0.5, visits: 10 }, 'https://www.layahealthcare.ie/productsandservices/plan/scheme/simply-connect-plus', 'Laya plan data, checked 11 Dec 2026', { excess: 10, outpatientLimit: 1000 }),
  plan('CompanyCare Gold', { kind: 'percent', percent: 0.75, max: 40, visits: 8 }, { kind: 'percent', percent: 0.75, visits: 10 }, 'https://www.layahealthcare.ie/productsandservices/plan/scheme/companycare-gold', 'Laya plan data, checked 11 Dec 2026', { excess: 10, outpatientLimit: 7650 }),
  plan('Control 150 Secure', { kind: 'fixed', amount: 40, visits: 8 }, { kind: 'fixed', amount: 50, visits: 8 }, 'https://www.layahealthcare.ie/productsandservices/plan/scheme/control-150-secure', 'Laya plan data, checked 11 Dec 2026', { excess: 1, outpatientLimit: 6500 }),
  plan('Total Health Extra', { kind: 'percent', percent: 0.5, max: 40, visits: 8 }, false, 'https://www.layahealthcare.ie/productsandservices/plan/scheme/total-health-extra', 'Laya plan data, checked 11 Dec 2026', { excess: 50, outpatientLimit: 500 }),
  plan('Total Health (No Excess)', { kind: 'fixed', amount: 20, visits: 8 }, false, 'https://www.layahealthcare.ie/productsandservices/plan/scheme/total-health-no-excess', 'Laya plan data, checked 11 Dec 2026', { excess: 100, outpatientLimit: 6400 }),
  plan('Signify Care', { kind: 'fixed', amount: 25, visits: 3 }, { kind: 'fixed', amount: 30, visits: 8 }, 'https://www.layahealthcare.ie/productsandservices/plan/scheme/signify-care', 'Laya plan data, checked 11 Dec 2026', { excess: 10, outpatientLimit: 6500 }),
  plan('Simply Connect Care', false, false, 'https://www.layahealthcare.ie/productsandservices/plan/scheme/simply-connect-care', 'Laya plan data, checked 11 Dec 2026', { excess: 10, outpatientLimit: 1000 }),
];

const VHI_PLANS: Plan[] = [
  plan('Company Plan Plus Level 1', { kind: 'fixed', amount: 30, visits: 12 }, { kind: 'fixed', amount: 30, visits: 12 }, 'https://www.vhi.ie/pdf/myvhi/TOBCPPL1%20V65%20Oct24.pdf', 'Vhi table of benefits, Oct 2024 version'),
  plan('Company Plan Plus Level 1.3', { kind: 'fixed', amount: 30, visits: 12 }, { kind: 'fixed', amount: 30, visits: 12 }, 'https://www.vhi.ie/online-services/table-of-benefits?code=LIFCPPL13', 'Vhi table of benefits'),
  plan('EnhancedCare 350 Day to Day', { kind: 'fixed', amount: 25, visits: 6 }, { kind: 'fixed', amount: 25, visits: 6 }, 'https://vhi.ie/downloads/table-of-benefits/LIFEC350DD', 'Vhi table of benefits'),
  plan('FirstCare 250 Day to Day', { kind: 'fixed', amount: 20, visits: 6 }, { kind: 'fixed', amount: 20, visits: 6 }, 'https://vhi.ie/downloads/table-of-benefits/LIFFC250DD', 'Vhi table of benefits'),
  plan('Health Access', { kind: 'fixed', amount: 35, visits: 12 }, { kind: 'fixed', amount: 35, visits: 12 }, 'https://www.vhi.ie/pdf/myvhi/TOBHEALTHA%20V4401%20Oct23.pdf', 'Vhi table of benefits, Oct 2023 version', { excess: 100 }),
  plan('HealthSteps Silver', { kind: 'fixed', amount: 25, visits: 7 }, { kind: 'fixed', amount: 25, visits: 7 }, 'https://vhi.ie/downloads/table-of-benefits/HSTSLV', 'Vhi table of benefits from 1 Mar 2024', { excess: 1 }),
  plan('One Plan', { kind: 'fixed', amount: 25, visits: 6 }, { kind: 'fixed', amount: 25, visits: 6 }, 'https://www.vhi.ie/pdf/myvhi/TOBOP%20V45%20Oct23.pdf', 'Vhi table of benefits, Oct 2023 version'),
  plan('One+ Plan', { kind: 'fixed', amount: 25, visits: 6 }, { kind: 'fixed', amount: 25, visits: 6 }, 'https://www.vhi.ie/downloads/table-of-benefits/LIFOPP', 'Vhi table of benefits'),
  plan('PMI 64 10', { kind: 'fixed', amount: 150, visits: 20 }, { kind: 'fixed', amount: 150, visits: 20 }, 'https://vhi.ie/downloads/table-of-benefits/LIFPMI6410', 'Vhi table of benefits', { excess: 1 }),
  plan('PremiumCare', { kind: 'fixed', amount: 50, visits: 12 }, { kind: 'fixed', amount: 50, visits: 12 }, 'https://www.vhi.ie/downloads/HealthPlusPremVPremCareFeb2023.pdf', 'Vhi plan comparison, Feb 2023'),
  plan('PremiumCare Select', { kind: 'fixed', amount: 50, visits: 12 }, { kind: 'fixed', amount: 50, visits: 12 }, 'https://www.vhi.ie/pdf/myvhi/TOBPREMCSEL%20V1%20Jan25.pdf', 'Vhi table of benefits, Jan 2025 version'),
];

const IRISH_LIFE_PLANS: Plan[] = [
  plan('4D Future', { kind: 'percent', percent: 0.75, visits: 12, yearlyCap: 1250 }, null, 'https://www.irishlifehealth.ie/mediafiles/pdfs/tables-of-cover/4D-Future-TOC.pdf', 'Table of cover effective 1 Jul 2026'),
  plan('4D Health 4', { kind: 'percent', percent: 0.5, visits: 12, yearlyCap: 1000 }, null, 'https://www.irishlifehealth.ie/onlinesales/health-insurance-plans/4d-health-4', 'Irish Life Health plan page', { excess: 0 }),
  plan('Health Plan 26.1', { kind: 'percent', percent: 0.5, visits: 9, yearlyCap: 800 }, null, 'https://www.irishlifehealth.ie/health-insurance-plans/health-plan-26-1', 'Plan page, plans bought from 1 Jul 2026'),
  plan('Health Plan Fit', { kind: 'percent', percent: 0.5, visits: 9, yearlyCap: 800 }, null, 'https://www.irishlifehealth.ie/mediafiles/pdfs/tables-of-cover/Health_Plan_Fit_TOC.pdf', 'Table of cover effective 1 Jul 2026'),
  plan('HealthAction 3', { kind: 'percent', percent: 0.5, max: 100, visits: 10 }, null, 'https://www.irishlifehealth.ie/onlinesales/health-insurance-plans/healthaction-3', 'Irish Life Health plan page'),
  plan('HealthGuide 1', { kind: 'percent', percent: 0.5, visits: 12, yearlyCap: 300 }, null, 'https://www.hia.ie/sites/default/files/HealthGuide%201.pdf', 'Table of cover filed with the HIA, older version'),
  plan('HealthGuide 3', { kind: 'percent', percent: 0.75, visits: 12, yearlyCap: 1250 }, null, 'https://www.hia.ie/sites/default/files/HealthGuide%203.pdf', 'Table of cover filed with the HIA, older version'),
  plan('HealthGuide 4', { kind: 'percent', percent: 0.9, visits: 12, yearlyCap: 1250 }, null, 'https://www.hia.ie/sites/default/files/HealthGuide%204.pdf', 'Table of cover filed with the HIA, older version'),
  plan('Horizon 2', { kind: 'percent', percent: 0.5, visits: 12, yearlyCap: 1000 }, null, 'https://www.irishlifehealth.ie/mediafiles/pdfs/tables-of-cover/Horizon_2_TOC.pdf', 'Table of cover effective 31 Oct 2026'),
  plan('Horizon 3', { kind: 'percent', percent: 0.5, visits: 12, yearlyCap: 1000 }, null, 'https://www.irishlifehealth.ie/mediafiles/pdfs/tables-of-cover/Horizon_3_TOC.pdf', 'Table of cover effective 31 Oct 2026'),
  plan('Horizon 4', { kind: 'percent', percent: 0.5, visits: 12, yearlyCap: 1000 }, null, 'https://www.irishlifehealth.ie/mediafiles/pdfs/tables-of-cover/Horizon_4_TOC.pdf', 'Table of cover effective 1 Jul 2026'),
  plan('Nurses & Teachers Choice 2', { kind: 'percent', percent: 0.5, visits: 12, yearlyCap: 1000 }, null, 'https://www.irishlifehealth.ie/mediafiles/pdfs/tables-of-cover/Nurses-and-Teachers-Choice-2.pdf', 'Table of cover effective 1 Jul 2026'),
];

export const INSURERS: readonly Insurer[] = [
  {
    id: 'laya',
    name: 'Laya Healthcare',
    short: 'Laya',
    plans: LAYA_PLANS,
    // Counsellors and psychotherapists fully accredited with IACP, ICP, BABCP
    // or IABCP; psychologists chartered with PSI (Laya scheme rules, 2026).
    // "PSIFull" in the therapist table is read as chartered.
    recognises: ['iacp', 'icp', 'babcp', 'iabcp', 'psi'],
    phone: '021 202 2000',
    website: 'https://www.layahealthcare.ie',
  },
  {
    id: 'vhi',
    name: 'Vhi',
    short: 'Vhi',
    plans: VHI_PLANS,
    recognises: ['iacp', 'icp', 'psi'],
    phone: '056 444 4444',
    website: 'https://www.vhi.ie',
  },
  {
    id: 'irish_life',
    name: 'Irish Life Health',
    short: 'Irish Life',
    plans: IRISH_LIFE_PLANS,
    recognises: ['iacp', 'icp'],
    phone: '01 562 5100',
    website: 'https://www.irishlifehealth.ie',
  },
  { id: 'level_health', name: 'Level Health', short: 'Level Health', plans: [], recognises: null },
  { id: 'garda_medical_aid', name: 'Garda Medical Aid', short: 'Garda Medical Aid', plans: [], recognises: null },
  { id: 'pomas', name: 'POMAS', short: 'POMAS', plans: [], recognises: null },
  { id: 'other', name: 'Another insurer', short: 'Other', plans: [], recognises: null },
  { id: 'none', name: 'No health insurance', short: 'None', plans: [], recognises: null },
];

export const INSURER_IDS = INSURERS.map((i) => i.id) as readonly InsurerId[];

export function isInsurerId(value: unknown): value is InsurerId {
  return typeof value === 'string' && (INSURER_IDS as readonly string[]).includes(value);
}

export function insurerById(id: string | null | undefined): Insurer | null {
  return INSURERS.find((i) => i.id === id) ?? null;
}

/** The plan with this name (case and spacing ignored), or null. */
export function findPlan(insurerId: string | null | undefined, planName: string | null | undefined): Plan | null {
  const key = normalise(planName);
  if (!key) return null;
  return insurerById(insurerId)?.plans.find((p) => normalise(p.name) === key) ?? null;
}

function normalise(value: string | null | undefined): string {
  return String(value ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** The cover that applies to a session type. */
export function coverFor(plan: Plan | null, service: 'individual' | 'couples' | 'youth' = 'individual'): Cover {
  if (!plan) return null;
  return service === 'youth' ? plan.youth : plan.adult;
}

export const euro = (n: number) =>
  `€${n.toLocaleString('en-IE', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;

/** "up to €40 a session, 20 sessions a year" / "50% of the fee up to €40 a session, 12 sessions a year". */
export function benefitText(cover: Cover): string {
  if (cover === false) return 'no cover for this';
  if (!cover) return 'not in our data';
  let text = cover.kind === 'fixed'
    ? `up to ${euro(cover.amount)} a session`
    : `${Math.round(cover.percent * 100)}% of the fee${cover.max ? ` up to ${euro(cover.max)}` : ''} a session`;
  text += cover.visits ? `, ${cover.visits} session${cover.visits === 1 ? '' : 's'} a year` : ', no session limit listed';
  if (cover.yearlyCap) text += `, up to ${euro(cover.yearlyCap)} a year`;
  return text;
}

/** What the plan pays back for one session at this fee, before any excess or yearly limit. */
export function refundPerSession(cover: Cover, fee: number): number {
  if (!cover || !(fee > 0)) return 0;
  const raw = cover.kind === 'fixed' ? Math.min(cover.amount, fee) : Math.min(fee * cover.percent, cover.max ?? Infinity);
  return Math.round(raw * 100) / 100;
}

/**
 * Whether the insurer refunds sessions with a therapist holding this
 * accreditation (the therapist table's Accreditation value, e.g. "IACPFull",
 * "iacpful", "PSIPre"). true / false, or null when we can't tell: an insurer
 * we hold no rules for, or an accreditation we can't read.
 */
export function recognisesAccreditation(insurerId: string | null | undefined, accreditation: string | null | undefined): boolean | null {
  const insurer = insurerById(insurerId);
  if (!insurer || !insurer.recognises) return null;
  const raw = String(accreditation ?? '').toLowerCase().replace(/[\s_-]/g, '');
  const m = raw.match(/^([a-z]+?)(ful|full|pre)$/);
  if (!m) return null;
  return m[2] !== 'pre' && insurer.recognises.includes(m[1]);
}

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;

/** "Renews in March", or null. */
export function renewalText(month: number | null | undefined): string | null {
  return month && month >= 1 && month <= 12 ? `Renews in ${MONTHS[month - 1]}` : null;
}

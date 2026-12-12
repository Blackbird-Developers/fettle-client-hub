import { describe, expect, it } from 'vitest';
import {
  INSURERS,
  benefitText,
  coverFor,
  findPlan,
  insurerById,
  isInsurerId,
  recognisesAccreditation,
  refundPerSession,
  renewalText,
} from './insurance.ts';

describe('insurer list', () => {
  it('holds the three main insurers with their plans, and the others without', () => {
    expect(insurerById('laya')?.plans).toHaveLength(14);
    expect(insurerById('vhi')?.plans).toHaveLength(11);
    expect(insurerById('irish_life')?.plans).toHaveLength(12);
    for (const id of ['level_health', 'garda_medical_aid', 'pomas', 'other', 'none']) {
      expect(insurerById(id)?.plans).toEqual([]);
    }
  });

  it('gives every plan a source and unique name within its insurer', () => {
    for (const insurer of INSURERS) {
      const names = insurer.plans.map((p) => p.name.toLowerCase());
      expect(new Set(names).size).toBe(names.length);
      for (const p of insurer.plans) expect(p.source).toMatch(/^https:\/\//);
    }
  });

  it('knows its own ids', () => {
    expect(isInsurerId('irish_life')).toBe(true);
    expect(isInsurerId('bupa')).toBe(false);
    expect(isInsurerId(null)).toBe(false);
    expect(insurerById('bupa')).toBeNull();
  });
});

describe('findPlan', () => {
  it('matches a plan name whatever the case and spacing', () => {
    expect(findPlan('laya', '  prime ')?.name).toBe('Prime');
    expect(findPlan('vhi', 'company plan plus  level 1.3')?.name).toBe('Company Plan Plus Level 1.3');
  });

  it('returns null for a typed plan, another insurer or nothing', () => {
    expect(findPlan('laya', 'My work plan')).toBeNull();
    expect(findPlan('vhi', 'Prime')).toBeNull();
    expect(findPlan('laya', '')).toBeNull();
    expect(findPlan('other', 'Prime')).toBeNull();
  });
});

describe('cover and refunds', () => {
  const prime = findPlan('laya', 'Prime');
  const access = findPlan('laya', 'Inspire Access');
  const horizon = findPlan('irish_life', 'Horizon 4');

  it('describes the cover in plain words', () => {
    expect(benefitText(coverFor(prime))).toBe('up to €40 a session, 20 sessions a year');
    expect(benefitText(coverFor(prime, 'youth'))).toBe('up to €50 a session, 8 sessions a year');
    expect(benefitText(coverFor(access))).toBe('50% of the fee up to €40 a session, 12 sessions a year');
    expect(benefitText(coverFor(horizon))).toBe('50% of the fee a session, 12 sessions a year, up to €1,000 a year');
    expect(benefitText(coverFor(findPlan('laya', 'Simply Connect Plus')))).toBe('50% of the fee a session, no session limit listed');
    expect(benefitText(coverFor(findPlan('laya', 'Momentum'), 'youth'))).toBe('no cover for this');
    expect(benefitText(coverFor(horizon, 'youth'))).toBe('not in our data');
    expect(benefitText(null)).toBe('not in our data');
  });

  it('uses the adult cover for couples sessions', () => {
    expect(coverFor(prime, 'couples')).toBe(prime?.adult);
  });

  it('works out the refund for one session', () => {
    expect(refundPerSession(coverFor(prime), 95)).toBe(40);
    expect(refundPerSession(coverFor(prime), 30)).toBe(30);
    expect(refundPerSession(coverFor(access), 95)).toBe(40);
    expect(refundPerSession(coverFor(access), 70)).toBe(35);
    expect(refundPerSession(coverFor(horizon), 88)).toBe(44);
    expect(refundPerSession(false, 95)).toBe(0);
    expect(refundPerSession(null, 95)).toBe(0);
    expect(refundPerSession(coverFor(prime), 0)).toBe(0);
  });
});

describe('recognisesAccreditation', () => {
  it('reads the therapist table codes in their different spellings', () => {
    expect(recognisesAccreditation('laya', 'IACPFull')).toBe(true);
    expect(recognisesAccreditation('laya', 'iacpful')).toBe(true);
    expect(recognisesAccreditation('laya', 'BABCP Full')).toBe(true);
    expect(recognisesAccreditation('vhi', 'PSIFull')).toBe(true);
  });

  it('does not count pre-accredited members or bodies the insurer leaves out', () => {
    expect(recognisesAccreditation('laya', 'IACPPre')).toBe(false);
    expect(recognisesAccreditation('laya', 'BACPFull')).toBe(false);
    expect(recognisesAccreditation('irish_life', 'PSIFull')).toBe(false);
    expect(recognisesAccreditation('vhi', 'BABCPFull')).toBe(false);
  });

  it("can't tell for insurers without rules or unreadable codes", () => {
    expect(recognisesAccreditation('level_health', 'IACPFull')).toBeNull();
    expect(recognisesAccreditation('none', 'IACPFull')).toBeNull();
    expect(recognisesAccreditation('laya', null)).toBeNull();
    expect(recognisesAccreditation('laya', 'Chartered')).toBeNull();
  });
});

describe('renewalText', () => {
  it('names the month', () => {
    expect(renewalText(3)).toBe('Renews in March');
    expect(renewalText(null)).toBeNull();
    expect(renewalText(13)).toBeNull();
  });
});

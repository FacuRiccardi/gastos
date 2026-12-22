import { describe, it, expect } from 'vitest';
import { Timestamp } from '@google-cloud/firestore';
import { movementId } from '../src/installments.js';
import { findConversions, manualMovement, parseManual, formatReport } from '../scripts/lib/convertInstallments.js';

const INGEST_FROM = '2026-12-20';
const day = (d) => Timestamp.fromDate(new Date(`${d}T00:00:00-03:00`));

const movement = (over = {}) => ({
  kind: 'purchase',
  purchaseDate: '2026-12-08',
  purchaseTime: '14:05',
  merchant: 'DECATHLON',
  amount: 315500,
  currency: 'ARS',
  installments: 12,
  cardLast4: '0879',
  cardType: 'credit',
  cardHolder: 'JUAN',
  status: 'approved',
  ...over,
});
const vemayme = () =>
  movement({ purchaseDate: '2026-12-17', purchaseTime: '10:30', merchant: 'MERPAGO*VEMAYME', amount: 73610.92, installments: 3, cardLast4: '0861' });

const bbva = (over = {}) => ({
  purchaseDate: day('2026-12-08'),
  receivedAt: Timestamp.fromDate(new Date('2026-12-08T17:10:00Z')),
  merchant: 'DECATHLON ARGENTINA SA',
  amount: 315500,
  currency: 'ARS',
  cardLast4: '0879',
  cardType: 'credit',
  cardHolder: 'JUAN',
  status: 'approved',
  ...over,
});

describe('findConversions', () => {
  it('matches both real cases by card, day and amount, ignoring the merchant text', () => {
    const months = {
      '2026-12': {
        g1: bbva(),
        g2: bbva({ purchaseDate: day('2026-12-17'), merchant: 'MERCADOPAGO VEMAYME', amount: 73610.92, cardLast4: '0861' }),
        other: bbva({ amount: 1000 }),
      },
    };
    const { convert, review } = findConversions([movement(), vemayme()], months, INGEST_FROM);
    expect(review).toEqual([]);
    expect(convert).toEqual([
      { planId: movementId(movement()), movement: movement(), purchaseId: 'g1', month: '2026-12' },
      { planId: movementId(vemayme()), movement: vemayme(), purchaseId: 'g2', month: '2026-12' },
    ]);
  });

  it('compares amounts in cents', () => {
    const months = { '2026-12': { g2: bbva({ purchaseDate: day('2026-12-17'), amount: 73610.92000000001, cardLast4: '0861' }) } };
    expect(findConversions([vemayme()], months, INGEST_FROM).convert.map((c) => c.purchaseId)).toEqual(['g2']);
  });

  it('two candidates go to review as many; none as none', () => {
    const many = findConversions([movement()], { '2026-12': { a: bbva(), b: bbva() } }, INGEST_FROM);
    expect(many.convert).toEqual([]);
    expect(many.review).toEqual([{ movement: movement(), reason: 'many', candidates: ['2026-12/a', '2026-12/b'] }]);

    const none = findConversions(
      [movement()],
      { '2026-12': { a: bbva({ cardLast4: '0861' }), b: bbva({ purchaseDate: day('2026-12-09') }), c: bbva({ status: 'rejected' }) } },
      INGEST_FROM,
    );
    expect(none.convert).toEqual([]);
    expect(none.review).toEqual([{ movement: movement(), reason: 'none', candidates: [] }]);
  });

  it('ignores notices on or after INGEST_FROM, single payments, rejected movements and reversals', () => {
    const months = { '2026-12': { g1: bbva(), g3: bbva({ purchaseDate: day('2026-12-20') }) } };
    const result = findConversions(
      [
        movement({ purchaseDate: '2026-12-20' }),
        movement({ installments: 1 }),
        movement({ status: 'rejected' }),
        movement({ kind: 'reversal', installments: 1 }),
      ],
      months,
      INGEST_FROM,
    );
    expect(result).toEqual({ convert: [], review: [] });
  });

  it('the two copies of one notice give one entry', () => {
    const result = findConversions([movement(), { ...movement() }], { '2026-12': { g1: bbva() } }, INGEST_FROM);
    expect(result.convert).toHaveLength(1);
  });

  it('skips plans that already exist and never matches installments', () => {
    const months = { '2026-12': { g1: bbva(), [`${movementId(movement())}_1`]: bbva({ installment: { plan: 'x', number: 1, of: 12 } }) } };
    expect(findConversions([movement()], months, INGEST_FROM, { [movementId(movement())]: {} })).toEqual({ convert: [], review: [] });
    const onlyInstallment = { '2026-12': { p_1: bbva({ installment: { plan: 'p', number: 1, of: 12 } }) } };
    expect(findConversions([movement()], onlyInstallment, INGEST_FROM).review[0].reason).toBe('none');
  });

  it('two notices matching the same purchase both go to review', () => {
    const twin = movement({ purchaseTime: '14:06' });
    const result = findConversions([movement(), twin], { '2026-12': { g1: bbva() } }, INGEST_FROM);
    expect(result.convert).toEqual([]);
    expect(result.review.map((r) => r.reason)).toEqual(['shared', 'shared']);
    expect(result.review[0].candidates).toEqual(['2026-12/g1']);
  });
});

describe('manual conversions', () => {
  it('parses <month>/<purchaseId>:<N>', () => {
    expect(parseManual('2026-08/abc123:6')).toEqual({ month: '2026-08', purchaseId: 'abc123', count: 6 });
    for (const bad of ['2026-08/abc:1', '2026-8/abc:6', 'abc:6', '2026-08/abc', '2026-08/:3', '2026-08/a:x']) {
      expect(parseManual(bad)).toBeNull();
    }
  });

  it('builds the movement from the stored purchase', () => {
    const p = bbva({ purchaseDate: day('2026-08-31') });
    expect(manualMovement(p, 6)).toEqual({
      kind: 'purchase',
      purchaseDate: '2026-08-31',
      purchaseTime: '00:00',
      merchant: 'DECATHLON ARGENTINA SA',
      amount: 315500,
      currency: 'ARS',
      installments: 6,
      cardLast4: '0879',
      cardType: 'credit',
      cardHolder: 'JUAN',
      status: 'approved',
    });
  });
});

describe('formatReport', () => {
  it('lists conversions and reviews with a summary line', () => {
    const text = formatReport({
      convert: [{ planId: 'pw_x', movement: movement(), purchaseId: 'g1', month: '2026-12' }],
      review: [{ movement: vemayme(), reason: 'none', candidates: [] }],
      apply: false,
    });
    expect(text).toContain('DECATHLON');
    expect(text).toContain('2026-12/g1');
    expect(text).toContain('pw_x');
    expect(text).toContain('MERPAGO*VEMAYME');
    expect(text).toMatch(/none/);
    expect(text.trim().split('\n').at(-1)).toMatch(/DRY RUN: 1 to convert, 1 to review/);
  });
});

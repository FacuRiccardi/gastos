import { describe, expect, it } from 'vitest';
import { addDemoInstallments } from '../scripts/lib/demoInstallments.js';
import { decode, encode } from '../scripts/lib/dumpFormat.js';
import { dueInstallments } from '../src/installments.js';

const dump = () => ({
  months: [
    { id: '2026-10', data: { purchases: {}, edits: {}, incomes: {}, savings: {}, fixed: {}, rate: 1500, rateInherited: false, cap: 900000, capInherited: false } },
    { id: '2026-12', data: { purchases: {}, edits: {}, incomes: {}, savings: {}, fixed: {}, rate: 1500, rateInherited: true, cap: 900000, capInherited: true } },
  ],
  config: [
    { id: 'cards', data: { cards: { '0861_credit': { last4: '0861', type: 'credit', holder: 'JUAN', accountId: 'a1' } } } },
    { id: 'months', data: { list: ['2026-10', '2026-12'] } },
  ],
});

describe('demo installments seed', () => {
  it('adds a plan with two created installments, pending ones and a reversed purchase', () => {
    const data = dump();
    const { planId } = addDemoInstallments(data, '2026-12-21');
    const plan = data.config.find((c) => c.id === 'installments').data.plans[planId];
    expect(plan).toMatchObject({ count: 6, created: 2, status: 'active', firstDate: '2026-11-21', cardLast4: '0861' });
    // Installments 3-6 are future: none is due today, all are due once their dates come.
    expect(dueInstallments(plan, '2026-12-21')).toEqual([]);
    expect(dueInstallments(plan, '2027-04-21')).toEqual([3, 4, 5, 6]);

    const nov = data.months.find((m) => m.id === '2026-11').data;
    const dec = data.months.find((m) => m.id === '2026-12').data;
    expect(nov.purchases[`${planId}_1`].installment).toEqual({ plan: planId, number: 1, of: 6 });
    expect(dec.purchases[`${planId}_2`].installment).toEqual({ plan: planId, number: 2, of: 6 });
    expect(Object.values(dec.purchases).filter((p) => p.status === 'reversed')).toHaveLength(1);
    // A month created for the plan is shaped like the ones the ingestion service creates, and inherits rate and cap.
    expect(nov).toMatchObject({ edits: {}, incomes: {}, savings: {}, fixed: {}, rate: 1500, rateInherited: true, cap: 900000, capInherited: true });
    expect(data.config.find((c) => c.id === 'months').data.list).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(Object.keys(data.meta[0].data.items)).toEqual([`${planId}_1`, `${planId}_2`]);
    expect(data.meta[0].data.items[`${planId}_2`].installment).toEqual({ plan: planId, number: 2, of: expect.any(Number) });
  });

  it('survives the dump round trip (config/installments included)', () => {
    const data = dump();
    addDemoInstallments(data, '2027-01-05');
    const doc = data.config.find((c) => c.id === 'installments');
    expect(decode(JSON.parse(JSON.stringify(encode(decode(doc.data)))))).toEqual(decode(doc.data));
    const purchase = Object.values(data.months.find((m) => m.id === '2027-01').data.purchases)[0];
    expect(decode(purchase).purchaseDate.toDate().toISOString()).toBe('2027-01-05T03:00:00.000Z');
  });
});

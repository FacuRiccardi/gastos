import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { Firestore, FieldPath, FieldValue } from '@google-cloud/firestore';
import { createStore } from '../src/store.js';
import { monthOfDay } from '../src/months.js';
import { applyConversion, findConversions, manualMovement } from '../scripts/lib/convertInstallments.js';

let db;
let store;

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run with `npm run test:store` (Firestore emulator)');
  db = new Firestore({ projectId: 'demo-expenses' });
  store = createStore(db);
});

beforeEach(async () => {
  for (const name of ['months', 'config', 'meta', 'state']) await db.recursiveDelete(db.collection(name));
});

const purchase = (over = {}) => ({
  purchaseDate: '2026-10-15',
  receivedAt: new Date('2026-10-15T18:30:00Z'),
  merchant: 'RECARGAS EJEMPLO',
  amount: 12500,
  currency: 'ARS',
  cardLast4: '1234',
  cardType: 'credit',
  cardHolder: 'JUAN',
  status: 'approved',
  ...over,
});

const monthData = async (month) => (await db.doc(`months/${month}`).get()).data();
const uncategorized = async () => (await db.doc('meta/uncategorized').get()).data()?.items ?? {};

describe('store', () => {
  it('creates the month and returns true; a second call returns false and changes nothing', async () => {
    expect(await store.savePurchase('m1', purchase(), null)).toBe(true);
    const before = await monthData('2026-10');
    expect(await store.savePurchase('m1', purchase({ amount: 1 }), 'food')).toBe(false);
    const after = await monthData('2026-10');
    expect(after.purchases.m1.amount).toBe(12500);
    expect(after).toEqual(before);
    expect(after).toMatchObject({ edits: {}, incomes: {}, savings: {}, fixed: {} });
    expect(after.purchases.m1).toMatchObject({
      merchant: 'RECARGAS EJEMPLO', currency: 'ARS', cardLast4: '1234', cardType: 'credit', cardHolder: 'JUAN', status: 'approved',
    });
    expect(after.purchases.m1.receivedAt.toDate().toISOString()).toBe('2026-10-15T18:30:00.000Z');
  });

  it('reprocessing a categorized purchase keeps its category and does not list it again', async () => {
    await store.savePurchase('m1', purchase(), null);
    expect(Object.keys(await uncategorized())).toEqual(['m1']);
    await db.doc('months/2026-10').update(new FieldPath('edits', 'm1', 'category'), 'food');
    await db.doc('meta/uncategorized').update(new FieldPath('items', 'm1'), FieldValue.delete());

    expect(await store.savePurchase('m1', purchase(), null)).toBe(false);
    expect((await monthData('2026-10')).edits.m1.category).toBe('food');
    expect(await uncategorized()).toEqual({});
  });

  it('stores purchaseDate at 00:00 Buenos Aires in the month of that day', async () => {
    await store.savePurchase('m1', purchase({ purchaseDate: '2026-10-31' }), null);
    const data = await monthData('2026-10');
    expect(data.purchases.m1.purchaseDate.toDate().toISOString()).toBe('2026-10-31T03:00:00.000Z');
    expect((await db.doc('months/2026-11').get()).exists).toBe(false);
  });

  it('copies rate and cap from the latest earlier existing month and marks them inherited', async () => {
    await db.doc('months/2026-08').set({ rate: 1300, rateInherited: false, cap: 2e6, capInherited: false });
    await db.doc('months/2026-06').set({ rate: 1000, rateInherited: false, cap: 1e6, capInherited: false });
    await db.doc('config/months').set({ list: ['2026-08', '2026-06'] });

    await store.savePurchase('m1', purchase(), null);
    expect(await monthData('2026-10')).toMatchObject({ rate: 1300, rateInherited: true, cap: 2e6, capInherited: true });
    const list = (await db.doc('config/months').get()).data().list;
    expect([...list].sort()).toEqual(['2026-06', '2026-08', '2026-10']);
  });

  it('creates a month with null rate and cap when there is no earlier month', async () => {
    await db.doc('months/2026-12').set({ rate: 1500, rateInherited: false, cap: 3e6, capInherited: false });
    await db.doc('config/months').set({ list: ['2026-12'] });

    await store.savePurchase('m1', purchase(), null);
    expect(await monthData('2026-10')).toMatchObject({ rate: null, rateInherited: false, cap: null, capInherited: false });
  });

  it('writes the category to edits when given, else lists approved purchases as uncategorized', async () => {
    await store.savePurchase('cat', purchase(), 'food');
    await store.savePurchase('unc', purchase({ purchaseDate: '2026-10-20', amount: 700 }), null);
    await store.savePurchase('rej', purchase({ status: 'rejected' }), null);

    const data = await monthData('2026-10');
    expect(data.edits).toEqual({ cat: { category: 'food' } });
    const items = await uncategorized();
    expect(Object.keys(items)).toEqual(['unc']);
    expect(items.unc).toMatchObject({
      month: '2026-10', merchant: 'RECARGAS EJEMPLO', amount: 700, currency: 'ARS', cardLast4: '1234', cardType: 'credit', cardHolder: 'JUAN',
    });
    expect(items.unc.purchaseDate.toDate().toISOString()).toBe('2026-10-20T03:00:00.000Z');
  });

  it('writes seenCards only on the first purchase of a card in the month', async () => {
    await store.savePurchase('a', purchase({ purchaseDate: '2026-10-05' }), null);
    expect((await db.doc('config/cards').get()).data().seenCards).toEqual({
      '1234_credit': { last4: '1234', type: 'credit', holder: 'JUAN', lastSeen: '2026-10-05' },
    });

    await db.doc('config/cards').set({ seenCards: { '1234_credit': { last4: '1234', type: 'credit', holder: 'JUAN', lastSeen: 'manual' } } });
    await store.savePurchase('b', purchase({ purchaseDate: '2026-10-09' }), null);
    expect((await db.doc('config/cards').get()).data().seenCards['1234_credit'].lastSeen).toBe('manual');

    await store.savePurchase('c', purchase({ purchaseDate: '2026-10-10', cardType: 'debit' }), null);
    expect((await db.doc('config/cards').get()).data().seenCards['1234_debit'].lastSeen).toBe('2026-10-10');
  });

  it('getMerchantCategory reads config/merchants', async () => {
    await db.doc('config/merchants').set({ items: { recargas: { merchant: 'RECARGAS EJEMPLO', categoryId: 'phone' } } });
    expect(await store.getMerchantCategory('recargas')).toBe('phone');
    expect(await store.getMerchantCategory('other')).toBeNull();
    expect(await store.getMerchantCategory('')).toBeNull();
  });

  it('getHistoryId returns null when there is no state', async () => {
    expect(await store.getHistoryId()).toBeNull();
  });

  it('setHistoryId never goes backwards', async () => {
    await store.setHistoryId('200');
    await store.setHistoryId('150');
    expect(await store.getHistoryId()).toBe('200');
  });

  it('setHistoryId compares numerically', async () => {
    await store.setHistoryId('999');
    await store.setHistoryId('1000');
    expect(await store.getHistoryId()).toBe('1000');
  });
});

const movement = (over = {}) => ({
  kind: 'purchase',
  purchaseDate: '2026-12-08',
  purchaseTime: '14:05',
  merchant: 'DECATHLON',
  amount: 315500,
  currency: 'ARS',
  installments: 12,
  cardLast4: '1234',
  cardType: 'credit',
  cardHolder: 'JUAN',
  status: 'approved',
  ...over,
});

const reversal = (over = {}) => movement({ kind: 'reversal', installments: 1, ...over });
const plans = async () => (await db.doc('config/installments').get()).data();
const receivedAt = new Date('2026-12-08T17:10:00Z');

describe('savePurchase extras', () => {
  it('stores purchaseTime, installment and share as given', async () => {
    const share = { personId: 'p', percent: 50 };
    await store.savePurchase('m1', purchase({ purchaseTime: '09:15', installment: { plan: 'pl', number: 2, of: 3 } }), 'food', share);
    const data = await monthData('2026-10');
    expect(data.purchases.m1).toMatchObject({ purchaseTime: '09:15', installment: { plan: 'pl', number: 2, of: 3 } });
    expect(data.edits.m1).toEqual({ category: 'food', share });

    await store.savePurchase('m2', purchase(), null, share);
    expect((await monthData('2026-10')).edits.m2).toEqual({ share });
    expect((await monthData('2026-10')).purchases.m2.purchaseTime).toBeUndefined();
  });
});

describe('installment plans', () => {
  it('savePlan writes the plan and installment 1 once', async () => {
    expect(await store.savePlan('pl', movement(), receivedAt, null)).toBe(true);
    expect(await store.savePlan('pl', movement(), receivedAt, 'food')).toBe(false);

    const doc = await plans();
    expect(doc.edits).toEqual({});
    expect(doc.plans).toEqual({
      pl: {
        merchant: 'DECATHLON', total: 315500, currency: 'ARS', count: 12, cardLast4: '1234', cardType: 'credit', cardHolder: 'JUAN',
        firstDate: '2026-12-08', purchaseTime: '14:05', created: 1, status: 'active',
      },
    });
    const month = await monthData('2026-12');
    expect(Object.keys(month.purchases)).toEqual(['pl_1']);
    expect(month.purchases.pl_1).toMatchObject({
      amount: 26291.66, merchant: 'DECATHLON', currency: 'ARS', status: 'approved', purchaseTime: '14:05',
      installment: { plan: 'pl', number: 1, of: 12 },
    });
    expect(month.purchases.pl_1.receivedAt.toDate().toISOString()).toBe('2026-12-08T17:10:00.000Z');
    expect(Object.keys(await uncategorized())).toEqual(['pl_1']);
    expect((await uncategorized()).pl_1).toMatchObject({ month: '2026-12', merchant: 'DECATHLON', installment: { plan: 'pl', number: 1, of: 12 } });
  });

  it('savePlan adds to an existing config/installments and writes the category of installment 1', async () => {
    await db.doc('config/installments').set({ plans: {}, edits: { other: { category: 'x' } } });
    expect(await store.savePlan('pl', movement(), receivedAt, 'sport')).toBe(true);
    expect(Object.keys((await plans()).plans)).toEqual(['pl']);
    expect((await plans()).edits).toEqual({ other: { category: 'x' } });
    expect((await monthData('2026-12')).edits.pl_1).toEqual({ category: 'sport' });
    expect(await uncategorized()).toEqual({});
  });

  it('createDueInstallments writes the installments whose date arrived, once', async () => {
    await db.doc('months/2026-12').set({ rate: 1500, rateInherited: false, cap: 3e6, capInherited: false, purchases: {}, edits: {} });
    await db.doc('config/months').set({ list: ['2026-12'] });
    await store.savePlan('pl', movement(), receivedAt, null);

    expect(await store.createDueInstallments('2027-03-08')).toBe(3);
    for (const [month, k, date] of [['2027-01', 2, '2027-01-08'], ['2027-02', 3, '2027-02-08'], ['2027-03', 4, '2027-03-08']]) {
      const data = await monthData(month);
      expect(Object.keys(data.purchases)).toEqual([`pl_${k}`]);
      expect(data.purchases[`pl_${k}`]).toMatchObject({
        amount: 26291.66, merchant: 'DECATHLON', currency: 'ARS', cardLast4: '1234', cardType: 'credit', cardHolder: 'JUAN',
        status: 'approved', purchaseTime: '00:00', installment: { plan: 'pl', number: k, of: 12 },
      });
      expect(data.purchases[`pl_${k}`].purchaseDate.toDate().toISOString()).toBe(`${date}T03:00:00.000Z`);
      expect(data).toMatchObject({ rate: 1500, rateInherited: true, cap: 3e6, capInherited: true });
    }
    expect((await plans()).plans.pl.created).toBe(4);
    expect(Object.keys(await uncategorized()).sort()).toEqual(['pl_1', 'pl_2', 'pl_3', 'pl_4']);
    expect((await uncategorized()).pl_3.installment).toEqual({ plan: 'pl', number: 3, of: 12 });
    expect([...(await db.doc('config/months').get()).data().list].sort()).toEqual(['2026-12', '2027-01', '2027-02', '2027-03']);

    expect(await store.createDueInstallments('2027-03-08')).toBe(0);
    expect((await db.doc('months/2027-04').get()).exists).toBe(false);
  });

  it('createDueInstallments returns 0 without config/installments and before the next date', async () => {
    expect(await store.createDueInstallments('2027-03-08')).toBe(0);
    await store.savePlan('pl', movement(), receivedAt, null);
    expect(await store.createDueInstallments('2027-01-07')).toBe(0);
    expect((await db.doc('months/2027-01').get()).exists).toBe(false);
  });

  it('new installments take category and share from the plan edits', async () => {
    await store.savePlan('pl', movement(), receivedAt, null);
    const share = { personId: 'p', percent: 50 };
    await db.doc('config/installments').update(new FieldPath('edits', 'pl'), { category: 'c1', share });

    expect(await store.createDueInstallments('2027-02-08')).toBe(2);
    expect((await monthData('2027-01')).edits.pl_2).toEqual({ category: 'c1', share });
    expect((await monthData('2027-02')).edits.pl_3).toEqual({ category: 'c1', share });
    expect(Object.keys(await uncategorized())).toEqual(['pl_1']);
  });

  it('without plan edits, new installments take the merchant dictionary category', async () => {
    await store.savePlan('pl', movement(), receivedAt, null);
    await db.doc('config/merchants').set({ items: { decathlon: { merchant: 'DECATHLON', categoryId: 'sport' } } });

    expect(await store.createDueInstallments('2027-01-08')).toBe(1);
    expect((await monthData('2027-01')).edits.pl_2).toEqual({ category: 'sport' });
    expect(Object.keys(await uncategorized())).toEqual(['pl_1']);
  });

  it('createDueInstallments logs a failing plan and still writes the others', async () => {
    await store.savePlan('pl', movement(), receivedAt, null);
    // A broken plan, sorted before 'pl': without a currency Firestore rejects the installment (undefined field).
    const { currency: _currency, ...broken } = { ...(await plans()).plans.pl, merchant: 'OTRO' };
    await db.doc('config/installments').update(new FieldPath('plans', 'a_bad'), broken);
    const logger = { error: vi.fn() };

    expect(await store.createDueInstallments('2027-01-08', logger)).toBe(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0][0]).toMatchObject({ severity: 'ERROR', planId: 'a_bad' });
    expect(Object.keys((await monthData('2027-01')).purchases)).toEqual(['pl_2']);
    expect((await plans()).plans).toMatchObject({ pl: { created: 2 }, a_bad: { created: 1 } });
  });

  it('the last installment absorbs the rounding remainder', async () => {
    await store.savePlan('pl', movement({ amount: 100, installments: 3, purchaseDate: '2026-11-30' }), receivedAt, null);
    expect(await store.createDueInstallments('2027-01-30')).toBe(2);
    expect((await monthData('2026-11')).purchases.pl_1.amount).toBe(33.33);
    expect((await monthData('2026-12')).purchases.pl_2.amount).toBe(33.33);
    expect((await monthData('2027-01')).purchases.pl_3.amount).toBe(33.34);
    expect((await plans()).plans.pl.created).toBe(3);
    expect(await store.createDueInstallments('2027-12-31')).toBe(0);
  });
});

describe('reversals', () => {
  it('reverses the most recent identical purchase once', async () => {
    await store.savePurchase('early', purchase({ purchaseDate: '2026-12-10', purchaseTime: '10:00' }), null);
    await store.savePurchase('late', purchase({ purchaseDate: '2026-12-10', purchaseTime: '10:10' }), null);
    const rev = reversal({ purchaseDate: '2026-12-11', purchaseTime: '08:00', merchant: 'RECARGAS EJEMPLO', amount: 12500 });

    expect(await store.applyReversal('rv', rev)).toBe('reversed');
    expect(await store.applyReversal('rv', rev)).toBe('already');

    const data = await monthData('2026-12');
    expect(data.purchases.late).toMatchObject({ status: 'reversed', reversedBy: 'rv' });
    expect(data.purchases.early.status).toBe('approved');
    expect(data.purchases.early.reversedBy).toBeUndefined();
    expect(Object.keys(await uncategorized())).toEqual(['early']);
  });

  it('a second, different reversal takes the remaining purchase', async () => {
    await store.savePurchase('early', purchase({ purchaseDate: '2026-12-10', purchaseTime: '10:00' }), null);
    await store.savePurchase('late', purchase({ purchaseDate: '2026-12-10', purchaseTime: '10:10' }), null);
    const rev = reversal({ purchaseDate: '2026-12-11', purchaseTime: '08:00', merchant: 'RECARGAS EJEMPLO', amount: 12500 });
    await store.applyReversal('rv1', rev);
    expect(await store.applyReversal('rv2', { ...rev, purchaseTime: '08:01' })).toBe('reversed');
    expect((await monthData('2026-12')).purchases.early).toMatchObject({ status: 'reversed', reversedBy: 'rv2' });
    expect(await store.applyReversal('rv3', { ...rev, purchaseTime: '08:02' })).toBe('not-found');
  });

  it('finds the purchase in the previous month and ignores later, older, other-card or rejected ones', async () => {
    await store.savePurchase('prev', purchase({ purchaseDate: '2026-11-25', purchaseTime: '12:00' }), null);
    await store.savePurchase('after', purchase({ purchaseDate: '2026-12-02', purchaseTime: '09:00' }), null);
    await store.savePurchase('old', purchase({ purchaseDate: '2026-11-01', purchaseTime: '09:00' }), null);
    await store.savePurchase('card', purchase({ purchaseDate: '2026-11-30', cardLast4: '5678' }), null);
    await store.savePurchase('rej', purchase({ purchaseDate: '2026-11-30', status: 'rejected' }), null);
    await store.savePurchase('usd', purchase({ purchaseDate: '2026-11-30', currency: 'USD' }), null);
    const rev = reversal({ purchaseDate: '2026-12-02', purchaseTime: '08:00', merchant: 'RECARGAS EJEMPLO', amount: 12500 });

    expect(await store.applyReversal('rv', rev)).toBe('reversed');
    expect((await monthData('2026-11')).purchases.prev).toMatchObject({ status: 'reversed', reversedBy: 'rv' });
    const statuses = { ...(await monthData('2026-11')).purchases, ...(await monthData('2026-12')).purchases };
    expect(Object.fromEntries(Object.entries(statuses).map(([id, p]) => [id, p.status]))).toEqual({
      prev: 'reversed', after: 'approved', old: 'approved', card: 'approved', rej: 'rejected', usd: 'approved',
    });
  });

  it('reversing a plan total cancels the plan and reverses its installments', async () => {
    await store.savePlan('pl', movement(), receivedAt, null);
    await store.createDueInstallments('2027-01-08');
    const rev = reversal({ purchaseDate: '2027-01-02', purchaseTime: '10:00', amount: 315500 });

    expect(await store.applyReversal('rv', rev)).toBe('reversed');
    expect((await plans()).plans.pl.status).toBe('cancelled');
    expect((await monthData('2026-12')).purchases.pl_1).toMatchObject({ status: 'reversed', reversedBy: 'rv' });
    expect((await monthData('2027-01')).purchases.pl_2).toMatchObject({ status: 'reversed', reversedBy: 'rv' });
    expect(await uncategorized()).toEqual({});

    expect(await store.applyReversal('rv', rev)).toBe('already');
    expect(await store.createDueInstallments('2027-12-31')).toBe(0);
    expect((await db.doc('months/2027-02').get()).exists).toBe(false);
  });

  it('an installment amount does not reverse a single installment', async () => {
    await store.savePlan('pl', movement(), receivedAt, null);
    expect(await store.applyReversal('rv', reversal({ purchaseDate: '2026-12-09', amount: 26291.66 }))).toBe('not-found');
    expect((await monthData('2026-12')).purchases.pl_1.status).toBe('approved');
  });

  it('a reversal with no candidate writes nothing', async () => {
    await store.savePurchase('m1', purchase({ purchaseDate: '2026-12-10' }), null);
    const before = { month: await monthData('2026-12'), unc: await uncategorized() };
    expect(await store.applyReversal('rv', reversal({ purchaseDate: '2026-12-11', merchant: 'OTRO', amount: 12500 }))).toBe('not-found');
    expect(await store.applyReversal('rv', reversal({ purchaseDate: '2026-12-11', merchant: 'RECARGAS EJEMPLO', amount: 999 }))).toBe('not-found');
    expect({ month: await monthData('2026-12'), unc: await uncategorized() }).toEqual(before);
    expect((await db.doc('config/installments').get()).exists).toBe(false);
  });
});

describe('converting BBVA installment purchases', () => {
  const bbvaPurchase = (over = {}) => purchase({ purchaseDate: '2026-12-08', merchant: 'DECATHLON ARGENTINA', amount: 315500, ...over });
  const share = { personId: 'p', percent: 50 };

  it('replaces the BBVA purchase with a plan and its installment 1, carrying category and share, once', async () => {
    await store.savePurchase('g1', bbvaPurchase(), 'c1', share);
    await store.savePurchase('g2', purchase({ purchaseDate: '2026-12-08' }), null);
    // A stale uncategorized entry of the BBVA purchase must go too.
    await db.doc('meta/uncategorized').update(new FieldPath('items', 'g1'), { month: '2026-12' });

    const { convert } = findConversions([movement()], { '2026-12': (await monthData('2026-12')).purchases }, '2026-12-20');
    expect(convert.map((c) => c.purchaseId)).toEqual(['g1']);
    const [conversion] = convert;
    const { planId } = conversion;
    expect(await applyConversion(db, store, conversion)).toBe('converted');

    const month = await monthData('2026-12');
    expect(month.purchases.g1).toBeUndefined();
    expect(month.edits.g1).toBeUndefined();
    expect(month.purchases.g2).toBeDefined();
    expect(month.purchases[`${planId}_1`]).toMatchObject({
      amount: 26291.66, merchant: 'DECATHLON', purchaseTime: '14:05', status: 'approved', installment: { plan: planId, number: 1, of: 12 },
    });
    expect(month.purchases[`${planId}_1`].purchaseDate.toDate().toISOString()).toBe('2026-12-08T03:00:00.000Z');
    expect(month.edits[`${planId}_1`]).toEqual({ category: 'c1', share });
    expect(Object.keys(await uncategorized())).toEqual(['g2']);
    const doc = await plans();
    expect(doc.plans[planId]).toMatchObject({ merchant: 'DECATHLON', total: 315500, count: 12, firstDate: '2026-12-08', created: 1, status: 'active' });
    expect(doc.edits[planId]).toEqual({ category: 'c1', share });

    const before = { month: await monthData('2026-12'), plans: await plans(), unc: await uncategorized() };
    expect(await applyConversion(db, store, conversion)).toBe('plan-exists');
    expect(findConversions([movement()], { '2026-12': month.purchases }, '2026-12-20', doc.plans)).toEqual({ convert: [], review: [] });
    expect({ month: await monthData('2026-12'), plans: await plans(), unc: await uncategorized() }).toEqual(before);
  });

  it('an uncategorized BBVA purchase leaves the plan without edits and installment 1 uncategorized', async () => {
    await db.doc('config/installments').set({ plans: {}, edits: {} });
    await store.savePurchase('g1', bbvaPurchase(), null);
    const planId = 'pw_x';
    expect(await applyConversion(db, store, { planId, movement: movement(), purchaseId: 'g1', month: '2026-12' })).toBe('converted');
    expect(Object.keys(await uncategorized())).toEqual([`${planId}_1`]);
    expect((await plans()).edits).toEqual({});
    expect((await monthData('2026-12')).edits).toEqual({});
  });

  it('writes nothing when the BBVA purchase is gone', async () => {
    await store.savePurchase('g2', purchase({ purchaseDate: '2026-12-08' }), null);
    const before = await monthData('2026-12');
    expect(await applyConversion(db, store, { planId: 'pw_x', movement: movement(), purchaseId: 'g1', month: '2026-12' })).toBe('purchase-gone');
    expect(await monthData('2026-12')).toEqual(before);
    expect((await db.doc('config/installments').get()).exists).toBe(false);
  });

  it('aborts the whole conversion when installment 1 already exists', async () => {
    await store.savePurchase('g1', bbvaPurchase(), 'c1');
    await store.savePurchase('pw_x_1', purchase({ purchaseDate: '2026-12-08', amount: 5 }), null);
    const before = { month: await monthData('2026-12'), unc: await uncategorized() };
    await expect(applyConversion(db, store, { planId: 'pw_x', movement: movement(), purchaseId: 'g1', month: '2026-12' })).rejects.toThrow(
      /pw_x_1 already exists/,
    );
    expect({ month: await monthData('2026-12'), unc: await uncategorized() }).toEqual(before);
    expect((await db.doc('config/installments').get()).exists).toBe(false);
  });

  it('writes nothing when the BBVA purchase changed since it was matched', async () => {
    const conversion = { planId: 'pw_x', movement: movement(), purchaseId: 'g1', month: '2026-12' };
    for (const change of [{ status: 'rejected' }, { cardLast4: '9999' }, { amount: 315500.01 }, { purchaseDate: '2026-12-09' }]) {
      await db.recursiveDelete(db.collection('months'));
      await db.recursiveDelete(db.collection('meta'));
      await store.savePurchase('g1', bbvaPurchase(change), 'c1');
      const month = monthOfDay(change.purchaseDate ?? '2026-12-08');
      const before = await monthData(month);
      expect(await applyConversion(db, store, { ...conversion, month })).toBe('purchase-changed');
      expect(await monthData(month)).toEqual(before);
    }
    expect((await db.doc('config/installments').get()).exists).toBe(false);
  });

  it('a manual conversion of an old purchase then gets its past installments', async () => {
    await store.savePurchase('g1', bbvaPurchase({ purchaseDate: '2026-10-31', amount: 900 }), 'c1');
    const stored = (await monthData('2026-10')).purchases.g1;
    const m = manualMovement(stored, 3);
    expect(await applyConversion(db, store, { planId: 'pl', movement: m, purchaseId: 'g1', month: '2026-10' })).toBe('converted');
    expect(await store.createDueInstallments('2026-12-21')).toBe(1);

    expect(Object.keys((await monthData('2026-10')).purchases)).toEqual(['pl_1']);
    expect((await monthData('2026-10')).purchases.pl_1).toMatchObject({ purchaseTime: '00:00', merchant: 'DECATHLON ARGENTINA', amount: 300 });
    expect((await monthData('2026-11')).purchases.pl_2).toMatchObject({ amount: 300, installment: { plan: 'pl', number: 2, of: 3 } });
    expect((await monthData('2026-11')).edits.pl_2).toEqual({ category: 'c1' });
    expect((await plans()).plans.pl.created).toBe(2);
  });
});

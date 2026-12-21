import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { processNotification, reconcile } from '../src/sync.js';
import { parsePayway } from '../src/payway.js';
import { movementId } from '../src/installments.js';

const base = JSON.parse(readFileSync(new URL('./fixtures/gmail-message.json', import.meta.url), 'utf8'));

function msg(id, html) {
  const m = structuredClone(base);
  m.id = id;
  if (html !== undefined) m.payload.parts[0].parts[0].body.data = Buffer.from(html).toString('base64url');
  return m;
}

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const purchaseId = movementId(parsePayway(fixture('payway-purchase.html')));
const planId = movementId(parsePayway(fixture('payway-installments.html')));

// Same fakes as test/sync.test.js, with a merchant dictionary (key -> categoryId).
function fakeStore(dictionary = {}) {
  const expenses = new Map();
  let historyId = null;
  return {
    expenses,
    savePurchase: vi.fn(async (id, p) => {
      if (expenses.has(id)) return false;
      expenses.set(id, p);
      return true;
    }),
    savePlan: vi.fn(async () => true),
    createDueInstallments: vi.fn(async () => 0),
    applyReversal: vi.fn(async () => 'reversed'),
    getMerchantCategory: vi.fn(async (key) => dictionary[key] ?? null),
    getHistoryId: vi.fn(async () => historyId),
    setHistoryId: vi.fn(async (id) => {
      if (historyId === null || BigInt(id) > BigInt(historyId)) historyId = String(id);
    }),
  };
}

function fakeGmail(messages) {
  return {
    getMessage: vi.fn(async (id) => messages[id]),
    listHistory: vi.fn(async () => ({ messageIds: Object.keys(messages), historyId: '500' })),
    listMessages: vi.fn(async () => Object.keys(messages)),
    startWatch: vi.fn(async () => ({ historyId: '100' })),
  };
}

const config = { user: 'user@example.com', labelName: 'card-expenses' };
const notification = { emailAddress: 'user@example.com', historyId: '500' };
let store, logger;
const deps = (gmail) => ({ gmail, store, config, logger });

beforeEach(() => {
  logger = { info: vi.fn(), error: vi.fn(), warn: vi.fn() };
});

describe('processNotification with the merchant dictionary', () => {
  it('passes the dictionary category (or null) to savePurchase', async () => {
    store = fakeStore({ 'merpago-almacendearma': 'comida' });
    await store.setHistoryId('400');
    const r = await processNotification(deps(fakeGmail({ m1: msg('m1') })), notification);
    expect(r.saved).toBe(1);
    expect(store.getMerchantCategory).toHaveBeenCalledWith('merpago-almacendearma');
    expect(store.savePurchase).toHaveBeenCalledWith(purchaseId, expect.objectContaining({ merchant: 'MERPAGO*ALMACENDEARMA' }), 'comida');

    store = fakeStore();
    await store.setHistoryId('400');
    await processNotification(deps(fakeGmail({ m1: msg('m1') })), notification);
    expect(store.getMerchantCategory).toHaveBeenCalledTimes(1);
    expect(store.savePurchase).toHaveBeenCalledWith(purchaseId, expect.any(Object), null);
  });

  it('keeps the rest of the purchase data when it adds the category', async () => {
    store = fakeStore({ 'merpago-almacendearma': 'cat-recargas' });
    await store.setHistoryId('400');
    await processNotification(deps(fakeGmail({ m1: msg('m1') })), notification);
    expect(store.expenses.get(purchaseId)).toMatchObject({ amount: 17499, purchaseDate: '2026-12-16' });
    expect(store.expenses.get(purchaseId).receivedAt).toBeInstanceOf(Date);
  });
});

describe('installment plans with the merchant dictionary', () => {
  it('passes the dictionary category (or null) to savePlan', async () => {
    store = fakeStore({ decathlon: 'deporte' });
    await store.setHistoryId('400');
    const r = await processNotification(deps(fakeGmail({ p1: msg('p1', fixture('payway-installments.html')) })), notification);
    expect(r.saved).toBe(1);
    expect(store.getMerchantCategory).toHaveBeenCalledWith('decathlon');
    expect(store.savePlan).toHaveBeenCalledWith(planId, expect.objectContaining({ merchant: 'DECATHLON' }), expect.any(Date), 'deporte');
  });
});

describe('reconcile with the merchant dictionary', () => {
  it('sets the categoryId of a missing purchase when the merchant is in the dictionary', async () => {
    store = fakeStore({ 'merpago-almacendearma': 'cat-recargas' });
    const r = await reconcile(deps(fakeGmail({ m1: msg('m1') })));
    expect(r.saved).toBe(1);
    expect(store.savePurchase).toHaveBeenCalledWith(purchaseId, expect.any(Object), 'cat-recargas');
  });

  it('does not set a categoryId when the dictionary returns null', async () => {
    store = fakeStore();
    await reconcile(deps(fakeGmail({ m1: msg('m1') })));
    expect(store.savePurchase).toHaveBeenCalledWith(purchaseId, expect.any(Object), null);
  });
});

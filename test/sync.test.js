import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { processNotification, reconcile, renewWatch, HistoryExpiredError } from '../src/sync.js';
import { parsePayway } from '../src/payway.js';
import { movementId } from '../src/installments.js';

const base = JSON.parse(readFileSync(new URL('./fixtures/gmail-message.json', import.meta.url), 'utf8'));

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
// Id under which a notice is stored: the content hash of its movement, not the Gmail message id.
const idOf = (name) => movementId(parsePayway(fixture(name)));
const BBVA_SENDER = 'avisos-bbva-ar@bbva.com';

function msg(id, { from, subject, html } = {}) {
  const m = structuredClone(base);
  m.id = id;
  if (from) m.payload.headers.find((h) => h.name === 'From').value = from;
  if (subject) m.payload.headers.find((h) => h.name === 'Subject').value = subject;
  if (html !== undefined) m.payload.parts[0].parts[0].body.data = Buffer.from(html).toString('base64url');
  return m;
}

function fakeStore() {
  const expenses = new Map();
  const plans = new Map();
  let historyId = null;
  return {
    expenses,
    plans,
    savePurchase: vi.fn(async (id, e) => {
      if (expenses.has(id)) return false;
      expenses.set(id, e);
      return true;
    }),
    savePlan: vi.fn(async (id, movement, receivedAt, categoryId) => {
      if (plans.has(id)) return false;
      plans.set(id, { movement, receivedAt, categoryId });
      return true;
    }),
    createDueInstallments: vi.fn(async () => 0),
    applyReversal: vi.fn(async () => 'reversed'),
    getMerchantCategory: vi.fn(async () => null),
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
let store, logger;
const deps = (gmail) => ({ gmail, store, config, logger });
const notification = { emailAddress: 'user@example.com', historyId: '500' };

beforeEach(() => {
  store = fakeStore();
  logger = { info: vi.fn(), error: vi.fn(), warn: vi.fn() };
});

describe('processNotification', () => {
  it('saves a new purchase under the id of its movement, not the message id', async () => {
    await store.setHistoryId('400');
    const r = await processNotification(deps(fakeGmail({ m1: msg('m1') })), notification);
    expect(r.saved).toBe(1);
    const id = idOf('payway-purchase.html');
    expect(store.savePurchase).toHaveBeenCalledTimes(1);
    expect(store.savePurchase.mock.calls[0][0]).toBe(id);
    expect(store.expenses.has('m1')).toBe(false);
    expect(store.expenses.get(id)).toMatchObject({
      merchant: 'MERPAGO*ALMACENDEARMA',
      amount: 17499,
      currency: 'ARS',
      purchaseDate: '2026-12-16',
      purchaseTime: '13:42',
      cardLast4: '1234',
      cardType: 'credit',
      cardHolder: 'JUAN',
      status: 'approved',
    });
    expect(store.expenses.get(id).receivedAt).toBeInstanceOf(Date);
    expect(store.expenses.get(id)).not.toHaveProperty('kind');
    expect(store.expenses.get(id)).not.toHaveProperty('installments');
    expect(await store.getHistoryId()).toBe('500');
  });

  it('ignores a different sender or subject, including the old BBVA notices', async () => {
    await store.setHistoryId('400');
    const gmail = fakeGmail({
      a: msg('a', { from: 'promos@other.com' }),
      b: msg('b', { subject: 'Account statement' }),
      c: msg('c', { from: BBVA_SENDER, subject: 'Compra aprobada' }),
    });
    const r = await processNotification(deps(gmail), notification);
    expect(r.saved).toBe(0);
    expect(store.expenses.size).toBe(0);
    expect(store.savePlan).not.toHaveBeenCalled();
    expect(store.applyReversal).not.toHaveBeenCalled();
  });

  it('does not duplicate when the same notification is reprocessed', async () => {
    await store.setHistoryId('400');
    const gmail = fakeGmail({ m1: msg('m1') });
    const r1 = await processNotification(deps(gmail), notification);
    const r2 = await processNotification(deps(gmail), { ...notification, historyId: '501' });
    expect([r1.saved, r2.saved]).toEqual([1, 0]);
    expect(store.expenses.size).toBe(1);
  });

  it('ignores notifications for another emailAddress', async () => {
    const gmail = fakeGmail({ m1: msg('m1') });
    const r = await processNotification(deps(gmail), { emailAddress: 'other@gmail.com', historyId: '500' });
    expect(r.saved).toBe(0);
    expect(gmail.listHistory).not.toHaveBeenCalled();
  });

  it('an email without the expected fields logs ERROR, is not saved and does not throw; the rest of the batch is processed', async () => {
    await store.setHistoryId('400');
    const gmail = fakeGmail({ bad: msg('bad', { html: '<p>new format</p>' }), m2: msg('m2') });
    const r = await processNotification(deps(gmail), notification);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(r.saved).toBe(1);
    expect(store.expenses.has('bad')).toBe(false);
  });

  it('two notices of the same movement in one batch (different greeting) save it once', async () => {
    await store.setHistoryId('400');
    const other = fixture('payway-purchase.html').replace(/(<span>)JUAN P PEREZ(<\/span><\/p>)/, '$1MARIA L GOMEZ$2');
    expect(other).toContain('MARIA L GOMEZ');
    const gmail = fakeGmail({ m1: msg('m1'), m2: msg('m2', { html: other }) });
    const r = await processNotification(deps(gmail), notification);
    expect(r.saved).toBe(1);
    expect(store.savePurchase).toHaveBeenCalledTimes(2);
    expect(store.expenses.size).toBe(1);
  });

  it('a Gmail failure other than 404 propagates', async () => {
    await store.setHistoryId('400');
    const gmail = fakeGmail({});
    gmail.listHistory.mockRejectedValue(new Error('503 backend error'));
    await expect(processNotification(deps(gmail), notification)).rejects.toThrow('503');
    expect(await store.getHistoryId()).toBe('400');
  });

  it('an expired history (HistoryExpiredError) falls back to reconcile and resets the historyId', async () => {
    await store.setHistoryId('10');
    const gmail = fakeGmail({ m1: msg('m1') });
    gmail.listHistory.mockRejectedValue(new HistoryExpiredError());
    const r = await processNotification(deps(gmail), notification);
    expect(gmail.listMessages).toHaveBeenCalledTimes(1);
    expect(r.saved).toBe(1);
    expect(await store.getHistoryId()).toBe('500');
  });

  it('does not move the historyId backwards on an old notification', async () => {
    await store.setHistoryId('800');
    const gmail = fakeGmail({ m1: msg('m1') });
    const r = await processNotification(deps(gmail), { ...notification, historyId: '700' });
    expect(r.saved).toBe(0);
    expect(gmail.listHistory).not.toHaveBeenCalled();
    expect(await store.getHistoryId()).toBe('800');
  });
});

describe('rejected purchases', () => {
  it('saves a rejected purchase marked as rejected', async () => {
    await store.setHistoryId('400');
    const html = fixture('payway-denied.html');
    const r = await processNotification(deps(fakeGmail({ rej: msg('rej', { html }) })), notification);
    expect(r.saved).toBe(1);
    expect(store.expenses.get(idOf('payway-denied.html'))).toMatchObject({ status: 'rejected', merchant: 'MundoTicket', amount: 55000 });
  });

  it('never creates a plan for a rejected movement, even if it mentions installments', async () => {
    await store.setHistoryId('400');
    const html = fixture('payway-denied.html').replace('<span>55.000,00</span>', '<span>55.000,00 en 3 cuotas</span>');
    expect(parsePayway(html)).toMatchObject({ status: 'rejected', installments: 3 });
    const r = await processNotification(deps(fakeGmail({ rej: msg('rej', { html }) })), notification);
    expect(r.saved).toBe(1);
    expect(store.savePlan).not.toHaveBeenCalled();
    expect(store.savePurchase).toHaveBeenCalledTimes(1);
    const saved = store.savePurchase.mock.calls[0][1];
    expect(saved).toMatchObject({ status: 'rejected', amount: 55000 });
    expect(saved).not.toHaveProperty('installments');
  });
});

describe('purchases in installments', () => {
  it('creates a plan instead of a purchase', async () => {
    await store.setHistoryId('400');
    const html = fixture('payway-installments.html');
    const r = await processNotification(deps(fakeGmail({ p1: msg('p1', { html }) })), notification);
    expect(r.saved).toBe(1);
    expect(store.savePurchase).not.toHaveBeenCalled();
    expect(store.savePlan).toHaveBeenCalledTimes(1);
    const [planId, movement, receivedAt, categoryId] = store.savePlan.mock.calls[0];
    expect(planId).toBe(idOf('payway-installments.html'));
    expect(movement).toMatchObject({ merchant: 'DECATHLON', amount: 315500, installments: 12, purchaseDate: '2026-12-08' });
    expect(receivedAt).toBeInstanceOf(Date);
    expect(categoryId).toBeNull();
  });

  it('does not count a plan that already exists', async () => {
    await store.setHistoryId('400');
    const html = fixture('payway-installments.html');
    const gmail = fakeGmail({ p1: msg('p1', { html }), p2: msg('p2', { html }) });
    const r = await processNotification(deps(gmail), notification);
    expect(r.saved).toBe(1);
    expect(store.plans.size).toBe(1);
  });
});

describe('reversals', () => {
  const html = fixture('payway-reversal.html');

  it('applies the reversal under its own id and does not count it as saved', async () => {
    await store.setHistoryId('400');
    const r = await processNotification(deps(fakeGmail({ r1: msg('r1', { html }) })), notification);
    expect(r.saved).toBe(0);
    expect(store.applyReversal).toHaveBeenCalledTimes(1);
    const [id, movement] = store.applyReversal.mock.calls[0];
    expect(id).toBe(idOf('payway-reversal.html'));
    expect(movement).toMatchObject({ kind: 'reversal', merchant: 'UBR PENDINGUB', amount: 11640 });
    expect(store.savePurchase).not.toHaveBeenCalled();
    expect(store.savePlan).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("logs INFO when the reversal was 'already' applied", async () => {
    await store.setHistoryId('400');
    store.applyReversal.mockResolvedValue('already');
    await processNotification(deps(fakeGmail({ r1: msg('r1', { html }) })), notification);
    expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({ id: idOf('payway-reversal.html') }));
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("logs a WARNING (not an ERROR) when no purchase matches ('not-found')", async () => {
    await store.setHistoryId('400');
    store.applyReversal.mockResolvedValue('not-found');
    const r = await processNotification(deps(fakeGmail({ r1: msg('r1', { html }) })), notification);
    expect(r.saved).toBe(0);
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ severity: 'WARNING', id: idOf('payway-reversal.html'), message: expect.any(String) }),
    );
  });
});

describe('INGEST_FROM', () => {
  const run = (ingestFrom, name = 'payway-purchase.html') => {
    const gmail = fakeGmail({ m1: msg('m1', { html: fixture(name) }) });
    return processNotification({ gmail, store, config: { ...config, ingestFrom }, logger }, notification);
  };

  it('ignores a purchase dated before the cut-off, with an INFO log', async () => {
    await store.setHistoryId('400');
    const r = await run('2026-12-17');
    expect(r.saved).toBe(0);
    expect(store.savePurchase).not.toHaveBeenCalled();
    expect(store.getMerchantCategory).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('keeps a purchase dated on or after the cut-off', async () => {
    await store.setHistoryId('400');
    expect((await run('2026-12-16')).saved).toBe(1);
  });

  it('ignores an installments notice and a reversal dated before the cut-off', async () => {
    await store.setHistoryId('400');
    await run('2026-12-10', 'payway-installments.html'); // 2026-12-08
    await run('2026-12-10', 'payway-reversal.html'); // 2026-12-04
    expect(store.savePlan).not.toHaveBeenCalled();
    expect(store.applyReversal).not.toHaveBeenCalled();
  });

  it('processes everything when ingestFrom is null or missing', async () => {
    await store.setHistoryId('400');
    expect((await run(null)).saved).toBe(1);
    store = fakeStore();
    await store.setHistoryId('400');
    expect((await run(undefined)).saved).toBe(1);
  });
});

describe('permanent errors do not block progress', () => {
  it('a deleted message (404 on getMessage) is skipped and the historyId advances', async () => {
    await store.setHistoryId('400');
    const gmail = fakeGmail({ deleted: msg('deleted'), m2: msg('m2') });
    gmail.getMessage.mockImplementation(async (id) => {
      if (id === 'deleted') throw Object.assign(new Error('Not Found'), { code: 404 });
      return msg(id);
    });
    const r = await processNotification(deps(gmail), notification);
    expect(r.saved).toBe(1);
    expect(logger.error).not.toHaveBeenCalled();
    expect(await store.getHistoryId()).toBe('500');
  });

  it('an email from another sender without text/html is ignored without an alert', async () => {
    await store.setHistoryId('400');
    const odd = msg('odd', { from: 'friend@other.com' });
    odd.payload.parts = [{ mimeType: 'text/plain', body: { data: Buffer.from('hello').toString('base64url') } }];
    const r = await processNotification(deps(fakeGmail({ odd })), notification);
    expect(r.saved).toBe(0);
    expect(logger.error).not.toHaveBeenCalled();
  });
});

describe('reconcile', () => {
  it('saves missing emails and does not duplicate existing ones', async () => {
    const gmail = fakeGmail({
      m1: msg('m1'),
      m2: msg('m2', { html: fixture('payway-direct-debit.html') }),
    });
    await store.savePurchase(idOf('payway-purchase.html'), { merchant: 'previous' }, null);
    const r = await reconcile(deps(gmail));
    expect(r.saved).toBe(1);
    expect(store.expenses.get(idOf('payway-purchase.html')).merchant).toBe('previous');
    expect(store.expenses.get(idOf('payway-direct-debit.html')).merchant).toBe('NETFLIX.COM');
    expect(gmail.listMessages).toHaveBeenCalledWith('label:card-expenses newer_than:3d');
  });
});

describe('reconcile with a custom window', () => {
  it('searches the given number of days', async () => {
    const gmail = fakeGmail({});
    await reconcile(deps(gmail), { days: 35 });
    expect(gmail.listMessages).toHaveBeenCalledWith('label:card-expenses newer_than:35d');
  });
});

describe('reconcile with a label name that contains spaces', () => {
  it('uses hyphens in the Gmail search, as Gmail requires', async () => {
    const gmail = fakeGmail({});
    await reconcile({ gmail, store, config: { ...config, labelName: 'Gastos Visa' }, logger });
    expect(gmail.listMessages).toHaveBeenCalledWith('label:Gastos-Visa newer_than:3d');
  });
});

describe('renewWatch', () => {
  it('stores the initial historyId only if there was none', async () => {
    const gmail = fakeGmail({});
    await renewWatch(deps(gmail));
    expect(await store.getHistoryId()).toBe('100');
    store.setHistoryId.mockClear();
    await store.setHistoryId('300');
    gmail.startWatch.mockResolvedValue({ historyId: '999' });
    await renewWatch(deps(gmail));
    expect(await store.getHistoryId()).toBe('300');
    expect(gmail.startWatch).toHaveBeenCalledTimes(2);
  });

  it('creates the installments that are already due, once, with today in Buenos Aires', async () => {
    const gmail = fakeGmail({});
    await renewWatch(deps(gmail));
    expect(store.createDueInstallments).toHaveBeenCalledTimes(1);
    expect(store.createDueInstallments).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), expect.objectContaining({ error: expect.any(Function) }));
  });
});

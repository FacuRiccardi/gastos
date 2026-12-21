// Sample installment data for the local emulator (scripts/seed-emulator.js --demo-installments), laid
// out exactly like the ingestion service writes it: one 6-installment plan in config/installments with
// installments 1 and 2 already created (as purchases of last month and this one) and 3-6 pending, and
// one reversed purchase. Works on the dump in its encoded form ({ collection: [{ id, data }] }, with
// Timestamps as { __ts }), so it needs no Firebase code. Merchants and amounts are made up.
import { installmentAmounts, installmentDate } from '../../src/installments.js';

const MERCHANT = 'TIENDA DEMO CUOTAS';
const REVERSED_MERCHANT = 'COMERCIO DEMO REVERSADO';
const PLAN_ID = 'pw_demo0000000000000001';
const REVERSAL_ID = 'pw_demo0000000000000002';
const COUNT = 6;
const TOTAL = 120000;
const FALLBACK_CARD = { last4: '1234', type: 'credit', holder: 'JUAN' };

const day = (n) => String(n).padStart(2, '0');
// Purchase dates are stored at 00:00 Buenos Aires (03:00 UTC).
const dayStamp = (d) => ({ __ts: new Date(`${d}T00:00:00-03:00`).toISOString() });
const isoDay = (y, m, d) => `${String(y).padStart(4, '0')}-${day(m)}-${day(d)}`;

function docOf(collection, id) {
  return collection.find((d) => d.id === id);
}

/** The month doc for `month`, created in the shape of the ingestion service when the dump lacks it. */
function monthDoc(data, month) {
  data.months ??= [];
  let doc = docOf(data.months, month);
  if (!doc) {
    const earlier = data.months.filter((m) => m.id < month).sort((a, b) => a.id.localeCompare(b.id)).at(-1)?.data;
    doc = {
      id: month,
      data: {
        purchases: {},
        edits: {},
        incomes: {},
        savings: {},
        fixed: {},
        rate: earlier?.rate ?? null,
        rateInherited: earlier?.rate != null,
        cap: earlier?.cap ?? null,
        capInherited: earlier?.cap != null,
      },
    };
    data.months.push(doc);
  }
  doc.data.purchases ??= {};
  doc.data.edits ??= {};
  return doc;
}

/** The document `id` of `collection` in the dump, created empty when missing. */
function docIn(data, collection, id, empty) {
  data[collection] ??= [];
  let doc = docOf(data[collection], id);
  if (!doc) data[collection].push((doc = { id, data: empty }));
  return doc;
}

/**
 * Adds the sample plan and reversed purchase to `data` (mutates it) relative to `today`
 * ('YYYY-MM-DD', Buenos Aires). Returns { plan, ids } for logging.
 */
export function addDemoInstallments(data, today) {
  const [y, m, d] = today.split('-').map(Number);
  // Installment 1 is last month, 2 this month; day <= 28 so no date is clamped and 2 is not after today.
  const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1];
  const firstDate = isoDay(py, pm, Math.min(d, 28));
  const card = Object.values(docOf(data.config ?? [], 'cards')?.data.cards ?? {})[0] ?? FALLBACK_CARD;
  const { last4: cardLast4, type: cardType, holder: cardHolder } = card;
  const amounts = installmentAmounts(TOTAL, COUNT);
  const created = 2;

  const plan = {
    merchant: MERCHANT,
    total: TOTAL,
    currency: 'ARS',
    count: COUNT,
    cardLast4,
    cardType,
    cardHolder,
    firstDate,
    purchaseTime: '12:00',
    created,
    status: 'active',
  };
  const installments = docIn(data, 'config', 'installments', { plans: {}, edits: {} });
  installments.data.plans = { ...installments.data.plans, [PLAN_ID]: plan };

  const uncategorized = docIn(data, 'meta', 'uncategorized', { items: {} });
  const ids = [];
  for (let k = 1; k <= created; k++) {
    const date = installmentDate(firstDate, k);
    const id = `${PLAN_ID}_${k}`;
    const month = monthDoc(data, date.slice(0, 7));
    const purchaseDate = dayStamp(date);
    const receivedAt = { __ts: new Date(`${date}T12:00:00-03:00`).toISOString() };
    month.data.purchases[id] = {
      purchaseDate,
      receivedAt,
      merchant: MERCHANT,
      amount: amounts[k - 1],
      currency: 'ARS',
      cardLast4,
      cardType,
      cardHolder,
      status: 'approved',
      purchaseTime: k === 1 ? plan.purchaseTime : '00:00',
      installment: { plan: PLAN_ID, number: k, of: COUNT },
    };
    // No category yet: the plan waits in "sin categoría" like any new purchase.
    uncategorized.data.items[id] = { month: date.slice(0, 7), merchant: MERCHANT, amount: amounts[k - 1], currency: 'ARS', purchaseDate, cardLast4, cardType, cardHolder, installment: { plan: PLAN_ID, number: k, of: COUNT } };
    ids.push(id);
  }

  const reversedId = 'pw_demo0000000000000003';
  monthDoc(data, today.slice(0, 7)).data.purchases[reversedId] = {
    purchaseDate: dayStamp(today),
    receivedAt: { __ts: new Date(`${today}T12:00:00-03:00`).toISOString() },
    merchant: REVERSED_MERCHANT,
    amount: 8500,
    currency: 'ARS',
    cardLast4,
    cardType,
    cardHolder,
    status: 'reversed',
    reversedBy: REVERSAL_ID,
    purchaseTime: '10:30',
  };
  ids.push(reversedId);

  const list = docIn(data, 'config', 'months', { list: [] });
  list.data.list = [...new Set([...(list.data.list ?? []), ...data.months.map((mm) => mm.id)])].sort();
  return { planId: PLAN_ID, ids };
}

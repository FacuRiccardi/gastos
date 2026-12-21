import { FieldPath, FieldValue, Timestamp } from '@google-cloud/firestore';
import { inheritSource, monthOfDay } from './months.js';
import { dueInstallments, installmentAmounts, installmentDate } from './installments.js';
import { merchantKey } from './merchant.js';

const STATE_DOC = 'state/sync';
const MERCHANTS_DOC = 'config/merchants';
const MONTHS_DOC = 'config/months';
const CARDS_DOC = 'config/cards';
const INSTALLMENTS_DOC = 'config/installments';
const UNCATEGORIZED_DOC = 'meta/uncategorized';

const BUENOS_AIRES_OFFSET_MS = -3 * 60 * 60 * 1000;
const REVERSAL_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

// Structured logs for Cloud Logging when the caller passes no logger.
const consoleLogger = { error: (o) => console.error(JSON.stringify({ severity: 'ERROR', ...o })) };

const cardKey = (last4, type) => `${last4}_${type}`;

// Purchase dates are interpreted in Buenos Aires time (UTC-3, no DST)
const dayStart = (day) => Timestamp.fromDate(new Date(`${day}T00:00:00-03:00`));
const instantOf = (day, time) => new Date(`${day}T${time ?? '00:00'}:00-03:00`).getTime();
const dayOfInstant = (ms) => new Date(ms + BUENOS_AIRES_OFFSET_MS).toISOString().slice(0, 10);
// Instant of a stored purchase: its day (stored at 00:00 Buenos Aires) plus purchaseTime, if any.
const purchaseInstant = (p) => instantOf(dayOfInstant(p.purchaseDate.toMillis()), p.purchaseTime);

const previousMonth = (month) => {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};

/**
 * Reads, inside `tx`, everything writePurchaseTx needs for purchases in `months`: the month docs and,
 * when one is missing, config/months and the month its rate and cap are inherited from. Firestore
 * transactions need every read before the first write, so a transaction that writes several purchases
 * reads them all here first and passes the result to each writePurchaseTx call.
 */
async function readMonthsTx(db, tx, months) {
  const unique = [...new Set(months)];
  const snaps = await tx.getAll(...unique.map((m) => db.doc(`months/${m}`)));
  const docs = new Map(unique.map((m, i) => [m, snaps[i].exists ? snaps[i].data() : null]));
  const missing = unique.filter((m) => docs.get(m) === null);
  const inherited = new Map();
  if (missing.length) {
    const monthsSnap = await tx.get(db.doc(MONTHS_DOC));
    const list = monthsSnap.exists ? (monthsSnap.data().list ?? []) : [];
    const sources = [...new Set(missing.map((m) => inheritSource(list, m)).filter(Boolean))];
    const sourceSnaps = sources.length ? await tx.getAll(...sources.map((s) => db.doc(`months/${s}`))) : [];
    const sourceData = new Map(sources.map((s, i) => [s, sourceSnaps[i].exists ? sourceSnaps[i].data() : null]));
    for (const m of missing) {
      const data = sourceData.get(inheritSource(list, m)) ?? null;
      inherited.set(m, { rate: data?.rate ?? null, cap: data?.cap ?? null });
    }
  }
  return { docs, inherited };
}

/**
 * Writes one purchase into its month document inside `tx`. Returns false (writing nothing) when the id
 * already exists there. `ctx` comes from readMonthsTx and must cover the purchase's month; without it
 * the needed reads happen here, which is only valid while `tx` has written nothing yet.
 */
async function writePurchaseTx(db, tx, id, purchase, categoryId, share = null, ctx = null) {
  const month = monthOfDay(purchase.purchaseDate);
  const context = ctx ?? (await readMonthsTx(db, tx, [month]));
  if (!context.docs.has(month)) throw new Error(`writePurchaseTx: month ${month} was not read in this transaction`);

  const purchaseDate = dayStart(purchase.purchaseDate);
  const stored = {
    purchaseDate,
    receivedAt: Timestamp.fromDate(purchase.receivedAt),
    merchant: purchase.merchant,
    amount: purchase.amount,
    currency: purchase.currency,
    cardLast4: purchase.cardLast4,
    cardType: purchase.cardType, // 'credit' | 'debit'
    cardHolder: purchase.cardHolder, // first name, as written by the bank
    status: purchase.status, // 'approved' | 'rejected' | 'reversed'
    ...(purchase.purchaseTime ? { purchaseTime: purchase.purchaseTime } : {}), // 'HH:MM', Buenos Aires
    ...(purchase.installment ? { installment: purchase.installment } : {}), // { plan, number, of }
  };
  const edit = {
    ...(categoryId ? { category: categoryId } : {}),
    ...(share ? { share } : {}),
  };

  const monthRef = db.doc(`months/${month}`);
  const monthData = context.docs.get(month);
  const purchases = monthData ? (monthData.purchases ?? {}) : {};
  if (purchases[id]) return false;

  if (monthData) {
    const editArgs = Object.entries(edit).flatMap(([field, value]) => [new FieldPath('edits', id, field), value]);
    tx.update(monthRef, new FieldPath('purchases', id), stored, ...editArgs);
    purchases[id] = stored;
    if (!monthData.purchases) monthData.purchases = purchases;
  } else {
    const { rate, cap } = context.inherited.get(month);
    const created = {
      purchases: { [id]: stored },
      edits: Object.keys(edit).length ? { [id]: edit } : {},
      incomes: {},
      savings: {},
      fixed: {},
      rate,
      rateInherited: rate !== null,
      cap,
      capInherited: cap !== null,
    };
    tx.set(monthRef, created);
    tx.set(db.doc(MONTHS_DOC), { list: FieldValue.arrayUnion(month) }, { merge: true });
    // A later purchase of this transaction in the same month must update, not recreate, the doc.
    context.docs.set(month, { purchases: { [id]: stored } });
  }

  if (!categoryId && purchase.status === 'approved') {
    const { merchant, amount, currency, cardLast4, cardType, cardHolder, installment } = stored;
    // The installment lets the web categorize a cuota through its plan, not as a plain merchant.
    const item = { month, merchant, amount, currency, purchaseDate, cardLast4, cardType, cardHolder, ...(installment ? { installment } : {}) };
    tx.set(
      db.doc(UNCATEGORIZED_DOC),
      { items: { [id]: item } },
      { merge: true },
    );
  }

  const cardSeen = Object.entries(purchases).some(
    ([pid, p]) => pid !== id && p.cardLast4 === purchase.cardLast4 && p.cardType === purchase.cardType,
  );
  if (!cardSeen) {
    const seen = { last4: purchase.cardLast4, type: purchase.cardType, holder: purchase.cardHolder, lastSeen: purchase.purchaseDate };
    tx.set(db.doc(CARDS_DOC), { seenCards: { [cardKey(purchase.cardLast4, purchase.cardType)]: seen } }, { merge: true });
  }
  return true;
}

/** The plan stored in config/installments for a Payway installment movement; installment 1 counts as created. */
export function planFromMovement(movement) {
  return {
    merchant: movement.merchant,
    total: movement.amount,
    currency: movement.currency,
    count: movement.installments,
    cardLast4: movement.cardLast4,
    cardType: movement.cardType,
    cardHolder: movement.cardHolder,
    firstDate: movement.purchaseDate,
    purchaseTime: movement.purchaseTime,
    created: 1,
    status: 'active',
  };
}

/** Installment k of `plan` as a purchase (see writePurchaseTx). */
export function installmentPurchase(planId, plan, k, receivedAt) {
  return {
    purchaseDate: installmentDate(plan.firstDate, k),
    purchaseTime: k === 1 ? plan.purchaseTime : '00:00',
    receivedAt,
    merchant: plan.merchant,
    amount: installmentAmounts(plan.total, plan.count)[k - 1],
    currency: plan.currency,
    cardLast4: plan.cardLast4,
    cardType: plan.cardType,
    cardHolder: plan.cardHolder,
    status: 'approved',
    installment: { plan: planId, number: k, of: plan.count },
  };
}

export function createStore(db) {
  return {
    // Category the household chose for this merchant key (see merchantKey), or null.
    async getMerchantCategory(key) {
      if (!key) return null;
      const snap = await db.doc(MERCHANTS_DOC).get();
      return snap.exists ? (snap.data().items?.[key]?.categoryId ?? null) : null;
    },

    // Returns true if the purchase was saved, false if it already existed (never overwrites).
    async savePurchase(id, purchase, categoryId, share = null) {
      return db.runTransaction((tx) => writePurchaseTx(db, tx, id, purchase, categoryId, share));
    },

    // For callers that write purchases inside their own transaction (e.g. the conversion script).
    readMonthsTx: (tx, months) => readMonthsTx(db, tx, months),
    writePurchaseTx: (tx, id, purchase, categoryId, share = null, ctx = null) =>
      writePurchaseTx(db, tx, id, purchase, categoryId, share, ctx),

    // Creates an installment plan from a Payway movement and writes its installment 1.
    // Returns false (writing nothing) when the plan already exists.
    async savePlan(planId, movement, receivedAt, categoryId) {
      const plan = planFromMovement(movement);
      return db.runTransaction(async (tx) => {
        const ref = db.doc(INSTALLMENTS_DOC);
        const snap = await tx.get(ref);
        if (snap.exists && snap.data().plans?.[planId]) return false;
        const ctx = await readMonthsTx(db, tx, [monthOfDay(plan.firstDate)]);

        if (snap.exists) tx.update(ref, new FieldPath('plans', planId), plan);
        else tx.set(ref, { plans: { [planId]: plan }, edits: {} });
        const first = { ...installmentPurchase(planId, plan, 1, receivedAt), status: movement.status };
        await writePurchaseTx(db, tx, `${planId}_1`, first, categoryId, null, ctx);
        return true;
      });
    },

    // Writes, for every active plan, the installments whose date is not after `today` ('YYYY-MM-DD',
    // Buenos Aires). One transaction per plan: a plan that fails is logged (ERROR) and skipped, so the others
    // still get theirs; the next daily run retries it. Returns how many installments were written.
    async createDueInstallments(today, logger = consoleLogger) {
      const snap = await db.doc(INSTALLMENTS_DOC).get();
      if (!snap.exists) return 0;
      const pending = Object.entries(snap.data().plans ?? {})
        .filter(([, plan]) => dueInstallments(plan, today).length)
        .map(([planId]) => planId);

      // One plan's installments in one transaction; returns how many were written.
      const createPlanInstallments = (planId) =>
        db.runTransaction(async (tx) => {
          const ref = db.doc(INSTALLMENTS_DOC);
          const data = (await tx.get(ref)).data();
          const plan = data.plans[planId];
          const due = dueInstallments(plan, today);
          if (!due.length) return 0;

          const edit = data.edits?.[planId] ?? {};
          let categoryId = edit.category ?? null;
          if (!categoryId) {
            const key = merchantKey(plan.merchant);
            const merchants = await tx.get(db.doc(MERCHANTS_DOC));
            categoryId = (key && merchants.exists ? merchants.data().items?.[key]?.categoryId : null) ?? null;
          }
          const ctx = await readMonthsTx(db, tx, due.map((k) => monthOfDay(installmentDate(plan.firstDate, k))));

          const receivedAt = new Date(); // when the installment was recorded
          let count = 0;
          for (const k of due) {
            const purchase = installmentPurchase(planId, plan, k, receivedAt);
            if (await writePurchaseTx(db, tx, `${planId}_${k}`, purchase, categoryId, edit.share ?? null, ctx)) count++;
          }
          tx.update(ref, new FieldPath('plans', planId, 'created'), due[due.length - 1]);
          return count;
        });

      let written = 0;
      for (const planId of pending) {
        try {
          written += await createPlanInstallments(planId);
        } catch (e) {
          logger.error({ severity: 'ERROR', message: `Could not create the installments of plan ${planId}: ${e.message}`, planId });
        }
      }
      return written;
    },

    // Marks as reversed the purchase (or whole installment plan) a Payway reversal undoes.
    // Returns 'already' when this reversal was applied before, 'not-found' (writing nothing) when no
    // purchase matches.
    async applyReversal(reversalId, movement) {
      const at = instantOf(movement.purchaseDate, movement.purchaseTime);
      const from = at - REVERSAL_WINDOW_MS;
      const reversalMonth = monthOfDay(movement.purchaseDate);
      // The reversal's month and the previous one; plus the window's first month when the 30 days reach
      // further back (early March).
      const months = [...new Set([reversalMonth, previousMonth(reversalMonth), monthOfDay(dayOfInstant(from))])];
      const inWindow = (p) => {
        const t = purchaseInstant(p);
        return t <= at && t >= from;
      };
      const sameMovement = (p) =>
        p.cardLast4 === movement.cardLast4 && p.merchant === movement.merchant && p.currency === movement.currency;

      return db.runTransaction(async (tx) => {
        const plansRef = db.doc(INSTALLMENTS_DOC);
        const uncRef = db.doc(UNCATEGORIZED_DOC);
        const [plansSnap, uncSnap, ...monthSnaps] = await tx.getAll(plansRef, uncRef, ...months.map((m) => db.doc(`months/${m}`)));
        const docs = new Map(months.map((m, i) => [m, monthSnaps[i].exists ? (monthSnaps[i].data().purchases ?? {}) : {}]));
        const all = [...docs.values()].flatMap((purchases) => Object.entries(purchases));
        if (all.some(([, p]) => p.reversedBy === reversalId)) return 'already';

        const plans = plansSnap.exists ? (plansSnap.data().plans ?? {}) : {};
        const usable = (p) => p.status === 'approved' && !p.reversedBy && sameMovement(p) && inWindow(p);
        const candidates = all.filter(([, p]) => {
          if (!usable(p)) return false;
          if (!p.installment) return p.amount === movement.amount;
          // An installment only matches as installment 1 of an active plan whose total is the amount.
          const plan = plans[p.installment.plan];
          return p.installment.number === 1 && plan?.status === 'active' && plan.total === movement.amount && sameMovement(plan);
        });
        if (!candidates.length) return 'not-found';
        const [id, target] = candidates.reduce((best, c) => {
          const diff = purchaseInstant(c[1]) - purchaseInstant(best[1]);
          return diff > 0 || (diff === 0 && c[0] > best[0]) ? c : best;
        });

        // purchase id -> month of the purchases to reverse
        const toReverse = new Map();
        let planId = null;
        if (target.installment) {
          planId = target.installment.plan;
          const plan = plans[planId];
          for (let k = 1; k <= plan.created; k++) toReverse.set(`${planId}_${k}`, monthOfDay(installmentDate(plan.firstDate, k)));
          const extra = [...new Set(toReverse.values())].filter((m) => !docs.has(m));
          const extraSnaps = extra.length ? await tx.getAll(...extra.map((m) => db.doc(`months/${m}`))) : [];
          extra.forEach((m, i) => docs.set(m, extraSnaps[i].exists ? (extraSnaps[i].data().purchases ?? {}) : {}));
        } else {
          toReverse.set(id, months.find((m) => docs.get(m)[id]));
        }

        const byMonth = new Map();
        for (const [pid, month] of toReverse) {
          const p = docs.get(month)?.[pid];
          if (!p || p.status === 'reversed') continue;
          byMonth.set(month, [...(byMonth.get(month) ?? []), pid]);
        }
        const uncItems = uncSnap.exists ? (uncSnap.data().items ?? {}) : {};
        const uncDeletes = [];
        for (const [month, ids] of byMonth) {
          const args = ids.flatMap((pid) => [
            new FieldPath('purchases', pid, 'status'), 'reversed',
            new FieldPath('purchases', pid, 'reversedBy'), reversalId,
          ]);
          tx.update(db.doc(`months/${month}`), ...args);
          for (const pid of ids) if (uncItems[pid]) uncDeletes.push(new FieldPath('items', pid), FieldValue.delete());
        }
        if (uncDeletes.length) tx.update(uncRef, ...uncDeletes);
        if (planId) tx.update(plansRef, new FieldPath('plans', planId, 'status'), 'cancelled');
        return 'reversed';
      });
    },

    async getHistoryId() {
      const snap = await db.doc(STATE_DOC).get();
      return snap.exists ? snap.data().historyId : null;
    },

    // Only moves forward: an older historyId is ignored.
    async setHistoryId(historyId) {
      await db.runTransaction(async (tx) => {
        const ref = db.doc(STATE_DOC);
        const snap = await tx.get(ref);
        const current = snap.exists ? BigInt(snap.data().historyId) : -1n;
        if (BigInt(historyId) > current) tx.set(ref, { historyId: String(historyId) });
      });
    },
  };
}

// Converts installment purchases that BBVA loaded at their full amount into installment plans
// (design section 5). The pure matching lives here so it can be tested; applyConversion runs the
// Firestore transaction of one conversion. scripts/convert-installments.js is the CLI.
import { FieldPath, FieldValue } from '@google-cloud/firestore';
import { movementId } from '../../src/installments.js';
import { installmentPurchase, planFromMovement } from '../../src/store.js';
import { monthOfDay } from '../../src/months.js';

const INSTALLMENTS_DOC = 'config/installments';
const UNCATEGORIZED_DOC = 'meta/uncategorized';
const BUENOS_AIRES_OFFSET_MS = -3 * 60 * 60 * 1000;

const toCents = (amount) => Math.round(amount * 100);
const millisOf = (t) => (typeof t?.toMillis === 'function' ? t.toMillis() : new Date(t).getTime());
/** 'YYYY-MM-DD' in Buenos Aires of a stored purchaseDate (Timestamp at 00:00 Buenos Aires). */
export const dayOfStored = (t) => new Date(millisOf(t) + BUENOS_AIRES_OFFSET_MS).toISOString().slice(0, 10);

const isConvertible = (m, ingestFrom) =>
  m.kind === 'purchase' && m.status === 'approved' && m.installments > 1 && m.purchaseDate < ingestFrom;

/**
 * Pairs each Payway installment notice dated before `ingestFrom` with the BBVA purchase it duplicates:
 * same card, same Buenos Aires day, same amount in cents (the merchant text differs between banks and
 * is ignored). Only an exact single match is converted; no match ('none'), several ('many') or one
 * purchase claimed by several notices ('shared') go to review. Notices are deduped by movementId and
 * plans already in `plans` are skipped.
 */
export function findConversions(movements, purchasesByMonth, ingestFrom, plans = {}) {
  const unique = new Map();
  for (const m of movements) {
    if (!isConvertible(m, ingestFrom)) continue;
    const planId = movementId(m);
    if (!plans[planId] && !unique.has(planId)) unique.set(planId, m);
  }

  const candidates = [];
  for (const [month, purchases] of Object.entries(purchasesByMonth).sort(([a], [b]) => (a < b ? -1 : 1))) {
    for (const [purchaseId, p] of Object.entries(purchases ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (p.status !== 'approved' || p.installment) continue;
      candidates.push({ month, purchaseId, p, day: dayOfStored(p.purchaseDate), cents: toCents(p.amount) });
    }
  }

  const matched = [...unique].map(([planId, movement]) => {
    const found = candidates.filter(
      (c) => c.p.cardLast4 === movement.cardLast4 && c.day === movement.purchaseDate && c.cents === toCents(movement.amount),
    );
    return { planId, movement, found };
  });
  const claims = new Map();
  for (const { found } of matched) {
    if (found.length === 1) {
      const key = `${found[0].month}/${found[0].purchaseId}`;
      claims.set(key, (claims.get(key) ?? 0) + 1);
    }
  }

  const convert = [];
  const review = [];
  for (const { planId, movement, found } of matched) {
    const keys = found.map((c) => `${c.month}/${c.purchaseId}`);
    if (found.length === 0) review.push({ movement, reason: 'none', candidates: [] });
    else if (found.length > 1) review.push({ movement, reason: 'many', candidates: keys });
    else if (claims.get(keys[0]) > 1) review.push({ movement, reason: 'shared', candidates: keys });
    else convert.push({ planId, movement, purchaseId: found[0].purchaseId, month: found[0].month });
  }
  return { convert, review };
}

/** Parses a --manual value '<YYYY-MM>/<purchaseId>:<N>' (N >= 2), or returns null. */
export function parseManual(value) {
  const match = /^(\d{4}-\d{2})\/([^/:]+):(\d+)$/.exec(value ?? '');
  if (!match || Number(match[3]) < 2) return null;
  return { month: match[1], purchaseId: match[2], count: Number(match[3]) };
}

/** The movement a manual conversion stands for, built from the stored BBVA purchase. */
export function manualMovement(p, count) {
  return {
    kind: 'purchase',
    purchaseDate: dayOfStored(p.purchaseDate),
    purchaseTime: '00:00',
    merchant: p.merchant,
    amount: p.amount,
    currency: p.currency,
    installments: count,
    cardLast4: p.cardLast4,
    cardType: p.cardType,
    cardHolder: p.cardHolder,
    status: 'approved',
  };
}

/**
 * One conversion in one transaction: creates the plan (created: 1) carrying the BBVA purchase's
 * category/share in edits[planId], deletes the BBVA purchase, its edits and its uncategorized entry,
 * and writes installment 1 as `<planId>_1`. Returns 'converted', 'plan-exists', 'purchase-gone' or
 * 'purchase-changed' (no longer approved, or card, amount or day differ); the last three write nothing.
 * Throws, writing nothing, when `<planId>_1` already exists.
 */
export async function applyConversion(db, store, { planId, movement, purchaseId, month }) {
  return db.runTransaction(async (tx) => {
    // Every read first: Firestore transactions forbid reads after the first write.
    const plansRef = db.doc(INSTALLMENTS_DOC);
    const uncRef = db.doc(UNCATEGORIZED_DOC);
    const [plansSnap, uncSnap] = await tx.getAll(plansRef, uncRef);
    const firstMonth = monthOfDay(movement.purchaseDate);
    const ctx = await store.readMonthsTx(tx, [month, firstMonth]);

    if (plansSnap.exists && plansSnap.data().plans?.[planId]) return 'plan-exists';
    const monthData = ctx.docs.get(month);
    const bbva = monthData?.purchases?.[purchaseId];
    if (!bbva || bbva.installment) return 'purchase-gone';
    // The purchase must still be the one that was matched (or, for --manual, read).
    const unchanged =
      bbva.status === 'approved' &&
      bbva.cardLast4 === movement.cardLast4 &&
      toCents(bbva.amount) === toCents(movement.amount) &&
      dayOfStored(bbva.purchaseDate) === movement.purchaseDate;
    if (!unchanged) return 'purchase-changed';

    const oldEdit = monthData.edits?.[purchaseId] ?? {};
    const edit = {
      ...(oldEdit.category ? { category: oldEdit.category } : {}),
      ...(oldEdit.share ? { share: oldEdit.share } : {}),
    };
    const plan = planFromMovement(movement);

    if (plansSnap.exists) {
      const editArgs = Object.keys(edit).length ? [new FieldPath('edits', planId), edit] : [];
      tx.update(plansRef, new FieldPath('plans', planId), plan, ...editArgs);
    } else {
      tx.set(plansRef, { plans: { [planId]: plan }, edits: Object.keys(edit).length ? { [planId]: edit } : {} });
    }

    tx.update(
      db.doc(`months/${month}`),
      new FieldPath('purchases', purchaseId), FieldValue.delete(),
      new FieldPath('edits', purchaseId), FieldValue.delete(),
    );
    // Keep the transaction's view of the month in step, so writePurchaseTx sees the purchase as gone.
    delete monthData.purchases[purchaseId];
    if (uncSnap.exists && uncSnap.data().items?.[purchaseId]) {
      tx.update(uncRef, new FieldPath('items', purchaseId), FieldValue.delete());
    }

    const receivedAt = bbva.receivedAt?.toDate ? bbva.receivedAt.toDate() : new Date();
    const first = installmentPurchase(planId, plan, 1, receivedAt);
    const written = await store.writePurchaseTx(tx, `${planId}_1`, first, edit.category ?? null, edit.share ?? null, ctx);
    // Throwing aborts the whole transaction, so the BBVA purchase is not deleted without its replacement.
    if (!written) throw new Error(`${planId}_1 already exists; conversion aborted`);
    return 'converted';
  });
}

const money = (amount, currency) => `${currency} ${amount.toFixed(2)}`;
const pad = (rows) => {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)));
  return rows.map((r) => r.map((c, i) => String(c).padEnd(widths[i])).join('  ').trimEnd()).join('\n');
};

/** The readable report printed by the CLI. `outcomes` maps planId to applyConversion's result. */
export function formatReport({ convert, review, apply = false, outcomes = new Map(), dueWritten = null }) {
  const lines = [];
  lines.push(`Conversions (${convert.length}):`);
  if (convert.length) {
    const rows = [['DATE', 'CARD', 'MERCHANT', 'TOTAL', 'N', 'BBVA PURCHASE', 'PLAN', ...(apply ? ['RESULT'] : [])]];
    for (const c of convert) {
      const m = c.movement;
      rows.push([
        m.purchaseDate, m.cardLast4, m.merchant, money(m.amount, m.currency), m.installments,
        `${c.month}/${c.purchaseId}`, c.planId, ...(apply ? [outcomes.get(c.planId) ?? '-'] : []),
      ]);
    }
    lines.push(pad(rows));
  }
  lines.push('', `To review by hand (${review.length}):`);
  if (review.length) {
    const rows = [['DATE', 'CARD', 'MERCHANT', 'TOTAL', 'N', 'REASON', 'CANDIDATES']];
    for (const r of review) {
      const m = r.movement;
      rows.push([m.purchaseDate, m.cardLast4, m.merchant, money(m.amount, m.currency), m.installments, r.reason, r.candidates.join(' ') || '-']);
    }
    lines.push(pad(rows));
  }
  lines.push('');
  if (apply) {
    const count = (o) => [...outcomes.values()].filter((v) => v === o).length;
    lines.push(
      `APPLIED: ${count('converted')} converted, ${count('plan-exists')} plan already existed, ` +
        `${count('purchase-gone')} purchase gone, ${count('purchase-changed')} purchase changed, ` +
        `${outcomes.size - count('converted') - count('plan-exists') - count('purchase-gone') - count('purchase-changed')} failed, ${review.length} to review` +
        (dueWritten === null ? '' : `, ${dueWritten} due installment(s) created`),
    );
  } else {
    lines.push(`DRY RUN: ${convert.length} to convert, ${review.length} to review (nothing written; use --apply)`);
  }
  return lines.join('\n') + '\n';
}

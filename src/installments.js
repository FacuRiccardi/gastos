// Pure helpers for Payway movement ids and installment plans.
import { createHash } from 'node:crypto';

const BUENOS_AIRES_OFFSET_MS = -3 * 60 * 60 * 1000;

const toCents = (amount) => Math.round(amount * 100);

/**
 * Content id of a Payway movement: the same movement always yields the same id, whatever the notice
 * it arrived in. The amount goes in as integer cents so 1234.5 and 1234.50 cannot differ, and the
 * currency is part of the identity (a $ and a U$S movement with the same number are different). The status is
 * too: a denied attempt and its approved retry in the same minute are different movements.
 */
export function movementId(m) {
  const input = [m.kind, m.cardLast4, toCents(m.amount), m.currency, m.merchant, m.purchaseDate, m.purchaseTime, m.status].join('|');
  return 'pw_' + createHash('sha256').update(input).digest('hex').slice(0, 20);
}

/** Splits `total` in `count` installments in integer cents; the last one absorbs the remainder. */
export function installmentAmounts(total, count) {
  const totalCents = toCents(total);
  const each = Math.floor(totalCents / count);
  const amounts = Array(count).fill(each / 100);
  amounts[count - 1] = (totalCents - (count - 1) * each) / 100;
  return amounts;
}

/** Date of installment `k` (1-based): the purchase day of month, k-1 months later, clamped to the month's last day. */
export function installmentDate(firstDate, k) {
  const [year, month, day] = firstDate.split('-').map(Number);
  const monthIndex = month - 1 + (k - 1);
  const y = year + Math.floor(monthIndex / 12);
  const m = (monthIndex % 12) + 1;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const d = Math.min(day, lastDay);
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** The installment numbers still to create: after `created`, up to `count`, with a date not after `today`. */
export function dueInstallments(plan, today) {
  if (plan.status !== 'active') return [];
  const due = [];
  for (let k = plan.created + 1; k <= plan.count; k++) {
    if (installmentDate(plan.firstDate, k) <= today) due.push(k);
  }
  return due;
}

/** 'YYYY-MM-DD' of `now` in Buenos Aires (UTC-3 all year, no daylight saving). */
export function todayInBuenosAires(now = new Date()) {
  return new Date(now.getTime() + BUENOS_AIRES_OFFSET_MS).toISOString().slice(0, 10);
}

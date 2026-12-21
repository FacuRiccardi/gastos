import { describe, it, expect } from 'vitest';
import {
  movementId,
  installmentAmounts,
  installmentDate,
  dueInstallments,
  todayInBuenosAires,
} from '../src/installments.js';

const base = {
  kind: 'purchase',
  purchaseDate: '2026-12-08',
  purchaseTime: '14:32',
  merchant: 'MERCADOLIBRE',
  amount: 1234.5,
  currency: 'ARS',
  installments: 1,
  cardLast4: '1234',
  cardType: 'credit',
  cardHolder: 'JUAN',
  status: 'approved',
};

describe('installmentAmounts', () => {
  it('splits 315500 in 12 with the remainder on the last one', () => {
    const amounts = installmentAmounts(315500, 12);
    expect(amounts).toHaveLength(12);
    expect(amounts.slice(0, 11)).toEqual(Array(11).fill(26291.66));
    expect(amounts[11]).toBe(26291.74);
    const cents = amounts.reduce((sum, a) => sum + Math.round(a * 100), 0);
    expect(cents).toBe(31550000);
  });

  it('splits 73610.92 in 3', () => {
    expect(installmentAmounts(73610.92, 3)).toEqual([24536.97, 24536.97, 24536.98]);
  });

  it('returns the whole amount for a single installment', () => {
    expect(installmentAmounts(100.1, 1)).toEqual([100.1]);
  });
});

describe('installmentDate', () => {
  it('keeps the day of month, month after month', () => {
    expect(installmentDate('2026-12-08', 1)).toBe('2026-12-08');
    expect(installmentDate('2026-12-08', 2)).toBe('2027-01-08');
    expect(installmentDate('2026-12-08', 12)).toBe('2027-11-08');
  });

  it('clamps to the last day of shorter months', () => {
    expect(installmentDate('2027-01-31', 2)).toBe('2027-02-28');
    expect(installmentDate('2027-12-31', 3)).toBe('2028-02-29');
    expect(installmentDate('2028-02-29', 13)).toBe('2029-02-28');
  });

  it('goes back to the original day when the month is long enough again', () => {
    expect(installmentDate('2027-01-31', 3)).toBe('2027-03-31');
    expect(installmentDate('2027-03-31', 2)).toBe('2027-04-30');
  });
});

describe('dueInstallments', () => {
  const plan = { firstDate: '2026-12-08', count: 12, created: 1, status: 'active' };

  it('lists the installments not created yet whose date has come', () => {
    expect(dueInstallments(plan, '2027-03-07')).toEqual([2, 3]);
    expect(dueInstallments(plan, '2027-03-08')).toEqual([2, 3, 4]);
  });

  it('is empty when everything due is already created', () => {
    expect(dueInstallments({ ...plan, created: 4 }, '2027-03-08')).toEqual([]);
  });

  it('is empty for a plan that is not active', () => {
    expect(dueInstallments({ ...plan, status: 'cancelled' }, '2027-03-08')).toEqual([]);
  });

  it('counts a clamped installment as due on the last day of its month', () => {
    const clamped = { firstDate: '2027-01-31', count: 3, created: 1, status: 'active' };
    expect(dueInstallments(clamped, '2027-02-28')).toEqual([2]);
  });

  it('never goes past the last installment', () => {
    expect(dueInstallments({ ...plan, created: 11 }, '2030-01-01')).toEqual([12]);
  });
});

describe('movementId', () => {
  it('has the pw_ prefix and 20 hex characters', () => {
    expect(movementId(base)).toMatch(/^pw_[0-9a-f]{20}$/);
  });

  it('ignores fields outside the identity (card holder)', () => {
    expect(movementId({ ...base, cardHolder: 'MARIA' })).toBe(movementId(base));
  });

  it('absorbs floating point noise in the amount', () => {
    expect(movementId({ ...base, amount: 0.1 + 0.2 })).toBe(movementId({ ...base, amount: 0.3 }));
  });

  it('changes with the purchase time', () => {
    expect(movementId({ ...base, purchaseTime: '14:33' })).not.toBe(movementId(base));
  });

  it('differs between a reversal and a purchase with the same fields', () => {
    expect(movementId({ ...base, kind: 'reversal' })).not.toBe(movementId(base));
  });

  it('differs between a rejected attempt and its approved retry with the same fields', () => {
    expect(movementId({ ...base, status: 'rejected' })).not.toBe(movementId({ ...base, status: 'approved' }));
  });

  it('differs between ARS and USD with the same fields', () => {
    expect(movementId({ ...base, currency: 'USD' })).not.toBe(movementId(base));
  });
});

describe('todayInBuenosAires', () => {
  it('uses the Buenos Aires calendar day (UTC-3)', () => {
    expect(todayInBuenosAires(new Date('2027-01-01T02:59:00Z'))).toBe('2026-12-31');
    expect(todayInBuenosAires(new Date('2027-01-01T03:00:00Z'))).toBe('2027-01-01');
  });
});

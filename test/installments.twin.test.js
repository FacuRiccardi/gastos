import { describe, it, expect } from 'vitest';
import * as backend from '../src/installments.js';
import * as web from '../web/src/installments/math.ts';

const DATES = [
  ['2026-10-05', 1, '2026-10-05'],
  ['2026-10-05', 3, '2026-12-05'],
  ['2026-10-05', 4, '2027-01-05'],
  ['2026-01-31', 2, '2026-02-28'],
  ['2028-01-31', 2, '2028-02-29'],
  ['2026-08-31', 2, '2026-09-30'],
  ['2026-12-31', 13, '2027-12-31'],
  ['2026-03-30', 12, '2027-02-28'],
];

const AMOUNTS = [
  [12000, 3, [4000, 4000, 4000]],
  [100, 3, [33.33, 33.33, 33.34]],
  [1234.5, 6, [205.75, 205.75, 205.75, 205.75, 205.75, 205.75]],
  [999.99, 12, [83.33, 83.33, 83.33, 83.33, 83.33, 83.33, 83.33, 83.33, 83.33, 83.33, 83.33, 83.36]],
  [0.1, 3, [0.03, 0.03, 0.04]],
];

const IMPLEMENTATIONS = [
  ['backend (src/installments.js)', backend],
  ['web (web/src/installments/math.ts)', web],
];

describe.each(IMPLEMENTATIONS)('installments: %s', (_name, impl) => {
  it.each(DATES)('installmentDate(%s, %i) -> %s', (firstDate, k, date) => {
    expect(impl.installmentDate(firstDate, k)).toBe(date);
  });

  it.each(AMOUNTS)('installmentAmounts(%d, %i) -> %j', (total, count, amounts) => {
    expect(impl.installmentAmounts(total, count)).toEqual(amounts);
  });
});

describe('installments: web and backend twins', () => {
  it.each(DATES)('give the same date for %s, installment %i', (firstDate, k) => {
    expect(web.installmentDate(firstDate, k)).toBe(backend.installmentDate(firstDate, k));
  });

  it.each(AMOUNTS)('give the same amounts for %d in %i', (total, count) => {
    expect(web.installmentAmounts(total, count)).toEqual(backend.installmentAmounts(total, count));
  });
});

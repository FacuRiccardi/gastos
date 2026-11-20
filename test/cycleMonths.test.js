import { describe, it, expect } from 'vitest';
import { assignCycleMonths } from '../scripts/lib/cycleMonths.js';

const FACU_DATES = [
  '2025-10-02', '2025-10-30', '2025-11-27', '2025-12-31', '2026-01-29', '2026-02-26', '2026-03-26', '2026-04-30',
  '2026-05-28', '2026-07-02', '2026-07-30', '2026-08-27', '2026-10-01', '2026-10-29', '2026-11-26',
];
const MAI_DATES = [
  '2025-09-25', '2025-10-23', '2025-11-20', '2025-12-24', '2026-01-22', '2026-02-19', '2026-03-19', '2026-04-23',
  '2026-05-21', '2026-06-25', '2026-07-23', '2026-08-20', '2026-09-24', '2026-10-22', '2026-11-19',
];

const cycles = (accountId, dates, month) => dates.map((closingDate) => ({ accountId, closingDate, ...(month ? { month: month(closingDate) } : {}) }));
const keyOf = (accountId, closingDate) => `${accountId}_${closingDate}`;
const monthsOf = (out, accountId, dates) => dates.map((d) => out.months[keyOf(accountId, d)]);

describe('assignCycleMonths', () => {
  it('assigns the previous month to the early one of two closings in the same month', () => {
    const out = assignCycleMonths(cycles('facu', FACU_DATES));
    expect(monthsOf(out, 'facu', FACU_DATES)).toEqual([
      '2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04',
      '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11',
    ]);
    expect(out.conflicts).toEqual([]);
  });

  it('leaves an account without double months on its closing months', () => {
    const out = assignCycleMonths([...cycles('mai', MAI_DATES), ...cycles('facu', FACU_DATES)]);
    expect(monthsOf(out, 'mai', MAI_DATES)).toEqual(MAI_DATES.map((d) => d.slice(0, 7)));
    expect(out.conflicts).toEqual([]);
  });

  it('does not depend on the order of the input', () => {
    const shuffled = [...cycles('facu', FACU_DATES)].reverse();
    expect(assignCycleMonths(shuffled)).toEqual(assignCycleMonths(cycles('facu', FACU_DATES)));
  });

  it('reports a conflict when the previous month is taken too', () => {
    const out = assignCycleMonths(cycles('facu', ['2026-09-25', '2026-10-01', '2026-10-29']));
    expect(out.conflicts).toHaveLength(1);
    expect(out.conflicts[0]).toContain('facu');
    expect(out.conflicts[0]).toContain('2026-10-01');
    expect(Object.keys(out.months)).toHaveLength(3);
  });

  it('keeps stored months and only assigns the missing ones', () => {
    const stored = cycles('facu', FACU_DATES.slice(0, 12), (d) => ({ '2025-10-02': '2025-09' }[d] ?? d.slice(0, 7)));
    const stored2 = stored.map((c) => (c.closingDate === '2026-07-02' ? { ...c, month: '2026-06' } : c));
    const added = cycles('facu', FACU_DATES.slice(12));
    const out = assignCycleMonths([...stored2, ...added]);
    expect(out.conflicts).toEqual([]);
    expect(out.months).toEqual({
      [keyOf('facu', '2026-10-01')]: '2026-09',
      [keyOf('facu', '2026-10-29')]: '2026-10',
      [keyOf('facu', '2026-11-26')]: '2026-11',
    });
  });

  it('assigns nothing when every closing already has its month', () => {
    const out = assignCycleMonths(cycles('facu', FACU_DATES, (d) => d.slice(0, 7)));
    expect(out.months).toEqual({});
  });

  it('reports a conflict when a missing month would break the order of the stored ones', () => {
    const out = assignCycleMonths([
      { accountId: 'facu', closingDate: '2026-08-27', month: '2026-08' },
      { accountId: 'facu', closingDate: '2026-10-01', month: '2026-09' },
      { accountId: 'facu', closingDate: '2026-09-10' },
    ]);
    expect(out.conflicts).toHaveLength(1);
    expect(out.conflicts[0]).toContain('facu');
    expect(out.conflicts[0]).toContain('2026-09-10');
  });
});

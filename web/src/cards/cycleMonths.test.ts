import { describe, expect, it } from 'vitest'
import type { Cycle, NewCycle } from './types'
import { cycleMonthErrors, monthChoices, proposeCycleMonths } from './cycleMonths'

const stored = (closingDate: string, month: string): Cycle => ({
  accountId: 'a1',
  closingDate,
  dueDate: null,
  month,
})
const pending = (closingDate: string, month: string): NewCycle => ({ closingDate, dueDate: null, month })
const parsed = (closingDate: string) => ({ closingDate, dueDate: null })

describe('proposeCycleMonths', () => {
  it('proposes the month after the previous closing', () => {
    const result = proposeCycleMonths([stored('2026-08-27', '2026-08')], [parsed('2026-10-01'), parsed('2026-10-29')])
    expect(result.map((c) => c.month)).toEqual(['2026-09', '2026-10'])
  })

  it('proposes the closing month for the first closing of an account', () => {
    expect(proposeCycleMonths([], [parsed('2026-03-05')])[0].month).toBe('2026-03')
  })

  it('proposes in date order whatever the line order', () => {
    const result = proposeCycleMonths([stored('2026-08-27', '2026-08')], [parsed('2026-10-29'), parsed('2026-10-01')])
    expect(result).toEqual([
      { closingDate: '2026-10-01', dueDate: null, month: '2026-09' },
      { closingDate: '2026-10-29', dueDate: null, month: '2026-10' },
    ])
  })

  it('crosses the year', () => {
    const result = proposeCycleMonths([stored('2026-12-20', '2026-12')], [parsed('2027-01-20')])
    expect(result[0].month).toBe('2027-01')
    expect(monthChoices('2027-01')).toEqual(['2026-12', '2027-01', '2027-02'])
  })

  it('a closing older than every stored one gets its own month and is flagged when it clashes', () => {
    const existing = [stored('2026-10-22', '2026-10')]
    const [older] = proposeCycleMonths(existing, [parsed('2026-09-30')])
    expect(older.month).toBe('2026-09')
    expect(cycleMonthErrors(existing, [older])).toEqual({})
    expect(cycleMonthErrors(existing, [{ ...older, month: '2026-10' }])).toEqual({
      '2026-09-30': 'duplicateMonth',
    })
  })
})

describe('cycleMonthErrors', () => {
  const existing = [stored('2026-08-27', '2026-08'), stored('2026-10-29', '2026-10')]

  it('flags a month equal to a stored one, and the order', () => {
    expect(cycleMonthErrors(existing, [pending('2026-10-01', '2026-10')])).toEqual({
      '2026-10-01': 'duplicateMonth',
    })
    expect(cycleMonthErrors(existing, [pending('2026-10-01', '2026-11')])).toEqual({
      '2026-10-01': 'monthOrder',
    })
    expect(cycleMonthErrors(existing, [pending('2026-10-01', '2026-09')])).toEqual({})
  })

  it('flags two pending closings with the same month', () => {
    expect(
      cycleMonthErrors([], [pending('2026-10-01', '2026-09'), pending('2026-10-29', '2026-09')]),
    ).toEqual({ '2026-10-01': 'duplicateMonth', '2026-10-29': 'duplicateMonth' })
  })

  it('allows skipped months', () => {
    expect(cycleMonthErrors([stored('2026-06-20', '2026-06')], [pending('2026-08-20', '2026-08')])).toEqual({})
  })
})

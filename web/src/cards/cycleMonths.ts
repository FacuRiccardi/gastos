import { addMonths } from '@/fixed/fixedApi'
import type { Cycle, NewCycle, ParsedCycle } from './types'

export type CycleMonthError = 'duplicateMonth' | 'monthOrder'

const byClosingDate = (a: { closingDate: string }, b: { closingDate: string }) =>
  a.closingDate < b.closingDate ? -1 : a.closingDate > b.closingDate ? 1 : 0

// The statement month of each new closing: the month after the previous closing by date (stored or
// already proposed in this batch), or the closing's own month when there is none before it.
export function proposeCycleMonths(stored: Cycle[], parsed: ParsedCycle[]): NewCycle[] {
  const known: { closingDate: string; month: string }[] = stored.map((c) => ({
    closingDate: c.closingDate,
    month: c.month,
  }))
  return [...parsed].sort(byClosingDate).map((cycle) => {
    const previous = known
      .filter((k) => k.closingDate < cycle.closingDate)
      .sort(byClosingDate)
      .at(-1)
    const month = previous ? addMonths(previous.month, 1) : cycle.closingDate.slice(0, 7)
    known.push({ closingDate: cycle.closingDate, month })
    return { ...cycle, month }
  })
}

export function cycleMonthErrors(stored: Cycle[], pending: NewCycle[]): Record<string, CycleMonthError> {
  const all = [
    ...stored.map((c) => ({ closingDate: c.closingDate, month: c.month, isPending: false })),
    ...pending.map((c) => ({ closingDate: c.closingDate, month: c.month, isPending: true })),
  ].sort(byClosingDate)
  const errors: Record<string, CycleMonthError> = {}
  all.forEach((cycle, index) => {
    if (!cycle.isPending) return
    if (all.some((other, i) => i !== index && other.month === cycle.month)) {
      errors[cycle.closingDate] = 'duplicateMonth'
      return
    }
    const before = all[index - 1]
    const after = all[index + 1]
    if ((before && before.month >= cycle.month) || (after && after.month <= cycle.month)) {
      errors[cycle.closingDate] = 'monthOrder'
    }
  })
  return errors
}

export function monthChoices(proposed: string): string[] {
  return [addMonths(proposed, -1), proposed, addMonths(proposed, 1)]
}

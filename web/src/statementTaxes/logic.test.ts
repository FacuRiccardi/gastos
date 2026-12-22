import { describe, expect, it } from 'vitest'
import type { Account, Cycle } from '@/cards/types'
import { initialTaxesMonth, isClosed, netOf, pendingStatementTaxes } from './logic'
import type { StatementTaxesMap, TaxLine } from './types'

const tax = (id: string, amount: number): TaxLine => ({ id, kind: 'tax', amount })
const refund = (id: string, amount: number): TaxLine => ({ id, kind: 'refund', amount })

const facu: Account = { id: 'a1', name: 'BBVA Facu', owner: 'Facu' }
const mai: Account = { id: 'a2', name: 'BBVA Mai', owner: 'Mai' }
const cycle = (accountId: string, closingDate: string, month: string): Cycle => ({ accountId, closingDate, dueDate: null, month })

describe('netOf', () => {
  it('is 0 without taxes', () => {
    expect(netOf(undefined)).toBe(0)
  })
  it('subtracts the refunds from the taxes', () => {
    expect(netOf({ lines: [tax('l1', 12000), tax('l2', 8300), refund('l3', 3000)], none: false })).toBe(17300)
  })
  it('is negative with only refunds', () => {
    expect(netOf({ lines: [refund('l1', 500.5)], none: false })).toBe(-500.5)
  })
  it('rounds to cents', () => {
    expect(netOf({ lines: [tax('l1', 0.1), tax('l2', 0.2)], none: false })).toBe(0.3)
  })
})

describe('isClosed', () => {
  it('is open on the closing day and before it', () => {
    expect(isClosed({ closingDate: '2026-11-27' }, '2026-11-27')).toBe(false)
    expect(isClosed({ closingDate: '2026-11-27' }, '2026-11-26')).toBe(false)
  })
  it('is closed from the next day', () => {
    expect(isClosed({ closingDate: '2026-11-27' }, '2026-11-28')).toBe(true)
  })
})

describe('pendingStatementTaxes', () => {
  const today = '2026-12-01'
  const closed = cycle('a1', '2026-11-27', '2026-11')
  const key = 'a1_2026-11-27'
  const pending = (taxes: StatementTaxesMap, cycles: Cycle[] = [closed], accounts = [facu, mai]) =>
    pendingStatementTaxes(cycles, accounts, taxes, today)

  it('lists a closed cycle without taxes', () => {
    expect(pending({})).toEqual([{ account: facu, cycle: closed }])
  })
  it('does not list an open cycle (closing today)', () => {
    expect(pending({}, [cycle('a1', '2026-12-01', '2026-12')])).toEqual([])
  })
  it('does not list a cycle with lines or marked as without taxes', () => {
    expect(pending({ [key]: { lines: [tax('l1', 1)], none: false } })).toEqual([])
    expect(pending({ [key]: { lines: [], none: true } })).toEqual([])
  })
  it('lists a cycle whose lines were all removed', () => {
    expect(pending({ [key]: { lines: [], none: false } })).toEqual([{ account: facu, cycle: closed }])
  })
  it('keeps the mark when the lines added after it are removed', () => {
    expect(pending({ [key]: { lines: [tax('l1', 1)], none: true } })).toEqual([])
    expect(pending({ [key]: { lines: [], none: true } })).toEqual([])
  })
  it('ignores cycles of accounts that do not exist', () => {
    expect(pending({}, [cycle('gone', '2026-11-27', '2026-11')])).toEqual([])
  })
  it('orders by closing date, then account name', () => {
    const maiNov = cycle('a2', '2026-11-27', '2026-11')
    const facuOct = cycle('a1', '2026-10-29', '2026-10')
    expect(pending({}, [maiNov, closed, facuOct], [mai, facu])).toEqual([
      { account: facu, cycle: facuOct },
      { account: facu, cycle: closed },
      { account: mai, cycle: maiNov },
    ])
  })
})

describe('initialTaxesMonth', () => {
  it('is the month of the newest closed cycle of any account', () => {
    const cycles = [cycle('a1', '2026-10-29', '2026-10'), cycle('a2', '2026-11-27', '2026-11'), cycle('a1', '2026-12-28', '2026-12')]
    expect(initialTaxesMonth(cycles, '2026-12-01')).toBe('2026-11')
  })
  it('without closed cycles is the current group month', () => {
    expect(initialTaxesMonth([cycle('a1', '2026-12-28', '2026-12')], '2026-12-01')).toBe('2026-12')
    expect(initialTaxesMonth([], '2026-12-01')).toBe('2026-12')
  })
})

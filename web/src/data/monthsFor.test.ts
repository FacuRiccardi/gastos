import { describe, expect, it } from 'vitest'
import type { CardsData } from '../cards/cardsApi'
import { groupMonths, homeMonths, offeredMonths } from './monthsFor'

const cardsWith = (closings: Record<string, string[]>): CardsData => ({
  accounts: Object.keys(closings).map((id) => ({ id, name: id, owner: 'Ana' })),
  cards: Object.keys(closings).map((id, i) => ({ last4: String(1000 + i), type: 'credit' as const, holder: 'ANA', accountId: id })),
  cycles: Object.entries(closings).flatMap(([accountId, dates]) => dates.map((closingDate) => ({ accountId, closingDate, dueDate: null, month: closingDate.slice(0, 7) }))),
})

const base = { A: ['2026-09-23', '2026-10-23'], B: ['2026-09-25', '2026-10-25'] }

describe('monthsFor', () => {
  // The closing of Oct 1 is the statement of September: its period (Aug 28 - Oct 1) touches August, September and October.
  const early: CardsData = {
    accounts: [{ id: 'A', name: 'A', owner: 'Ana' }],
    cards: [{ last4: '1000', type: 'credit', holder: 'ANA', accountId: 'A' }],
    cycles: [
      { accountId: 'A', closingDate: '2026-08-27', dueDate: null, month: '2026-08' },
      { accountId: 'A', closingDate: '2026-10-01', dueDate: '2026-10-12', month: '2026-09' },
      { accountId: 'A', closingDate: '2026-10-29', dueDate: null, month: '2026-10' },
    ],
  }
  const earlyExisting = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11']

  it('groupMonths reads the periods by their stored month', () => {
    // October is reached only through the range of the September period (its rate months are September and August;
    // November is the newest month): by the closing date no period would belong to September.
    expect(groupMonths(early, '2026-09', earlyExisting)).toEqual(['2026-08', '2026-09', '2026-10', '2026-11'])
    expect(offeredMonths(early, earlyExisting, '2026-09-20')).toContain('2026-09')
  })

  it('homeMonths reads the closed month by its stored month while it is not due', () => {
    // Oct 5: the current month is 2026-10; the September statement closed on Oct 1 and is due on Oct 12, so it is
    // still shown. Its range and its comparison month (August) are read.
    expect(homeMonths(early, ['2026-08', '2026-09', '2026-10'], '2026-10-05')).toEqual(['2026-08', '2026-09', '2026-10'])
  })

  it('homeMonths compares the month before with the periods stored in it', () => {
    // Oct 13: September is due, so only October is shown; its comparison period is the one stored in September (Aug 28 - Oct 1).
    expect(homeMonths(early, ['2026-08', '2026-09', '2026-10'], '2026-10-13')).toEqual(['2026-08', '2026-09', '2026-10'])
  })

  it('homeMonths on 2026-11-06 returns 2026-09, 2026-10 and 2026-11 when all exist', () => {
    const existing = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11']
    expect(homeMonths(cardsWith(base), existing, '2026-11-06')).toEqual(['2026-09', '2026-10', '2026-11'])
  })

  it('homeMonths across the new year', () => {
    const existing = ['2026-10', '2026-11', '2026-12', '2027-01']
    const months = homeMonths(cardsWith({ A: ['2026-11-23', '2026-12-23'] }), existing, '2027-01-05')
    expect(months).toContain('2026-12')
    expect(months).toContain('2027-01')
    expect(months).not.toContain('2026-10')
  })

  it('homeMonths adds the inherit source when the group month does not exist yet', () => {
    const existing = ['2026-08', '2026-09', '2026-10', '2026-11']
    const months = homeMonths(cardsWith({ A: ['2026-09-23', '2026-10-23', '2026-11-23', '2026-12-23'] }), existing, '2026-11-25')
    expect(months).toContain('2026-11')
    expect(months).not.toContain('2026-12')
    expect(months).not.toContain('2026-08')
  })

  it('homeMonths after every closing reads the month just closed and the one before it', () => {
    // Nov 27: A closed on Nov 19 and B on Nov 26, no December closing yet. The current group is December
    // (open tabs), the closed one November (due Dec 3 and Dec 10), compared with October.
    const cards = cardsWith({ A: ['2026-09-24', '2026-10-22', '2026-11-19'], B: ['2026-10-01', '2026-10-29', '2026-11-26'] })
    const existing = ['2026-08', '2026-09', '2026-10', '2026-11']
    expect(homeMonths(cards, existing, '2026-11-27')).toEqual(['2026-09', '2026-10', '2026-11'])
    expect(offeredMonths(cards, existing, '2026-11-27')[0]).toBe('2026-12')
  })

  it('homeMonths returns all for an account without closings', () => {
    expect(homeMonths(cardsWith({ ...base, C: [] }), ['2026-10', '2026-11'], '2026-11-06')).toBe('all')
  })

  it('groupMonths for 2026-10 returns 2026-08, 2026-09 and 2026-10', () => {
    const cards = cardsWith({ A: ['2026-08-23', ...base.A], B: ['2026-08-25', ...base.B] })
    const existing = ['2026-07', '2026-08', '2026-09', '2026-10']
    expect(groupMonths(cards, '2026-10', existing)).toEqual(['2026-08', '2026-09', '2026-10'])
  })

  it('groupMonths includes the newest existing month so rateFor can fall back to the latest rate', () => {
    const existing = Array.from({ length: 11 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`)
    const cards = cardsWith({ A: ['2026-01-23', '2026-02-23', '2026-03-23'] })
    expect(groupMonths(cards, '2026-03', existing)).toContain('2026-11')
    expect(homeMonths(cards, existing, '2026-03-10')).toContain('2026-11')
  })

  it('offeredMonths keeps the current period even if its closing month does not exist and skips a future closing that touches no existing month', () => {
    const cards = cardsWith({ A: ['2026-09-30', '2026-10-31', '2026-11-30', '2026-12-31', '2027-01-31'] })
    expect(offeredMonths(cards, ['2026-09', '2026-10', '2026-11'], '2026-12-05')).toEqual(['2026-12', '2026-11', '2026-10'])
  })
})

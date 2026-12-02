import { describe, expect, it } from 'vitest'
import type { CardsData } from '@/cards/cardsApi'
import { cardLabel, historyMonths } from './purchaseHistory'

describe('historyMonths', () => {
  it('starts at the current month and goes back, skipping later months', () => {
    expect(historyMonths(['2026-09', '2026-11', '2026-12', '2027-01'], '2026-12')).toEqual(['2026-12', '2026-11', '2026-09'])
  })

  it('includes the current month even when it has no document yet', () => {
    expect(historyMonths(['2026-10'], '2026-12')).toEqual(['2026-12', '2026-10'])
  })
})

describe('cardLabel', () => {
  const cards: CardsData = {
    accounts: [{ id: 'a1', name: 'Visa Galicia', owner: 'Juan' }],
    cards: [
      { last4: '1234', type: 'credit', holder: 'JUAN', accountId: 'a1' },
      { last4: '5678', type: 'credit', holder: 'JUAN', accountId: 'gone' },
    ],
    cycles: [],
  }

  it('adds the account name of an assigned card', () => {
    expect(cardLabel({ cardLast4: '1234', cardType: 'credit' }, cards)).toBe('····1234 · Visa Galicia')
  })

  it('shows only the last 4 for an unknown card, a deleted account or the other card type', () => {
    expect(cardLabel({ cardLast4: '9999', cardType: 'credit' }, cards)).toBe('····9999')
    expect(cardLabel({ cardLast4: '5678', cardType: 'credit' }, cards)).toBe('····5678')
    expect(cardLabel({ cardLast4: '1234', cardType: 'debit' }, cards)).toBe('····1234')
  })
})

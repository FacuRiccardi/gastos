import { describe, expect, it } from 'vitest'
import type { Expense } from '@/lib/expense'
import { shareAmount, sharedByPerson } from './sharedTotals'

const expense = (over: Partial<Expense> = {}): Expense => ({
  id: 'e1',
  month: '2026-11',
  purchaseDate: new Date('2026-11-10T12:00:00Z'),
  receivedAt: new Date('2026-11-10T12:00:00Z'),
  merchant: 'Comercio',
  amount: 30000,
  currency: 'ARS',
  cardLast4: '1234',
  cardType: 'credit',
  cardHolder: 'Facu',
  share: { personId: 'p1', percent: 50 },
  ...over,
})

const people = [
  { id: 'p1', name: 'Ana' },
  { id: 'p2', name: 'Beto' },
]

describe('shareAmount', () => {
  it('takes the percent of the amount', () => {
    expect(shareAmount(expense())).toBe(15000)
  })

  it('rounds to cents', () => {
    expect(shareAmount(expense({ amount: 100, share: { personId: 'p1', percent: 33.33 } }))).toBe(33.33)
    expect(shareAmount(expense({ amount: 10, share: { personId: 'p1', percent: 33.33 } }))).toBe(3.33)
  })

  it('is zero for a rejected purchase', () => {
    expect(shareAmount(expense({ status: 'rejected' }))).toBe(0)
  })

  it('is zero for a reversed purchase', () => {
    expect(shareAmount(expense({ status: 'reversed' }))).toBe(0)
  })

  it('is zero when not shared', () => {
    expect(shareAmount(expense({ share: undefined }))).toBe(0)
    expect(shareAmount(expense({ share: null }))).toBe(0)
  })
})

describe('sharedByPerson', () => {
  it('lists people by amount, highest first', () => {
    const result = sharedByPerson(
      [
        expense({ id: 'a', amount: 10000, share: { personId: 'p1', percent: 50 } }),
        expense({ id: 'b', amount: 40000, share: { personId: 'p2', percent: 50 } }),
      ],
      people,
      null,
    )
    expect(result).toEqual({
      total: 25000,
      people: [
        { personId: 'p2', name: 'Beto', amount: 20000 },
        { personId: 'p1', name: 'Ana', amount: 5000 },
      ],
    })
  })

  it('adds dollars at the rate', () => {
    const result = sharedByPerson([expense({ amount: 10, currency: 'USD' })], people, 1500)
    expect(result.people).toEqual([{ personId: 'p1', name: 'Ana', amount: 7500 }])
    expect(result.total).toBe(7500)
  })

  it('rounds each dollar share to cents before adding them up', () => {
    const result = sharedByPerson(
      [expense({ id: 'a', amount: 2, currency: 'USD' }), expense({ id: 'b', amount: 2, currency: 'USD' })],
      people,
      1000.006,
    )
    expect(result.people).toEqual([{ personId: 'p1', name: 'Ana', amount: 2000.02 }])
    expect(result.total).toBe(2000.02)
  })

  it('ignores dollars without a rate', () => {
    expect(sharedByPerson([expense({ amount: 10, currency: 'USD' })], people, null)).toEqual({ total: 0, people: [] })
  })

  it('ignores other currencies', () => {
    expect(sharedByPerson([expense({ currency: 'EUR' })], people, 1500)).toEqual({ total: 0, people: [] })
  })

  it('drops a person whose refund leaves them with a negative balance', () => {
    const result = sharedByPerson(
      [expense({ id: 'a' }), expense({ id: 'b', amount: -40000 })],
      people,
      null,
    )
    expect(result).toEqual({ total: 0, people: [] })
  })

  it('nets a refund against the same person only', () => {
    const result = sharedByPerson(
      [
        expense({ id: 'a' }),
        expense({ id: 'b', amount: -10000 }),
        expense({ id: 'c', amount: 2000, share: { personId: 'p2', percent: 100 } }),
      ],
      people,
      null,
    )
    expect(result.people).toEqual([
      { personId: 'p1', name: 'Ana', amount: 10000 },
      { personId: 'p2', name: 'Beto', amount: 2000 },
    ])
    expect(result.total).toBe(12000)
  })

  it('names an unknown person', () => {
    const result = sharedByPerson([expense({ share: { personId: 'gone', percent: 50 } })], people, null)
    expect(result.people).toEqual([{ personId: 'gone', name: 'Persona desconocida', amount: 15000 }])
  })

  it('keeps two unknown ids as two rows', () => {
    const result = sharedByPerson(
      [
        expense({ id: 'a', share: { personId: 'x', percent: 50 } }),
        expense({ id: 'b', share: { personId: 'y', percent: 50 } }),
      ],
      [],
      null,
    )
    expect(result.people).toHaveLength(2)
  })

  it('skips rejected and unshared purchases', () => {
    const result = sharedByPerson([expense({ status: 'rejected' }), expense({ id: 'b', share: null })], people, null)
    expect(result).toEqual({ total: 0, people: [] })
  })
})

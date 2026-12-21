import { describe, expect, it } from 'vitest'
import type { Plan } from './types'
import { upcomingInstallments } from './upcoming'

const plan = (over: Partial<Plan>): Plan => ({
  id: 'p',
  merchant: 'COMERCIO',
  total: 100,
  currency: 'ARS',
  count: 2,
  cardLast4: '1234',
  cardType: 'credit',
  cardHolder: 'JUAN',
  firstDate: '2026-12-01',
  created: 1,
  status: 'active',
  categoryId: null,
  share: null,
  ...over,
})

const decathlon = plan({ id: 'dec', merchant: 'DECATHLON', total: 315500, count: 12, firstDate: '2026-12-08', categoryId: 'c1', share: { personId: 'pa', percent: 50 } })
const vemayme = plan({ id: 'vem', merchant: 'MERPAGO*VEMAYME', total: 73610.92, count: 3, firstDate: '2026-12-17' })
const today = '2026-12-21'

describe('upcomingInstallments', () => {
  it('groups the installments not created yet by calendar month, ascending', () => {
    const months = upcomingInstallments([decathlon, vemayme], today)
    const keys = [...months.keys()]
    expect(keys[0]).toBe('2027-01')
    expect(keys.at(-1)).toBe('2027-11')
    expect(keys).toEqual([...keys].sort())
    expect(keys).toHaveLength(11)

    expect(months.get('2027-01')?.map((e) => [e.id, e.amount])).toEqual([
      ['dec_2', 26291.66],
      ['vem_2', 24536.97],
    ])
    expect(months.get('2027-02')?.map((e) => [e.id, e.amount])).toEqual([
      ['dec_3', 26291.66],
      ['vem_3', 24536.98],
    ])
    expect(months.get('2027-03')?.map((e) => e.id)).toEqual(['dec_4'])
    expect(months.get('2027-11')?.map((e) => [e.id, e.amount])).toEqual([['dec_12', 26291.74]])
  })

  it('builds each installment as an approved purchase carrying the plan data', () => {
    const [first] = upcomingInstallments([decathlon], today).get('2027-01') ?? []
    expect(first).toEqual({
      id: 'dec_2',
      month: '2027-01',
      purchaseDate: new Date('2027-01-08T00:00:00-03:00'),
      receivedAt: new Date('2027-01-08T00:00:00-03:00'),
      merchant: 'DECATHLON',
      amount: 26291.66,
      currency: 'ARS',
      cardLast4: '1234',
      cardType: 'credit',
      cardHolder: 'JUAN',
      status: 'approved',
      installment: { plan: 'dec', number: 2, of: 12 },
      categoryId: 'c1',
      share: { personId: 'pa', percent: 50 },
    })
  })

  it('includes overdue installments the job has not created yet, under their own month', () => {
    const months = upcomingInstallments([plan({ id: 'late', count: 3, firstDate: '2026-11-05', created: 1 })], today)
    expect([...months.keys()]).toEqual(['2026-12', '2027-01'])
    expect(months.get('2026-12')?.[0].id).toBe('late_2')
  })

  it('skips cancelled plans and plans with everything created', () => {
    expect(upcomingInstallments([plan({ status: 'cancelled' }), plan({ id: 'done', created: 2 })], today).size).toBe(0)
  })
})

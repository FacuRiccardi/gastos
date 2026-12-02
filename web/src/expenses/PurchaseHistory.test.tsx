import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DataProvider } from '@/data/DataProvider'
import { DataStore } from '@/data/dataStore'
import { createFakeBackend } from '@/data/fakeBackend'
import type { MonthData } from '@/data/types'
import type { Expense } from '@/lib/expense'
import { strings } from '@/strings'
import { PurchaseHistory } from './PurchaseHistory'

const s = strings.purchaseHistory

const expense = (month: string, merchant: string, day = '10'): Expense => ({
  id: merchant,
  month,
  purchaseDate: new Date(`${month}-${day}T15:00:00Z`),
  receivedAt: new Date(`${month}-${day}T15:00:00Z`),
  merchant,
  amount: 100,
  currency: 'ARS',
  cardLast4: '1234',
  cardType: 'credit',
  cardHolder: 'JUAN',
  status: 'approved',
  categoryId: null,
})

const month = (id: string, expenses: Expense[]): MonthData => ({
  id,
  expenses,
  incomes: [],
  savings: [],
  fixed: {},
  rate: null,
  rateInherited: false,
  cap: null,
  capInherited: false,
})

const setup = (months: MonthData[], list = months.map((m) => m.id)) => {
  const backend = createFakeBackend({
    config: {
      months: list,
      cards: {
        accounts: [{ id: 'a1', name: 'Visa', owner: 'Juan' }],
        cards: [{ last4: '1234', type: 'credit', holder: 'JUAN', accountId: 'a1' }],
        cycles: [],
      },
    },
    months,
  })
  render(
    <DataProvider store={new DataStore(backend)}>
      <PurchaseHistory onCategoryChange={() => {}} />
    </DataProvider>,
  )
  return backend
}

const monthReads = (backend: { reads: string[] }) => backend.reads.filter((r) => r.startsWith('month:'))
const open = () => userEvent.click(screen.getByRole('button', { name: s.title }))

describe('PurchaseHistory', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-15T15:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('reads nothing while collapsed', async () => {
    const backend = setup([month('2026-12', [expense('2026-12', 'DICIEMBRE')])])
    await screen.findByRole('button', { name: s.title })
    expect(monthReads(backend)).toEqual([])
    expect(screen.queryByText('DICIEMBRE')).not.toBeInTheDocument()
  })

  it('opens on the current month and appends the previous one on demand', async () => {
    const backend = setup([
      month('2026-11', [expense('2026-11', 'NOVIEMBRE')]),
      month('2026-12', [expense('2026-12', 'DICIEMBRE A', '01'), expense('2026-12', 'DICIEMBRE B', '05')]),
    ])
    await open()
    expect(await screen.findByText('DICIEMBRE A')).toBeInTheDocument()
    expect(screen.queryByText('NOVIEMBRE')).not.toBeInTheDocument()
    expect(monthReads(backend)).toEqual(['month:2026-12'])

    await userEvent.click(screen.getByRole('button', { name: s.loadPrevious }))
    const november = await screen.findByText('NOVIEMBRE')
    const rows = screen.getAllByRole('row').map((r) => r.textContent ?? '')
    expect(rows.findIndex((r) => r.includes('DICIEMBRE B'))).toBeLessThan(rows.findIndex((r) => r.includes('DICIEMBRE A')))
    expect(rows.findIndex((r) => r.includes('DICIEMBRE A'))).toBeLessThan(rows.findIndex((r) => r.includes('NOVIEMBRE')))
    expect(november.closest('tr')).toHaveTextContent('····1234 · Visa')
    expect(screen.getByText(s.noMore)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: s.loadPrevious })).not.toBeInTheDocument()
  })

  it('skips months without purchases or without a document', async () => {
    const backend = setup([month('2026-09', [expense('2026-09', 'SEPTIEMBRE')]), month('2026-11', [])], ['2026-09', '2026-10', '2026-11'])
    await open()
    expect(await screen.findByText('SEPTIEMBRE')).toBeInTheDocument()
    expect(screen.getByText(s.noMore)).toBeInTheDocument()
    await waitFor(() => expect(monthReads(backend)).toEqual(['month:2026-12', 'month:2026-11', 'month:2026-10', 'month:2026-09']))
  })

  it('never reads months after the current one', async () => {
    const backend = setup([month('2026-12', [expense('2026-12', 'DICIEMBRE')]), month('2027-01', [])])
    await open()
    await screen.findByText('DICIEMBRE')
    expect(monthReads(backend)).toEqual(['month:2026-12'])
  })

  it('says so when there are no purchases at all', async () => {
    setup([], [])
    await open()
    expect(await screen.findByText(s.empty)).toBeInTheDocument()
  })
})

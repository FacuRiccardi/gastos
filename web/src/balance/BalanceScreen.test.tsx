import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeBackend } from '@/data/fakeBackend'
import { DataProvider } from '@/data/DataProvider'
import { DataStore } from '@/data/dataStore'
import type { MonthData } from '@/data/types'
import { formatMoney } from '@/lib/format'
import { strings } from '@/strings'
import { BalanceTab } from './BalanceTab'

const s = strings.balance

const month = (id: string, over: Partial<MonthData> = {}): MonthData => ({
  id,
  expenses: [],
  incomes: [],
  savings: [],
  fixed: {},
  rate: null,
  rateInherited: false,
  cap: null,
  capInherited: false,
  ...over,
})

const usd = (id: string, date: string) => ({ id, amount: 10, currency: 'USD' as const, date, owner: 'Ana' })

const defaultMonths = () => [
  month('2026-10', { rate: 900, incomes: [usd('i10', '2026-10-02')], fixed: { t1: 1000 } }),
  month('2026-11', { rate: 900, rateInherited: true, incomes: [usd('i11', '2026-11-02')], fixed: { t1: 2000 } }),
]

function renderTab(months = defaultMonths()) {
  const backend = createFakeBackend({
    config: { fixedTypes: [{ id: 't1', name: 'Alquiler', disabled: false }] },
    months,
  })
  render(
    <DataProvider store={new DataStore(backend)}>
      <BalanceTab />
    </DataProvider>,
  )
  return backend
}
// Testing Library collapses the no-break space of the formatted money in the page, not in the text it looks for.
const ars = (amount: number) => formatMoney(amount, 'ARS').replace(/\s/g, ' ')
const monthReads = (backend: { reads: string[] }) => backend.reads.filter((r) => r.startsWith('month:')).sort()
const plain = (text: string) => text.replace(/\s/g, ' ')
const incomesBlock = () => screen.getByRole('region', { name: s.incomes })
const cardsBlock = () => screen.getByRole('region', { name: s.cards })
const openHistory = async () => userEvent.click(await screen.findByRole('button', { name: strings.history.title }))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-04T15:00:00Z'))
})
afterEach(() => vi.useRealTimers())

describe('BalanceTab', () => {
  it('the balance tab reads every month once', async () => {
    const backend = renderTab()
    expect(await screen.findByRole('region', { name: s.title })).toBeInTheDocument()
    expect(within(incomesBlock()).getAllByText(ars(9000))).not.toHaveLength(0)
    await openHistory()
    expect(screen.getAllByRole('row')).toHaveLength(1 + 2)

    await userEvent.click(screen.getByRole('button', { name: strings.fixed.previousMonth }))
    expect(await screen.findByText(strings.gastos.monthLabel('2026-10'), { selector: '[aria-live]' })).toBeInTheDocument()
    expect(within(incomesBlock()).getAllByText(ars(9000))).not.toHaveLength(0)
    expect(monthReads(backend)).toEqual(['month:2026-10', 'month:2026-11'])
  })

  it('an inherited rate without dollar incomes shows no note', async () => {
    renderTab([month('2026-10', { rate: 900 }), month('2026-11', { rate: 900, rateInherited: true })])
    await screen.findByRole('region', { name: s.title })
    expect(within(incomesBlock()).queryByText(strings.history.inheritedRate)).not.toBeInTheDocument()
  })

  it('saving the rate clears the inherited note', async () => {
    const backend = renderTab()
    await screen.findByRole('region', { name: s.title })
    expect(within(incomesBlock()).getByText(strings.history.inheritedRate)).toBeInTheDocument()
    await openHistory()
    const table = screen.getByRole('table')
    expect(within(table).getAllByText(strings.history.inheritedRate)).toHaveLength(1)

    const input = within(incomesBlock()).getByRole('textbox', { name: s.rateLabel })
    await userEvent.clear(input)
    await userEvent.type(input, '1000')
    await userEvent.click(within(incomesBlock()).getByRole('button', { name: s.saveRate }))

    await waitFor(() => expect(within(incomesBlock()).queryByText(strings.history.inheritedRate)).not.toBeInTheDocument())
    expect(within(incomesBlock()).getAllByText(ars(10000))).not.toHaveLength(0)
    expect(within(table).queryByText(strings.history.inheritedRate)).not.toBeInTheDocument()
    expect(monthReads(backend)).toEqual(['month:2026-10', 'month:2026-11'])
  })

  describe('statement taxes', () => {
    const cycles = [
      { accountId: 'a1', closingDate: '2026-09-05', dueDate: '2026-09-15', month: '2026-09' },
      { accountId: 'a1', closingDate: '2026-10-05', dueDate: '2026-11-03', month: '2026-10' },
      { accountId: 'a2', closingDate: '2026-10-20', dueDate: '2026-11-05', month: '2026-10' },
    ]
    const purchase = {
      id: 'p1', month: '2026-09', purchaseDate: new Date('2026-09-20T15:00:00Z'), receivedAt: new Date('2026-09-20T15:30:00Z'),
      merchant: 'COMERCIO', amount: 1000, currency: 'ARS', cardLast4: '1234', cardType: 'credit' as const, cardHolder: 'ANA',
    }
    const renderTaxes = (
      statementTaxes: Record<string, { lines: { id: string; kind: 'tax' | 'refund'; amount: number }[]; none: boolean }>,
      months = [month('2026-09', { expenses: [purchase] }), month('2026-11')],
    ) =>
      render(
        <DataProvider
          store={
            new DataStore(
              createFakeBackend({
                config: {
                  cards: {
                    accounts: [{ id: 'a1', name: 'BBVA Facu', owner: 'Ana' }, { id: 'a2', name: 'BBVA Mai', owner: 'Mai' }],
                    cards: [{ last4: '1234', type: 'credit', holder: 'ANA', accountId: 'a1' }],
                    cycles,
                  },
                  statementTaxes,
                },
                months,
              }),
            )
          }
        >
          <BalanceTab />
        </DataProvider>,
      )

    it('shows the net per account after its statement, also for an account with no purchases, and adds it to the total', async () => {
      renderTaxes({
        'a1_2026-10-05': { lines: [{ id: 'l1', kind: 'tax', amount: 20300 }, { id: 'l2', kind: 'refund', amount: 3000 }], none: false },
        'a2_2026-10-20': { lines: [{ id: 'l1', kind: 'tax', amount: 500 }], none: false },
      })
      await screen.findByRole('region', { name: s.title })
      const block = within(cardsBlock())
      const facu = block.getByText(s.taxesOf('BBVA Facu'))
      expect(block.getByText('BBVA Facu').compareDocumentPosition(facu) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(block.getByText(ars(17300))).toBeInTheDocument()
      expect(block.getByText(s.taxesOf('BBVA Mai'))).toBeInTheDocument()
      expect(block.getByText(ars(500))).toBeInTheDocument()
      expect(block.getByText(ars(18800))).toBeInTheDocument()
    })

    it('shows a negative net with a minus sign, in green', async () => {
      renderTaxes({ 'a1_2026-10-05': { lines: [{ id: 'l1', kind: 'refund', amount: 3000 }], none: false } })
      await screen.findByRole('region', { name: s.title })
      expect(within(cardsBlock()).getByText(plain(`− ${formatMoney(3000, 'ARS')}`))).toHaveClass('text-green-600')
      expect(within(cardsBlock()).queryByText(s.taxesOf('BBVA Mai'))).not.toBeInTheDocument()
    })

    it('lists the due month of a statement that only has taxes in the history', async () => {
      renderTaxes({ 'a2_2026-10-20': { lines: [{ id: 'l1', kind: 'tax', amount: 500 }], none: false } }, [])
      await openHistory()
      expect(screen.queryByText(strings.history.empty)).not.toBeInTheDocument()
      expect(await screen.findAllByText(strings.gastos.monthLabel('2026-11'))).not.toHaveLength(0)
    })
  })

  describe('card dollars', () => {
    const purchase = (id: string, amount: number, currency: 'ARS' | 'USD') => ({
      id,
      month: '2026-09',
      purchaseDate: new Date('2026-09-20T15:00:00Z'),
      receivedAt: new Date('2026-09-20T15:30:00Z'),
      merchant: `COMERCIO ${id}`,
      amount,
      currency,
      cardLast4: '1234',
      cardType: 'credit' as const,
      cardHolder: 'ANA',
    })
    const cardMonths = (rate: number | null) => [
      month('2026-09', { expenses: [purchase('p1', 1000, 'ARS'), purchase('p2', 10, 'USD')] }),
      month('2026-11', { rate }),
    ]
    const renderCards = (rate: number | null, months = cardMonths(rate)) => {
      const backend = createFakeBackend({
        config: {
          cards: {
            accounts: [{ id: 'a1', name: 'Visa de Ana', owner: 'Ana' }],
            cards: [{ last4: '1234', type: 'credit', holder: 'ANA', accountId: 'a1' }],
            cycles: [
              { accountId: 'a1', closingDate: '2026-09-05', dueDate: '2026-09-15', month: '2026-09' },
              { accountId: 'a1', closingDate: '2026-10-05', dueDate: '2026-11-03', month: '2026-10' },
            ],
          },
        },
        months,
      })
      return render(
        <DataProvider store={new DataStore(backend)}>
          <BalanceTab />
        </DataProvider>,
      )
    }

    it('shows the dollars of the statement, their equivalent at the rate and the total', async () => {
      renderCards(1500)
      await screen.findByRole('region', { name: s.title })
      const block = within(cardsBlock())
      expect(block.getByText(plain(formatMoney(10, 'USD')))).toBeInTheDocument()
      expect(block.getByText(plain(s.cardsEquivalentArs(formatMoney(10, 'USD'))))).toBeInTheDocument()
      expect(block.getByText(ars(15000))).toBeInTheDocument()
      expect(block.getByText(ars(16000))).toBeInTheDocument()
    })

    it('shows what is shared in green before the total, and nothing when no purchase is shared', async () => {
      const share = { personId: 'pa', percent: 50 }
      const sharedMonths = [
        month('2026-09', { expenses: [{ ...purchase('p1', 30000, 'ARS'), share }, { ...purchase('p2', 10, 'USD'), share }] }),
        month('2026-11', { rate: 1500 }),
      ]
      const { unmount } = renderCards(1500, sharedMonths)
      await screen.findByRole('region', { name: s.title })
      const label = within(cardsBlock()).getByText(s.sharedPurchases)
      const value = within(cardsBlock()).getByText(plain(`− ${formatMoney(22500, 'ARS')}`))
      expect(value).toHaveClass('text-green-600')
      expect(label.compareDocumentPosition(within(cardsBlock()).getByText(s.totalCards)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(within(cardsBlock()).getByText(ars(22500))).toBeInTheDocument()
      unmount()

      renderCards(1500)
      await screen.findByRole('region', { name: s.title })
      expect(within(cardsBlock()).queryByText(s.sharedPurchases)).not.toBeInTheDocument()
    })

    it('without a rate asks for it and leaves the dollars out of the total', async () => {
      renderCards(null)
      await screen.findByRole('region', { name: s.title })
      expect(within(cardsBlock()).getByText(s.missingCardsRate)).toBeInTheDocument()
      expect(within(cardsBlock()).getAllByText(ars(1000))).toHaveLength(2)
      expect(within(incomesBlock()).getByRole('textbox', { name: s.rateLabel })).toBeInTheDocument()
      expect(within(cardsBlock()).getByText(plain(formatMoney(10, 'USD')))).toBeInTheDocument()
      expect(within(cardsBlock()).queryByText(plain(s.cardsEquivalentArs(formatMoney(10, 'USD'))))).not.toBeInTheDocument()
    })

    it('shows only the dollar row for a statement that is only in dollars', async () => {
      renderCards(1500, [month('2026-09', { expenses: [purchase('p2', 10, 'USD')] }), month('2026-11', { rate: 1500 })])
      await screen.findByRole('region', { name: s.title })
      expect(within(cardsBlock()).getByText(plain(formatMoney(10, 'USD')))).toBeInTheDocument()
      expect(within(cardsBlock()).queryByText(ars(0))).not.toBeInTheDocument()
      expect(within(cardsBlock()).getAllByText(ars(15000))).not.toHaveLength(0)
    })

    it('warns that the rate is inherited when only the cards have dollars', async () => {
      renderCards(1500, [month('2026-09', { expenses: [purchase('p2', 10, 'USD')] }), month('2026-11', { rate: 1500, rateInherited: true })])
      await screen.findByRole('region', { name: s.title })
      expect(within(incomesBlock()).getByText(strings.history.inheritedRate)).toBeInTheDocument()
      await openHistory()
      expect(within(screen.getByRole('table')).getByText(strings.history.inheritedRate)).toBeInTheDocument()
    })

    it('notes in the history that there is no rate when only the cards have dollars', async () => {
      renderCards(null)
      await screen.findByRole('region', { name: s.title })
      await openHistory()
      expect(within(screen.getByRole('table')).getByText(strings.history.noRate)).toBeInTheDocument()
    })
  })
})

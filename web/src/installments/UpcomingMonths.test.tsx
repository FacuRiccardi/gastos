import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DataProvider } from '@/data/DataProvider'
import { DataStore } from '@/data/dataStore'
import { createFakeBackend } from '@/data/fakeBackend'
import type { MonthData } from '@/data/types'
import { strings } from '@/strings'
import type { Plan } from './types'
import { UpcomingMonths } from './UpcomingMonths'

const s = strings.upcoming

const plan = (over: Partial<Plan>): Plan => ({
  id: 'dec',
  merchant: 'DECATHLON',
  total: 315500,
  currency: 'ARS',
  count: 12,
  cardLast4: '1234',
  cardType: 'credit',
  cardHolder: 'JUAN',
  firstDate: '2026-12-08',
  created: 1,
  status: 'active',
  categoryId: null,
  share: null,
  ...over,
})

const december: MonthData = {
  id: '2026-12',
  expenses: [],
  incomes: [],
  savings: [],
  fixed: {},
  rate: null,
  rateInherited: false,
  cap: null,
  capInherited: false,
}

const decathlon = plan({})
const vemayme = plan({ id: 'vem', merchant: 'MERPAGO*VEMAYME', total: 73610.92, count: 3, firstDate: '2026-12-17' })

const setup = (plans: Plan[]) => {
  const backend = createFakeBackend({
    config: {
      plans,
      categories: [{ id: 'food', name: 'Comida', color: '#ff0000', archived: false }],
      cards: { accounts: [{ id: 'a1', name: 'Visa', owner: 'Juan' }], cards: [{ last4: '1234', type: 'credit', holder: 'JUAN', accountId: 'a1' }], cycles: [] },
    },
    months: [december],
  })
  render(
    <DataProvider store={new DataStore(backend)}>
      <UpcomingMonths />
    </DataProvider>,
  )
  return backend
}

const monthButton = (label: string) => screen.findByRole('button', { name: new RegExp(label) })

describe('UpcomingMonths', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-21T15:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('renders nothing when no installment is pending', async () => {
    const backend = setup([plan({ created: 12 }), plan({ id: 'x', status: 'cancelled' })])
    await waitFor(() => expect(backend.reads).toContain('config'))
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByText(s.title)).not.toBeInTheDocument()
  })

  it('shows one row per month with its total', async () => {
    setup([decathlon, vemayme])
    await userEvent.click(await screen.findByRole('button', { name: s.title }))
    expect(screen.getByText(s.subtitle)).toBeInTheDocument()

    const january = await monthButton('Enero 2027')
    expect(january).toHaveTextContent('2 cuotas')
    expect(january).toHaveTextContent('50.828,63')
    expect(await monthButton('Marzo 2027')).toHaveTextContent('1 cuota')
    expect(await monthButton('Marzo 2027')).toHaveTextContent('26.291,66')
    expect(await monthButton('Noviembre 2027')).toHaveTextContent('26.291,74')
    expect(screen.queryByRole('button', { name: /Diciembre 2027/ })).not.toBeInTheDocument()
  })

  it('opens the list of a month with the installment rows and the month total', async () => {
    setup([decathlon, vemayme])
    await userEvent.click(await screen.findByRole('button', { name: s.title }))
    await userEvent.click(await monthButton('Febrero 2027'))

    const row = screen.getByText('MERPAGO*VEMAYME').closest('tr') as HTMLElement
    expect(within(row).getByText(strings.gastos.installmentBadge(3, 3))).toBeInTheDocument()
    expect(row).toHaveTextContent('17/02/2027')
    expect(row).toHaveTextContent('24.536,98')
    expect(screen.getByText(strings.gastos.installmentBadge(3, 12))).toBeInTheDocument()
    expect(screen.getByText(s.monthTotal).parentElement).toHaveTextContent('50.828,64')

    await userEvent.click(await monthButton('Febrero 2027'))
    expect(screen.queryByText('MERPAGO*VEMAYME')).not.toBeInTheDocument()
  })

  it('shows a month in dollars on its own line', async () => {
    setup([plan({ id: 'usd', currency: 'USD', total: 30, count: 3, firstDate: '2026-12-10' }), decathlon])
    await userEvent.click(await screen.findByRole('button', { name: s.title }))
    const january = await monthButton('Enero 2027')
    expect(january).toHaveTextContent('26.291,66')
    expect(january).toHaveTextContent('US$')
  })

  it('writes a category change to the plan', async () => {
    const backend = setup([decathlon])
    await userEvent.click(await screen.findByRole('button', { name: s.title }))
    await userEvent.click(await monthButton('Enero 2027'))
    await userEvent.click(screen.getByRole('combobox', { name: strings.categories.changeAria('DECATHLON') }))
    await userEvent.click(await screen.findByRole('option', { name: 'Comida' }))

    await waitFor(async () => expect((await backend.readConfig()).plans[0].categoryId).toBe('food'))
    expect(screen.getByRole('combobox', { name: strings.categories.changeAria('DECATHLON') })).toHaveTextContent('Comida')
  })

  it('tells the user when saving fails', async () => {
    const backend = setup([decathlon])
    vi.spyOn(backend, 'setPlanEdit').mockRejectedValue(new Error('offline'))
    await userEvent.click(await screen.findByRole('button', { name: s.title }))
    await userEvent.click(await monthButton('Enero 2027'))
    await userEvent.click(screen.getByRole('combobox', { name: strings.categories.changeAria('DECATHLON') }))
    await userEvent.click(await screen.findByRole('option', { name: 'Comida' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(strings.categories.saveError)
  })
})

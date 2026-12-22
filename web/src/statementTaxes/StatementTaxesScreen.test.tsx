import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BudgetTab } from '@/budget/BudgetTab'
import type { Account, Cycle } from '@/cards/types'
import { createFakeBackend } from '@/data/fakeBackend'
import { DataProvider } from '@/data/DataProvider'
import { DataStore } from '@/data/dataStore'
import { formatMoney } from '@/lib/format'
import { strings } from '@/strings'
import { StatementTaxesScreen } from './StatementTaxesScreen'
import type { StatementTaxesApi, StatementTaxesMap } from './types'

const s = strings.taxes
const facu: Account = { id: 'a1', name: 'BBVA Facu', owner: 'Facu' }
const mai: Account = { id: 'a2', name: 'BBVA Mai', owner: 'Mai' }
const cycles: Cycle[] = [
  { accountId: 'a1', closingDate: '2026-11-27', dueDate: '2026-12-09', month: '2026-11' },
  { accountId: 'a2', closingDate: '2026-12-01', dueDate: '2026-12-12', month: '2026-11' },
]
const ars = (n: number) => formatMoney(n, 'ARS').replace(/\s/g, ' ')
const plain = (text: string) => text.replace(/\s/g, ' ')

function api(): StatementTaxesApi & { [K in keyof StatementTaxesApi]: ReturnType<typeof vi.fn> } {
  return { addLine: vi.fn().mockResolvedValue('new'), removeLine: vi.fn().mockResolvedValue(undefined), setNone: vi.fn().mockResolvedValue(undefined) }
}

function renderScreen(taxes: StatementTaxesMap = {}, over: { accounts?: Account[]; cycles?: Cycle[]; month?: string } = {}) {
  const calls = api()
  const onMonthChange = vi.fn()
  render(
    <StatementTaxesScreen
      month={over.month ?? '2026-11'}
      onMonthChange={onMonthChange}
      accounts={over.accounts ?? [mai, facu]}
      cycles={over.cycles ?? cycles}
      taxes={taxes}
      api={calls}
      today="2026-12-01"
    />,
  )
  return { calls, onMonthChange }
}
const block = (name: string) => screen.getByRole('region', { name })

describe('StatementTaxesScreen', () => {
  it('shows each account by name, with its dates and the Balance month', () => {
    renderScreen()
    const regions = screen.getAllByRole('region')
    expect(regions.map((r) => r.getAttribute('aria-label'))).toEqual(['BBVA Facu', 'BBVA Mai'])
    expect(within(block('BBVA Facu')).getByText(plain(s.statementDates('27/11', '09/12', 'diciembre 2026')))).toBeInTheDocument()
  })

  it('lists the lines with the net and removes a line without asking', async () => {
    const { calls } = renderScreen({
      'a1_2026-11-27': {
        lines: [
          { id: 'l1', kind: 'tax', amount: 12000, note: 'Sellos' },
          { id: 'l2', kind: 'tax', amount: 8300 },
          { id: 'l3', kind: 'refund', amount: 3000, note: 'Percepción' },
        ],
        none: false,
      },
    })
    const facuBlock = within(block('BBVA Facu'))
    expect(facuBlock.getByText('Sellos')).toBeInTheDocument()
    expect(facuBlock.getByText(plain(`− ${formatMoney(3000, 'ARS')}`))).toBeInTheDocument()
    expect(facuBlock.getByText(ars(17300))).toBeInTheDocument()
    await userEvent.click(facuBlock.getByRole('button', { name: s.removeAria(s.kinds.tax, 'Sellos') }))
    expect(calls.removeLine).toHaveBeenCalledWith('a1_2026-11-27', 'l1')
  })

  it('adds a tax and a refund', async () => {
    const { calls } = renderScreen()
    const facuBlock = within(block('BBVA Facu'))
    await userEvent.type(facuBlock.getByLabelText(s.amountLabel), '12.000,50')
    await userEvent.type(facuBlock.getByLabelText(s.noteLabel), 'Sellos')
    await userEvent.click(facuBlock.getByRole('button', { name: s.add }))
    expect(calls.addLine).toHaveBeenCalledWith('a1_2026-11-27', { kind: 'tax', amount: 12000.5, note: 'Sellos' })

    await userEvent.selectOptions(facuBlock.getByLabelText(s.kindLabel), 'refund')
    await userEvent.type(facuBlock.getByLabelText(s.amountLabel), '3000')
    await userEvent.click(facuBlock.getByRole('button', { name: s.add }))
    expect(calls.addLine).toHaveBeenLastCalledWith('a1_2026-11-27', { kind: 'refund', amount: 3000 })
  })

  it('rejects an invalid amount or a long description', async () => {
    const { calls } = renderScreen()
    const facuBlock = within(block('BBVA Facu'))
    for (const text of ['0', 'abc', '1,234']) {
      await userEvent.clear(facuBlock.getByLabelText(s.amountLabel))
      await userEvent.type(facuBlock.getByLabelText(s.amountLabel), text)
      await userEvent.click(facuBlock.getByRole('button', { name: s.add }))
      expect(facuBlock.getByText(s.invalidAmount)).toBeInTheDocument()
    }
    await userEvent.clear(facuBlock.getByLabelText(s.amountLabel))
    await userEvent.type(facuBlock.getByLabelText(s.amountLabel), '10')
    await userEvent.type(facuBlock.getByLabelText(s.noteLabel), 'x'.repeat(61))
    await userEvent.click(facuBlock.getByRole('button', { name: s.add }))
    expect(facuBlock.getByText(s.noteTooLong)).toBeInTheDocument()
    expect(calls.addLine).not.toHaveBeenCalled()
  })

  it('marks and unmarks a closed statement as without taxes', async () => {
    const { calls } = renderScreen()
    await userEvent.click(within(block('BBVA Facu')).getByRole('button', { name: s.markNone }))
    expect(calls.setNone).toHaveBeenCalledWith('a1_2026-11-27', true)
  })

  it('shows the mark and lets you clear it', async () => {
    const { calls } = renderScreen({ 'a1_2026-11-27': { lines: [], none: true } })
    const facuBlock = within(block('BBVA Facu'))
    expect(facuBlock.getByText(s.none)).toBeInTheDocument()
    await userEvent.click(facuBlock.getByRole('button', { name: s.unmarkNone }))
    expect(calls.setNone).toHaveBeenCalledWith('a1_2026-11-27', false)
  })

  it('does not let you load an open statement (closing today)', () => {
    renderScreen()
    const maiBlock = within(block('BBVA Mai'))
    expect(maiBlock.getByText(s.open('noviembre 2026', '01/12'))).toBeInTheDocument()
    expect(maiBlock.queryByRole('button', { name: s.add })).not.toBeInTheDocument()
    expect(maiBlock.queryByRole('button', { name: s.markNone })).not.toBeInTheDocument()
  })

  it('says when an account has no cycle for the month', () => {
    renderScreen({}, { cycles: [cycles[0]] })
    const maiBlock = within(block('BBVA Mai'))
    expect(maiBlock.getByText(s.noCycle('noviembre 2026'))).toBeInTheDocument()
    expect(maiBlock.queryByRole('button', { name: s.add })).not.toBeInTheDocument()
  })

  it('moves between months', async () => {
    const { onMonthChange } = renderScreen()
    await userEvent.click(screen.getByRole('button', { name: strings.fixed.previousMonth }))
    expect(onMonthChange).toHaveBeenCalledWith('2026-10')
    await userEvent.click(screen.getByRole('button', { name: strings.fixed.nextMonth }))
    expect(onMonthChange).toHaveBeenCalledWith('2026-12')
  })
})

describe('Presupuesto taxes card', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-01T15:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('opens on the newest closed statement and saves through the store', async () => {
    const backend = createFakeBackend({ config: { cards: { accounts: [facu, mai], cards: [], cycles } } })
    render(
      <DataProvider store={new DataStore(backend)}>
        <BudgetTab initialOpen="taxes" />
      </DataProvider>,
    )
    expect(await screen.findByText(strings.gastos.monthLabel('2026-11'))).toBeInTheDocument()
    const facuBlock = within(block('BBVA Facu'))
    await userEvent.type(facuBlock.getByLabelText(s.amountLabel), '500')
    await userEvent.click(facuBlock.getByRole('button', { name: s.add }))
    expect(await facuBlock.findAllByText(ars(500))).toHaveLength(2)
    expect((await backend.readConfig()).statementTaxes['a1_2026-11-27'].lines).toHaveLength(1)
  })

  it('opens on the month it is given', async () => {
    const backend = createFakeBackend({ config: { cards: { accounts: [facu, mai], cards: [], cycles } } })
    render(
      <DataProvider store={new DataStore(backend)}>
        <BudgetTab initialOpen="taxes" taxesMonth="2026-10" />
      </DataProvider>,
    )
    expect(await screen.findByText(strings.gastos.monthLabel('2026-10'))).toBeInTheDocument()
  })
})

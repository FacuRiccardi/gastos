import { render, screen, waitFor, within } from '@testing-library/react'
import type { StatementTaxesMap } from '@/statementTaxes/types'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { strings } from '@/strings'
import { CyclesSection } from './CyclesSection'
import type { Account, Cycle } from './types'

const s = strings.cards
const account: Account = { id: 'acc1', name: 'Visa Test', owner: 'ANA' }
const cycles: Cycle[] = [
  { accountId: 'acc1', closingDate: '2026-03-05', dueDate: '2026-03-15', month: '2026-03' },
  { accountId: 'acc2', closingDate: '2026-01-01', dueDate: null, month: '2026-01' },
  { accountId: 'acc1', closingDate: '2026-02-05', dueDate: null, month: '2026-02' },
]

function setup(list: Cycle[] = cycles, taxes: StatementTaxesMap = {}) {
  const api = {
    addCycles: vi.fn().mockResolvedValue(undefined),
    deleteCycle: vi.fn().mockResolvedValue(undefined),
  }
  const { rerender } = render(<CyclesSection account={account} cycles={list} api={api} taxes={taxes} />)
  return {
    api,
    user: userEvent.setup(),
    rerenderWith: (next: Cycle[]) => rerender(<CyclesSection account={account} cycles={next} api={api} />),
  }
}

type User = ReturnType<typeof userEvent.setup>

async function openList(user: User) {
  await user.click(screen.getByRole('button', { name: s.cyclesHeading }))
}

async function openBulk(user: User) {
  await user.click(screen.getByRole('button', { name: s.loadSeveralHeading }))
}

describe('CyclesSection', () => {
  it('lists the cycles of the account only, newest first, formatted dd/mm/yyyy, after opening the disclosure', async () => {
    const { user } = setup()
    await openList(user)
    const rows = screen.getAllByRole('row').slice(1)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('05/03/2026')
    expect(rows[0]).toHaveTextContent('15/03/2026')
    expect(rows[1]).toHaveTextContent('05/02/2026')
    expect(rows[1]).toHaveTextContent('—')
    expect(screen.queryByText('01/01/2026')).not.toBeInTheDocument()
  })

  it('shows 12 rows and loads 12 more with "Cargar anteriores"', async () => {
    const many: Cycle[] = Array.from({ length: 30 }, (_, i) => ({
      accountId: 'acc1',
      closingDate: `2026-01-${String(i + 1).padStart(2, '0')}`,
      dueDate: null,
      month: '2026-01',
    }))
    const { user } = setup(many)
    await openList(user)
    expect(screen.getAllByRole('row').slice(1)).toHaveLength(12)
    await user.click(screen.getByRole('button', { name: s.loadPrevious }))
    expect(screen.getAllByRole('row').slice(1)).toHaveLength(24)
    await user.click(screen.getByRole('button', { name: s.loadPrevious }))
    expect(screen.getAllByRole('row').slice(1)).toHaveLength(30)
    expect(screen.queryByRole('button', { name: s.loadPrevious })).not.toBeInTheDocument()
  })

  it('there is no single-date form anymore', () => {
    setup()
    expect(screen.queryByLabelText(s.closingLabel)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: s.addCycle })).not.toBeInTheDocument()
  })

  it('bulk: valid lines call addCycles once with all the cycles', async () => {
    const { api, user } = setup()
    await openBulk(user)
    await user.type(await screen.findByLabelText(s.bulkLabel), '05/04/2026 15/04/2026{Enter}05/05/2026')
    await user.click(screen.getByRole('button', { name: s.loadSeveral }))
    await user.click(await screen.findByRole('button', { name: s.save }))
    expect(api.addCycles).toHaveBeenCalledTimes(1)
    expect(api.addCycles).toHaveBeenCalledWith('acc1', [
      { closingDate: '2026-04-05', dueDate: '2026-04-15', month: '2026-04' },
      { closingDate: '2026-05-05', dueDate: null, month: '2026-05' },
    ])
  })

  it('shows a preview with the proposed month instead of saving right away', async () => {
    const { api, user } = setup()
    await openBulk(user)
    await user.type(await screen.findByLabelText(s.bulkLabel), '05/04/2026 15/04/2026')
    await user.click(screen.getByRole('button', { name: s.loadSeveral }))
    expect(api.addCycles).not.toHaveBeenCalled()
    expect(screen.getByText(s.previewHeading(account.name))).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: s.monthAria('05/04/2026') })).toHaveDisplayValue(
      strings.gastos.monthLabel('2026-04'),
    )
  })

  it('saves the cycles with the chosen month', async () => {
    const { api, user } = setup()
    await openBulk(user)
    await user.type(await screen.findByLabelText(s.bulkLabel), '05/04/2026 15/04/2026')
    await user.click(screen.getByRole('button', { name: s.loadSeveral }))
    await user.selectOptions(screen.getByRole('combobox', { name: s.monthAria('05/04/2026') }), '2026-05')
    await user.click(screen.getByRole('button', { name: s.save }))
    expect(api.addCycles).toHaveBeenCalledTimes(1)
    expect(api.addCycles).toHaveBeenCalledWith('acc1', [
      { closingDate: '2026-04-05', dueDate: '2026-04-15', month: '2026-05' },
    ])
    await waitFor(() => expect(screen.queryByText(s.previewHeading(account.name))).not.toBeInTheDocument())
    expect(screen.getByLabelText(s.bulkLabel)).toHaveValue('')
  })

  it('cancel closes the preview without saving and keeps the text', async () => {
    const { api, user } = setup()
    await openBulk(user)
    await user.type(await screen.findByLabelText(s.bulkLabel), '05/04/2026 15/04/2026')
    await user.click(screen.getByRole('button', { name: s.loadSeveral }))
    await user.click(screen.getByRole('button', { name: s.cancel }))
    expect(screen.queryByText(s.previewHeading(account.name))).not.toBeInTheDocument()
    expect(screen.getByLabelText(s.bulkLabel)).toHaveValue('05/04/2026 15/04/2026')
    expect(api.addCycles).not.toHaveBeenCalled()
  })

  it('two rows with the same month show the error and disable save', async () => {
    const { api, user } = setup()
    await openBulk(user)
    await user.type(await screen.findByLabelText(s.bulkLabel), '05/04/2026{Enter}05/05/2026')
    await user.click(screen.getByRole('button', { name: s.loadSeveral }))
    const second = screen.getByRole('combobox', { name: s.monthAria('05/05/2026') })
    await user.selectOptions(second, '2026-04')
    const text = s.cycleMonthErrors.duplicateMonth(strings.gastos.monthLabel('2026-04').toLowerCase())
    expect(screen.getAllByText(text)).toHaveLength(2)
    expect(screen.getByRole('button', { name: s.save })).toBeDisabled()
    await user.selectOptions(second, '2026-05')
    expect(screen.queryByText(text)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: s.save })).toBeEnabled()
    expect(api.addCycles).not.toHaveBeenCalled()
  })

  it('a month out of order shows its error and disables save', async () => {
    const { user } = setup([
      { accountId: 'acc1', closingDate: '2026-03-05', dueDate: null, month: '2026-06' },
      { accountId: 'acc1', closingDate: '2026-05-05', dueDate: null, month: '2026-07' },
    ])
    await openBulk(user)
    await user.type(await screen.findByLabelText(s.bulkLabel), '05/04/2026')
    await user.click(screen.getByRole('button', { name: s.loadSeveral }))
    await user.selectOptions(screen.getByRole('combobox', { name: s.monthAria('05/04/2026') }), '2026-08')
    expect(screen.getByText(s.cycleMonthErrors.monthOrder)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: s.save })).toBeDisabled()
  })

  it('after deleting a closing, loading it again proposes and saves the new month', async () => {
    const both: Cycle[] = [
      { accountId: 'acc1', closingDate: '2026-03-05', dueDate: null, month: '2026-03' },
      { accountId: 'acc1', closingDate: '2026-04-05', dueDate: null, month: '2026-04' },
    ]
    const { api, user, rerenderWith } = setup(both)
    rerenderWith([both[0]])
    await openBulk(user)
    await user.type(await screen.findByLabelText(s.bulkLabel), '05/04/2026')
    await user.click(screen.getByRole('button', { name: s.loadSeveral }))
    const select = screen.getByRole('combobox', { name: s.monthAria('05/04/2026') })
    expect(select).toHaveDisplayValue(strings.gastos.monthLabel('2026-04'))
    await user.selectOptions(select, '2026-05')
    await user.click(screen.getByRole('button', { name: s.save }))
    expect(api.addCycles).toHaveBeenCalledWith('acc1', [{ closingDate: '2026-04-05', dueDate: null, month: '2026-05' }])
  })

  it('a retry that succeeds clears the api error alert', async () => {
    const { api, user } = setup()
    api.addCycles.mockRejectedValueOnce(new Error('boom'))
    await openBulk(user)
    await user.type(await screen.findByLabelText(s.bulkLabel), '05/04/2026')
    await user.click(screen.getByRole('button', { name: s.loadSeveral }))
    await user.click(screen.getByRole('button', { name: s.save }))
    expect(await screen.findByRole('alert')).toHaveTextContent(s.apiError)
    await user.click(screen.getByRole('button', { name: s.save }))
    await waitFor(() => expect(api.addCycles).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  it('cancel clears the api error alert', async () => {
    const { api, user } = setup()
    api.addCycles.mockRejectedValue(new Error('boom'))
    await openBulk(user)
    await user.type(await screen.findByLabelText(s.bulkLabel), '05/04/2026')
    await user.click(screen.getByRole('button', { name: s.loadSeveral }))
    await user.click(screen.getByRole('button', { name: s.save }))
    expect(await screen.findByRole('alert')).toHaveTextContent(s.apiError)
    await user.click(screen.getByRole('button', { name: s.cancel }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('the list shows the month of each stored closing', async () => {
    const { user } = setup()
    await openList(user)
    expect(screen.getByRole('columnheader', { name: s.monthColumn })).toBeInTheDocument()
    const rows = screen.getAllByRole('row').slice(1)
    expect(rows[0]).toHaveTextContent(strings.gastos.monthLabel('2026-03'))
    expect(rows[1]).toHaveTextContent(strings.gastos.monthLabel('2026-02'))
  })

  it('bulk: one invalid line lists the invalid lines and writes nothing', async () => {
    const { api, user } = setup()
    await openBulk(user)
    await user.type(
      await screen.findByLabelText(s.bulkLabel),
      '05/04/2026 15/04/2026{Enter}hola{Enter}31/02/2026',
    )
    await user.click(screen.getByRole('button', { name: s.loadSeveral }))
    const alert = await screen.findByRole('alert')
    expect(within(alert).getByText(new RegExp(`${s.lineLabel(2)}.*${s.cycleErrors.format}`))).toBeInTheDocument()
    expect(within(alert).getByText(new RegExp(`${s.lineLabel(3)}.*${s.cycleErrors.date}`))).toBeInTheDocument()
    expect(api.addCycles).not.toHaveBeenCalled()
  })

  it('bulk: a line that repeats a stored closing date fails the whole batch', async () => {
    const { api, user } = setup()
    await openBulk(user)
    await user.type(await screen.findByLabelText(s.bulkLabel), '05/04/2026{Enter}05/03/2026')
    await user.click(screen.getByRole('button', { name: s.loadSeveral }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(s.cycleErrors.duplicateStored)
    expect(api.addCycles).not.toHaveBeenCalled()
  })

  it('bulk: an api failure shows an error message', async () => {
    const { api, user } = setup()
    api.addCycles.mockRejectedValue(new Error('boom'))
    await openBulk(user)
    await user.type(await screen.findByLabelText(s.bulkLabel), '05/04/2026')
    await user.click(screen.getByRole('button', { name: s.loadSeveral }))
    await user.click(await screen.findByRole('button', { name: s.save }))
    expect(await screen.findByRole('alert')).toHaveTextContent(s.apiError)
  })

  it('delete selected stays disabled with nothing selected', async () => {
    const { user } = setup()
    await openList(user)
    expect(screen.getByRole('button', { name: s.deleteSelected(0) })).toBeDisabled()
  })

  it('warns when a cycle to delete has taxes loaded, and not for one only marked as without taxes', async () => {
    const { user } = setup(cycles, {
      'acc1_2026-03-05': { lines: [{ id: 'l1', kind: 'tax', amount: 100 }], none: false },
      'acc1_2026-02-05': { lines: [], none: true },
    })
    await openList(user)
    await user.click(screen.getByRole('checkbox', { name: s.selectCycleAria('05/03/2026') }))
    await user.click(screen.getByRole('checkbox', { name: s.selectCycleAria('05/02/2026') }))
    await user.click(screen.getByRole('button', { name: s.deleteSelected(2) }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(s.deleteCyclesTaxesWarning('05/03/2026'))
    expect(dialog).not.toHaveTextContent('05/02/2026 tiene')
  })

  it('does not warn about taxes when none of the cycles has them', async () => {
    const { user } = setup()
    await openList(user)
    await user.click(screen.getByRole('checkbox', { name: s.selectCycleAria('05/03/2026') }))
    await user.click(screen.getByRole('button', { name: s.deleteSelected(1) }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).not.toHaveTextContent('impuestos cargados')
  })

  it('deleting selected cycles asks for confirmation and then calls deleteCycle for each', async () => {
    const { api, user } = setup()
    await openList(user)
    await user.click(screen.getByRole('checkbox', { name: s.selectCycleAria('05/03/2026') }))
    await user.click(screen.getByRole('button', { name: s.deleteSelected(1) }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(s.deleteCyclesTitle(1))
    expect(api.deleteCycle).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: s.delete }))
    await waitFor(() => expect(api.deleteCycle).toHaveBeenCalledTimes(1))
    expect(api.deleteCycle).toHaveBeenCalledWith('acc1', '2026-03-05')
  })

  it('select-all selects every shown row and deletes them all', async () => {
    const { api, user } = setup()
    await openList(user)
    await user.click(screen.getByRole('checkbox', { name: s.selectAllCycles }))
    await user.click(screen.getByRole('button', { name: s.deleteSelected(2) }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: s.delete }))
    await waitFor(() => expect(api.deleteCycle).toHaveBeenCalledTimes(2))
    expect(api.deleteCycle).toHaveBeenCalledWith('acc1', '2026-03-05')
    expect(api.deleteCycle).toHaveBeenCalledWith('acc1', '2026-02-05')
  })

  it('cancelling the confirmation deletes nothing', async () => {
    const { api, user } = setup()
    await openList(user)
    await user.click(screen.getByRole('checkbox', { name: s.selectCycleAria('05/03/2026') }))
    await user.click(screen.getByRole('button', { name: s.deleteSelected(1) }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: s.cancel }))
    expect(api.deleteCycle).not.toHaveBeenCalled()
  })

  it('a failing delete shows the api error', async () => {
    const { api, user } = setup()
    api.deleteCycle.mockRejectedValue(new Error('boom'))
    await openList(user)
    await user.click(screen.getByRole('checkbox', { name: s.selectCycleAria('05/02/2026') }))
    await user.click(screen.getByRole('button', { name: s.deleteSelected(1) }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: s.delete }))
    expect(await screen.findByRole('alert')).toHaveTextContent(s.apiError)
  })
})

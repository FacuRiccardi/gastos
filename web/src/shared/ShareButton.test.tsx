import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Expense } from '@/lib/expense'
import { strings } from '@/strings'
import { ShareButton } from './ShareButton'
import type { Person, Sharing, SharingApi } from './types'

const expense = (over: Partial<Expense> = {}): Expense => ({
  id: 'e1',
  month: '2026-03',
  purchaseDate: new Date('2026-03-15T15:00:00Z'),
  receivedAt: new Date('2026-03-15T15:00:00Z'),
  merchant: 'SUPER',
  amount: 30000,
  currency: 'ARS',
  cardLast4: '1234',
  cardType: 'credit',
  cardHolder: 'JUAN',
  status: 'approved',
  ...over,
})

const ana: Person = { id: 'pa', name: 'Ana' }

function setup(over: Partial<Expense> = {}, people: Person[] = [ana], api: Partial<SharingApi> = {}) {
  const sharing: Sharing = {
    people,
    api: {
      createPerson: vi.fn().mockResolvedValue('pc'),
      setShare: vi.fn().mockResolvedValue(undefined),
      ...api,
    },
  }
  const e = expense(over)
  render(<ShareButton expense={e} sharing={sharing} />)
  return { e, api: sharing.api }
}

const open = () => userEvent.click(screen.getByRole('button', { name: strings.shared.shareAria('SUPER') }))
const percent = () => screen.getByRole('textbox', { name: strings.shared.percent })
const save = () => screen.getByRole('button', { name: strings.shared.save })
const pickAna = async () => {
  await userEvent.click(screen.getByRole('combobox', { name: strings.shared.person }))
  await userEvent.click(await screen.findByRole('option', { name: 'Ana' }))
}

describe('ShareButton', () => {
  it('mounts no dialog until the first click', () => {
    setup()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens the dialog of an unshared purchase at 50% with its amount and no Remove button', async () => {
    setup()
    expect(screen.getByRole('button', { name: strings.shared.shareAria('SUPER') })).toHaveAttribute('aria-pressed', 'false')
    await open()
    expect(await screen.findByRole('dialog', { name: strings.shared.title })).toBeInTheDocument()
    expect(percent()).toHaveValue('50')
    expect(screen.getByText('= $ 15.000,00')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: strings.shared.remove })).not.toBeInTheDocument()
  })

  it('saves the chosen person and percent, then closes', async () => {
    const { e, api } = setup()
    await open()
    await pickAna()
    await userEvent.click(save())
    expect(api.setShare).toHaveBeenCalledWith(e, { personId: 'pa', percent: 50 })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('adds a new person and leaves it chosen', async () => {
    const { e, api } = setup()
    await open()
    await userEvent.click(await screen.findByRole('button', { name: strings.shared.addPerson }))
    await userEvent.type(screen.getByRole('textbox', { name: strings.shared.newPersonAria }), 'Cuñada')
    await userEvent.click(screen.getByRole('button', { name: strings.shared.confirmPerson }))
    expect(api.createPerson).toHaveBeenCalledWith('Cuñada')
    await waitFor(() => expect(save()).toBeEnabled())
    await userEvent.click(save())
    expect(api.setShare).toHaveBeenCalledWith(e, { personId: 'pc', percent: 50 })
  })

  it.each(['0', '101', '12,5', ''])('disables Save when the percent is %j', async (value) => {
    setup()
    await open()
    await pickAna()
    expect(save()).toBeEnabled()
    await userEvent.clear(percent())
    if (value) await userEvent.type(percent(), value)
    expect(save()).toBeDisabled()
  })

  it('disables Save until a person is chosen', async () => {
    setup()
    await open()
    expect(save()).toBeDisabled()
  })

  it('opens an already shared purchase at its percent, and Remove unshares it', async () => {
    const { e, api } = setup({ share: { personId: 'pa', percent: 30 } })
    expect(screen.getByRole('button', { name: strings.shared.shareAria('SUPER') })).toHaveAttribute('aria-pressed', 'true')
    await open()
    expect(percent()).toHaveValue('30')
    await userEvent.click(screen.getByRole('button', { name: strings.shared.remove }))
    expect(api.setShare).toHaveBeenCalledWith(e, null)
  })

  it('keeps the dialog open with an error when saving fails, and disables Save while saving', async () => {
    let reject!: (reason: Error) => void
    const setShare = vi.fn().mockReturnValue(new Promise<void>((_, r) => (reject = r)))
    setup({}, [ana], { setShare })
    await open()
    await pickAna()
    await userEvent.click(save())
    expect(save()).toBeDisabled()
    reject(new Error('boom'))
    expect(await screen.findByText(strings.shared.saveError)).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(save()).toBeEnabled()
  })

  it('goes straight to the new person field when nobody is loaded yet', async () => {
    setup({}, [])
    await open()
    expect(await screen.findByRole('textbox', { name: strings.shared.newPersonAria })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: strings.shared.person })).not.toBeInTheDocument()
  })
})

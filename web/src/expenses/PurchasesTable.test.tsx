import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Expense } from '@/lib/expense'
import { strings } from '@/strings'
import { PurchasesTable } from './PurchasesTable'

let n = 0
const expense = (over: Partial<Expense> = {}): Expense => ({
  id: `m${++n}`,
  purchaseDate: new Date('2026-03-15T03:00:00Z'),
  receivedAt: new Date('2026-03-15T18:30:00Z'),
  month: '2026-03',
  merchant: `COMERCIO ${n}`,
  amount: 100,
  currency: 'ARS',
  cardLast4: '1234',
  cardType: 'credit',
  cardHolder: 'JUAN',
  status: 'approved',
  ...over,
})

describe('PurchasesTable', () => {
  it('shows the Buenos Aires date, the merchant and the formatted amount', () => {
    render(<PurchasesTable expenses={[expense({ merchant: 'RECARGAS EJEMPLO', amount: 12500 })]} />)
    const row = screen.getByText('RECARGAS EJEMPLO').closest('tr') as HTMLElement
    expect(within(row).getByText('15/03/2026')).toBeInTheDocument()
    expect(row).toHaveTextContent('12.500,00')
  })

  it('shows a Rejected badge only on rejected rows', () => {
    render(
      <PurchasesTable
        expenses={[expense({ merchant: 'APROBADA', amount: 100 }), expense({ merchant: 'RECHAZADA', amount: 0, status: 'rejected' })]}
      />,
    )
    const rejectedRow = screen.getByText('RECHAZADA').closest('tr') as HTMLElement
    const approvedRow = screen.getByText('APROBADA').closest('tr') as HTMLElement
    expect(within(rejectedRow).getByText(strings.expenses.rejected)).toBeInTheDocument()
    expect(within(approvedRow).queryByText(strings.expenses.rejected)).not.toBeInTheDocument()
  })

  it('shows a Reversed badge and greys the row only on reversed rows', () => {
    render(<PurchasesTable expenses={[expense({ merchant: 'APROBADA' }), expense({ merchant: 'REVERTIDA', status: 'reversed' })]} />)
    const reversedRow = screen.getByText('REVERTIDA').closest('tr') as HTMLElement
    const approvedRow = screen.getByText('APROBADA').closest('tr') as HTMLElement
    expect(within(reversedRow).getByText('Revertida')).toBeInTheDocument()
    expect(reversedRow).toHaveClass('text-muted-foreground')
    expect(within(approvedRow).queryByText('Revertida')).not.toBeInTheDocument()
  })

  it('shows the installment badge next to the merchant, only on installment rows', () => {
    render(
      <PurchasesTable
        expenses={[
          expense({ merchant: 'EN CUOTAS', installment: { plan: 'p1', number: 3, of: 12 } }),
          expense({ merchant: 'CONTADO', installment: null }),
          expense({ merchant: 'SIN CAMPO' }),
        ]}
      />,
    )
    const row = screen.getByText('EN CUOTAS').closest('tr') as HTMLElement
    expect(within(row).getByText('cuota 3/12')).toBeInTheDocument()
    expect(screen.getByText('CONTADO').closest('tr')).not.toHaveTextContent('cuota')
    expect(screen.getByText('SIN CAMPO').closest('tr')).not.toHaveTextContent('cuota')
  })

  it('gives a reversed purchase no share button', () => {
    const sharing = { people: [{ id: 'pa', name: 'Cuñada' }], api: { createPerson: vi.fn(), setShare: vi.fn() } }
    render(<PurchasesTable sharing={sharing} expenses={[expense({ merchant: 'REVERTIDA', status: 'reversed' })]} />)
    expect(screen.queryByRole('button', { name: strings.shared.shareAria('REVERTIDA') })).not.toBeInTheDocument()
  })

  it('shows a card column only when given a card label', () => {
    const { unmount } = render(<PurchasesTable expenses={[expense({ merchant: 'CON TARJETA' })]} cardOf={() => '····1234 · Visa'} />)
    expect(screen.getByRole('columnheader', { name: strings.expenses.columns.card })).toBeInTheDocument()
    expect(screen.getByText('CON TARJETA').closest('tr')).toHaveTextContent('····1234 · Visa')
    unmount()
    render(<PurchasesTable expenses={[expense()]} />)
    expect(screen.queryByRole('columnheader', { name: strings.expenses.columns.card })).not.toBeInTheDocument()
  })

  it('formats a zero amount', () => {
    render(<PurchasesTable expenses={[expense({ merchant: 'CERO', amount: 0, status: 'rejected' })]} />)
    expect(screen.getByText('CERO').closest('tr')).toHaveTextContent('0,00')
  })
})

describe('PurchasesTable sharing', () => {
  const sharing = { people: [{ id: 'pa', name: 'Cuñada' }], api: { createPerson: vi.fn(), setShare: vi.fn() } }

  it('shows the share summary and a pressed button on a shared purchase, an unpressed one on the rest', () => {
    render(
      <PurchasesTable
        sharing={sharing}
        expenses={[expense({ merchant: 'COMPARTIDA', share: { personId: 'pa', percent: 50 } }), expense({ merchant: 'PROPIA' })]}
      />,
    )
    const shared = screen.getByText('COMPARTIDA').closest('tr') as HTMLElement
    expect(within(shared).getByText('50% · Cuñada')).toBeInTheDocument()
    expect(within(shared).getByRole('button', { name: strings.shared.shareAria('COMPARTIDA') })).toHaveAttribute('aria-pressed', 'true')
    const own = screen.getByText('PROPIA').closest('tr') as HTMLElement
    expect(within(own).getByRole('button', { name: strings.shared.shareAria('PROPIA') })).toHaveAttribute('aria-pressed', 'false')
    expect(own).not.toHaveTextContent('%')
  })

  it('names a person that is not loaded as unknown', () => {
    render(<PurchasesTable sharing={sharing} expenses={[expense({ share: { personId: 'zz', percent: 20 } })]} />)
    expect(screen.getByText(`20% · ${strings.shared.unknownPerson}`)).toBeInTheDocument()
  })

  it('gives a rejected purchase no button', () => {
    render(<PurchasesTable sharing={sharing} expenses={[expense({ merchant: 'RECHAZADA', amount: 0, status: 'rejected' })]} />)
    expect(screen.queryByRole('button', { name: strings.shared.shareAria('RECHAZADA') })).not.toBeInTheDocument()
  })

  it('has no button without sharing', () => {
    render(<PurchasesTable expenses={[expense({ merchant: 'SIN' })]} />)
    expect(screen.queryByRole('button', { name: strings.shared.shareAria('SIN') })).not.toBeInTheDocument()
  })
})

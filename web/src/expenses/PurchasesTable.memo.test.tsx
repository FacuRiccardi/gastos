import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Category } from '@/categories/types'
import type { Expense } from '@/lib/expense'
import { PurchasesTable } from './PurchasesTable'

const pickerRenders = vi.hoisted(() => ({ count: 0 }))
vi.mock('@/categories/CategoryPicker', () => ({
  CategoryPicker: () => {
    pickerRenders.count++
    return null
  },
}))

const expense = (id: string): Expense => ({
  id,
  month: '2026-11',
  purchaseDate: new Date('2026-11-15T15:00:00Z'),
  receivedAt: new Date('2026-11-15T15:00:00Z'),
  merchant: id,
  amount: 100,
  currency: 'ARS',
  cardLast4: '1234',
  cardType: 'credit',
  cardHolder: 'JUAN',
  status: 'approved',
  categoryId: null,
})

describe('PurchasesTable rows', () => {
  it('renders only the rows that are new or changed', () => {
    const categories: Category[] = []
    const onCategoryChange = () => {}
    const cardOf = () => '····1234'
    const first = [expense('a'), expense('b'), expense('c')]
    const props = { categories, onCategoryChange, cardOf }
    const { rerender } = render(<PurchasesTable expenses={first} {...props} />)
    pickerRenders.count = 0

    rerender(<PurchasesTable expenses={[...first, expense('d')]} {...props} />)
    expect(pickerRenders.count).toBe(1)

    pickerRenders.count = 0
    rerender(<PurchasesTable expenses={[{ ...first[0], categoryId: 'x' }, first[1], first[2], expense('d')]} {...props} />)
    expect(pickerRenders.count).toBe(2)
  })
})

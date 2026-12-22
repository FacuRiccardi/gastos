import { describe, expect, it } from 'vitest'
import type { Expense } from '../lib/expense'
import type { Plan } from '../installments/types'
import { createFakeBackend } from './fakeBackend'
import type { MonthData, UncategorizedItem } from './types'

const expense = (id: string, month: string, merchant: string, categoryId: string | null = null): Expense => ({
  id,
  month,
  purchaseDate: new Date(`${month}-10T03:00:00Z`),
  receivedAt: new Date(`${month}-10T03:00:00Z`),
  merchant,
  amount: 100,
  currency: 'ARS',
  cardLast4: '1234',
  cardType: 'credit',
  cardHolder: 'ANA',
  status: 'approved',
  installment: null,
  categoryId,
  share: null,
})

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

const item = (id: string, monthId: string, merchant: string): UncategorizedItem => ({
  id,
  month: monthId,
  merchant,
  amount: 100,
  currency: 'ARS',
  purchaseDate: new Date(`${monthId}-10T03:00:00Z`),
  cardLast4: '1234',
  cardType: 'credit',
  cardHolder: 'ANA',
})

const seeded = () =>
  createFakeBackend({
    config: {
      categories: [
        { id: 'c1', name: 'Comida', color: '#111111', archived: false },
        { id: 'c2', name: 'Super', color: '#222222', archived: false },
      ],
      merchants: [
        { key: 'cafe', merchant: 'CAFE', categoryId: 'c1' },
        { key: 'kiosco', merchant: 'KIOSCO', categoryId: 'c1' },
        { key: 'mercado', merchant: 'MERCADO', categoryId: 'c2' },
      ],
    },
    months: [
      month('2026-09', { expenses: [expense('p0', '2026-09', 'SHOP 1')], rate: 900, cap: 400 }),
      month('2026-10', {
        expenses: [expense('p1', '2026-10', 'SHOP 1'), expense('p2', '2026-10', 'CAFE', 'c1')],
        rate: 1000,
        rateInherited: true,
        cap: 500,
        fixed: { t1: 50 },
      }),
    ],
    uncategorized: [item('p0', '2026-09', 'SHOP 1'), item('p1', '2026-10', 'SHOP 1')],
  })

const categoryOf = async (backend: ReturnType<typeof seeded>, monthId: string, id: string) =>
  (await backend.readMonth(monthId))?.expenses.find((e) => e.id === id)?.categoryId

describe('fake backend', () => {
  it('records one read per document', async () => {
    const backend = seeded()
    await backend.readConfig()
    await backend.readMonth('2026-10')
    await backend.readMonth('2030-01')
    await backend.readUncategorized()
    expect(backend.reads).toEqual(['config', 'config', 'config', 'config', 'config', 'config', 'config', 'config', 'month:2026-10', 'month:2030-01', 'uncategorized'])
  })

  it('reads an empty database as empty lists', async () => {
    const backend = createFakeBackend()
    expect(await backend.readConfig()).toEqual({
      cards: { accounts: [], cards: [], cycles: [] },
      seenCards: [],
      categories: [],
      fixedTypes: [],
      merchants: [],
      people: [],
      months: [],
      plans: [],
      statementTaxes: {},
    })
    expect(await backend.readMonth('2026-10')).toBeNull()
    expect(await backend.readUncategorized()).toEqual([])
  })

  it('reads back what it was seeded with', async () => {
    const backend = seeded()
    const config = await backend.readConfig()
    expect(config.months).toEqual(['2026-09', '2026-10'])
    expect(config.categories.map((c) => c.id)).toEqual(['c1', 'c2'])
    const october = await backend.readMonth('2026-10')
    expect(october).toEqual(
      month('2026-10', {
        expenses: [expense('p2', '2026-10', 'CAFE', 'c1'), expense('p1', '2026-10', 'SHOP 1')],
        rate: 1000,
        rateInherited: true,
        cap: 500,
        fixed: { t1: 50 },
      }),
    )
    expect((await backend.readUncategorized()).map((i) => i.id)).toEqual(['p1', 'p0'])
  })

  it('setExpenseCategory with a category writes the edit and takes the purchase off the list', async () => {
    const backend = seeded()
    await backend.setExpenseCategory({ month: '2026-10', id: 'p1' }, 'c2', null)
    expect(await categoryOf(backend, '2026-10', 'p1')).toBe('c2')
    expect((await backend.readUncategorized()).map((i) => i.id)).toEqual(['p0'])
  })

  it('setExpenseCategory with null clears the edit and lists the purchase when asked', async () => {
    const backend = seeded()
    await backend.setExpenseCategory({ month: '2026-10', id: 'p2' }, null, item('p2', '2026-10', 'CAFE'))
    expect(await categoryOf(backend, '2026-10', 'p2')).toBeNull()
    expect((await backend.readUncategorized()).map((i) => i.id)).toEqual(['p2', 'p1', 'p0'])
  })

  it('setExpenseCategory with null and nothing to list leaves the list alone', async () => {
    const backend = seeded()
    await backend.setExpenseCategory({ month: '2026-10', id: 'p2' }, null, null)
    expect(await categoryOf(backend, '2026-10', 'p2')).toBeNull()
    expect((await backend.readUncategorized()).map((i) => i.id)).toEqual(['p1', 'p0'])
  })

  it('setExpenseShare writes and clears the share and keeps the category', async () => {
    const backend = seeded()
    await backend.setExpenseShare({ month: '2026-10', id: 'p2' }, { personId: 'x', percent: 40 })
    const shared = (await backend.readMonth('2026-10'))?.expenses.find((e) => e.id === 'p2')
    expect(shared?.share).toEqual({ personId: 'x', percent: 40 })
    expect(shared?.categoryId).toBe('c1')
    await backend.setExpenseShare({ month: '2026-10', id: 'p2' }, null)
    const cleared = (await backend.readMonth('2026-10'))?.expenses.find((e) => e.id === 'p2')
    expect(cleared?.share).toBeNull()
    expect(cleared?.categoryId).toBe('c1')
  })

  it('a seeded share is read back, and createPerson adds to the people', async () => {
    const backend = createFakeBackend({
      config: { people: [{ id: 'a', name: 'Ana' }] },
      months: [month('2026-10', { expenses: [{ ...expense('p1', '2026-10', 'SHOP 1'), share: { personId: 'a', percent: 50 } }] })],
    })
    expect((await backend.readMonth('2026-10'))?.expenses[0].share).toEqual({ personId: 'a', percent: 50 })
    const id = await backend.createPerson('Zoe')
    expect((await backend.readConfig()).people).toEqual([
      { id: 'a', name: 'Ana' },
      { id, name: 'Zoe' },
    ])
  })

  it('categorizeMerchant remembers the merchant and categorizes every purchase across months', async () => {
    const backend = seeded()
    await backend.categorizeMerchant('Shop 1', 'c2', [
      { month: '2026-09', id: 'p0' },
      { month: '2026-10', id: 'p1' },
    ])
    expect(await categoryOf(backend, '2026-09', 'p0')).toBe('c2')
    expect(await categoryOf(backend, '2026-10', 'p1')).toBe('c2')
    expect(await backend.readUncategorized()).toEqual([])
    expect((await backend.readConfig()).merchants).toContainEqual({ key: 'shop', merchant: 'Shop 1', categoryId: 'c2' })
  })

  describe('setPlanEdit', () => {
    const plan: Plan = {
      id: 'pl',
      merchant: 'TIENDA',
      total: 300,
      currency: 'ARS',
      count: 3,
      cardLast4: '1234',
      cardType: 'credit',
      cardHolder: 'ANA',
      firstDate: '2026-09-10',
      created: 2,
      status: 'active',
      categoryId: null,
      share: null,
    }
    const cuota = (k: number, monthId: string): Expense => ({ ...expense(`pl_${k}`, monthId, 'TIENDA'), installment: { plan: 'pl', number: k, of: 3 } })
    const refs = [
      { month: '2026-09', id: 'pl_1' },
      { month: '2026-10', id: 'pl_2' },
    ]
    const withPlan = () =>
      createFakeBackend({
        config: { plans: [plan] },
        months: [
          month('2026-09', { expenses: [cuota(1, '2026-09'), expense('p0', '2026-09', 'TIENDA')] }),
          month('2026-10', { expenses: [cuota(2, '2026-10')] }),
        ],
        uncategorized: [item('pl_1', '2026-09', 'TIENDA'), item('pl_2', '2026-10', 'TIENDA'), item('p0', '2026-09', 'TIENDA')],
      })
    const edits = async (backend: ReturnType<typeof withPlan>) =>
      [...((await backend.readMonth('2026-09'))?.expenses ?? []), ...((await backend.readMonth('2026-10'))?.expenses ?? [])]
        .map((e) => [e.id, e.categoryId, e.share])
        .sort()

    it('reads the seeded plan back', async () => {
      expect((await withPlan().readConfig()).plans).toEqual([plan])
    })

    it('with a category writes the plan and every ref and takes the refs off the list', async () => {
      const backend = withPlan()
      await backend.setPlanEdit('pl', { category: 'c2' }, refs)
      expect((await backend.readConfig()).plans[0].categoryId).toBe('c2')
      expect(await edits(backend)).toEqual([
        ['p0', null, null],
        ['pl_1', 'c2', null],
        ['pl_2', 'c2', null],
      ])
      expect((await backend.readUncategorized()).map((i) => i.id)).toEqual(['p0'])
    })

    it('with merchant memory also remembers the merchant and categorizes the extra refs', async () => {
      const backend = withPlan()
      await backend.setPlanEdit('pl', { category: 'c2' }, refs, { rememberMerchant: 'TIENDA', extraRefs: [{ month: '2026-09', id: 'p0' }] })
      expect(await edits(backend)).toEqual([
        ['p0', 'c2', null],
        ['pl_1', 'c2', null],
        ['pl_2', 'c2', null],
      ])
      expect(await backend.readUncategorized()).toEqual([])
      expect((await backend.readConfig()).merchants).toContainEqual({ key: 'tienda', merchant: 'TIENDA', categoryId: 'c2' })
    })

    it('with a null category clears the plan and the refs and lists what it is given', async () => {
      const backend = withPlan()
      await backend.setPlanEdit('pl', { category: 'c2' }, refs)
      await backend.setPlanEdit('pl', { category: null }, refs, { listAsUncategorized: [item('pl_2', '2026-10', 'TIENDA')] })
      expect((await backend.readConfig()).plans[0].categoryId).toBeNull()
      expect(await edits(backend)).toEqual([
        ['p0', null, null],
        ['pl_1', null, null],
        ['pl_2', null, null],
      ])
      expect((await backend.readUncategorized()).map((i) => i.id)).toEqual(['pl_2', 'p0'])
    })

    it('writes and clears the share of the plan and every ref, keeping the category', async () => {
      const backend = withPlan()
      const share = { personId: 'x', percent: 50 }
      await backend.setPlanEdit('pl', { category: 'c1' }, refs)
      await backend.setPlanEdit('pl', { share }, refs)
      expect((await backend.readConfig()).plans[0]).toMatchObject({ categoryId: 'c1', share })
      expect(await edits(backend)).toEqual([
        ['p0', null, null],
        ['pl_1', 'c1', share],
        ['pl_2', 'c1', share],
      ])
      await backend.setPlanEdit('pl', { share: null }, refs)
      expect((await backend.readConfig()).plans[0]).toMatchObject({ categoryId: 'c1', share: null })
      expect((await edits(backend)).map((e) => e[2])).toEqual([null, null, null])
    })

    it('works before config/installments exists and fails when a ref month is missing', async () => {
      const backend = seeded()
      await backend.setPlanEdit('pl', { category: 'c1' }, [])
      expect((await backend.readConfig()).plans).toEqual([])
      await expect(backend.setPlanEdit('pl', { category: 'c1' }, [{ month: '2030-01', id: 'pl_1' }])).rejects.toThrow()
    })
  })

  it('setCategoryArchived archives and drops the given merchant keys', async () => {
    const backend = seeded()
    await backend.setCategoryArchived('c1', true, ['cafe', 'kiosco'])
    const config = await backend.readConfig()
    expect(config.categories.find((c) => c.id === 'c1')?.archived).toBe(true)
    expect(config.merchants.map((m) => m.key)).toEqual(['mercado'])
    await backend.setCategoryArchived('c1', false, [])
    expect((await backend.readConfig()).categories.find((c) => c.id === 'c1')).toEqual({ id: 'c1', name: 'Comida', color: '#111111', archived: false })
  })

  it('creates and updates categories, keeping the others', async () => {
    const backend = seeded()
    const id = await backend.createCategory({ name: 'Auto', color: '#333333' })
    await backend.updateCategory('c2', { name: 'Supermercado', color: '#444444' })
    expect((await backend.readConfig()).categories).toEqual([
      { id, name: 'Auto', color: '#333333', archived: false },
      { id: 'c1', name: 'Comida', color: '#111111', archived: false },
      { id: 'c2', name: 'Supermercado', color: '#444444', archived: false },
    ])
  })

  it('rememberMerchant stores by merchant key and ignores names with no key', async () => {
    const backend = seeded()
    await backend.rememberMerchant('Café', 'c2')
    await backend.rememberMerchant('P47A11', 'c2')
    expect((await backend.readConfig()).merchants).toEqual([
      { key: 'cafe', merchant: 'Café', categoryId: 'c2' },
      { key: 'kiosco', merchant: 'KIOSCO', categoryId: 'c1' },
      { key: 'mercado', merchant: 'MERCADO', categoryId: 'c2' },
    ])
  })

  it('adds, renames and disables fixed types', async () => {
    const backend = seeded()
    const id = await backend.addFixedType('Luz')
    await backend.renameFixedType(id, 'Electricidad')
    await backend.setFixedTypeDisabled(id, true)
    expect((await backend.readConfig()).fixedTypes).toEqual([{ id, name: 'Electricidad', disabled: true }])
  })

  it('setFixed writes and clears one amount of an existing month', async () => {
    const backend = seeded()
    await backend.setFixed('2026-10', 't2', 70)
    expect((await backend.readMonth('2026-10'))?.fixed).toEqual({ t1: 50, t2: 70 })
    await backend.setFixed('2026-10', 't1', null)
    expect((await backend.readMonth('2026-10'))?.fixed).toEqual({ t2: 70 })
  })

  it('addEntry and removeEntry write into the month of the entry', async () => {
    const backend = seeded()
    const id = await backend.addEntry('incomes', { amount: 10, currency: 'USD', date: '2026-10-05', owner: 'ANA' })
    const saved = { id, amount: 10, currency: 'USD' as const, date: '2026-10-05', owner: 'ANA' }
    expect((await backend.readMonth('2026-10'))?.incomes).toEqual([saved])
    await backend.addEntry('savings', { amount: 5, currency: 'ARS', date: '2026-10-06' })
    await backend.removeEntry('incomes', saved)
    const october = await backend.readMonth('2026-10')
    expect(october?.incomes).toEqual([])
    expect(october?.savings).toEqual([expect.objectContaining({ amount: 5, currency: 'ARS', date: '2026-10-06' })])
  })

  it('a month write creates the missing month inheriting from the latest earlier month', async () => {
    const backend = seeded()
    await backend.addEntry('savings', { amount: 5, currency: 'ARS', date: '2026-12-01' })
    const december = await backend.readMonth('2026-12')
    expect(december).toMatchObject({ rate: 1000, rateInherited: true, cap: 500, capInherited: true, fixed: {}, incomes: [], expenses: [] })
    expect(december?.savings).toHaveLength(1)
    expect((await backend.readConfig()).months).toEqual(['2026-09', '2026-10', '2026-12'])
    // A month in between inherits from the one right before it.
    await backend.setFixed('2026-08', 't1', 1)
    expect(await backend.readMonth('2026-08')).toMatchObject({ rate: null, rateInherited: false, cap: null, capInherited: false, fixed: { t1: 1 } })
  })

  it('setRate and setCap clear their inherited mark, and setCap(null) leaves no cap', async () => {
    const backend = seeded()
    await backend.setRate('2026-11', 1200)
    expect(await backend.readMonth('2026-11')).toMatchObject({ rate: 1200, rateInherited: false, cap: 500, capInherited: true })
    await backend.setCap('2026-11', null)
    expect(await backend.readMonth('2026-11')).toMatchObject({ rate: 1200, rateInherited: false, cap: null, capInherited: false })
    await backend.setCap('2026-10', 800)
    expect(await backend.readMonth('2026-10')).toMatchObject({ rate: 1000, rateInherited: true, cap: 800, capInherited: false })
  })

  it('addCycles stores the month', async () => {
    const backend = createFakeBackend({})
    const a = await backend.cards.createAccount({ name: 'Visa', owner: 'ANA' })
    await backend.cards.addCycles(a, [{ closingDate: '2026-10-01', dueDate: null, month: '2026-09' }])
    expect((await backend.readConfig()).cards.cycles).toEqual([{ accountId: a, closingDate: '2026-10-01', dueDate: null, month: '2026-09' }])
  })

  it('cards: accounts, cards and cycles, and deleting an account takes its cards and cycles', async () => {
    const backend = createFakeBackend({
      config: { seenCards: [{ last4: '9999', type: 'debit', holder: 'ANA', lastSeen: '2026-10-01' }] },
    })
    const a1 = await backend.cards.createAccount({ name: 'Visa', owner: 'ANA' })
    const a2 = await backend.cards.createAccount({ name: 'Master', owner: 'BETO' })
    await backend.cards.updateAccount(a1, { name: 'Visa Oro', owner: 'ANA' })
    await backend.cards.saveCard({ last4: '1234', type: 'credit', holder: 'ANA', accountId: a1 })
    await backend.cards.saveCard({ last4: '5678', type: 'credit', holder: 'BETO', accountId: a2 })
    await backend.cards.saveCard({ last4: '4321', type: 'debit', holder: 'ANA', accountId: a2 })
    await backend.cards.addCycles(a1, [{ closingDate: '2026-10-23', dueDate: '2026-11-03', month: '2026-10' }])
    await backend.cards.addCycles(a2, [
      { closingDate: '2026-10-20', dueDate: null, month: '2026-10' },
      { closingDate: '2026-11-20', dueDate: null, month: '2026-11' },
    ])
    await backend.cards.removeCard({ last4: '4321', type: 'debit' })
    await backend.cards.deleteCycle(a2, '2026-11-20')
    await backend.cards.deleteAccount(a1)
    const config = await backend.readConfig()
    expect(config.cards).toEqual({
      accounts: [{ id: a2, name: 'Master', owner: 'BETO' }],
      cards: [{ last4: '5678', type: 'credit', holder: 'BETO', accountId: a2 }],
      cycles: [{ accountId: a2, closingDate: '2026-10-20', dueDate: null, month: '2026-10' }],
    })
    expect(config.seenCards).toEqual([{ last4: '9999', type: 'debit', holder: 'ANA', lastSeen: '2026-10-01' }])
  })
})

describe('fake backend statement taxes', () => {
  it('adds and removes lines and sets and clears the mark', async () => {
    const backend = createFakeBackend()
    const id = await backend.addTaxLine('a1_2026-11-27', { kind: 'tax', amount: 12000, note: 'Sellos' })
    await backend.addTaxLine('a1_2026-11-27', { kind: 'refund', amount: 3000 })
    await backend.setNoTaxes('a2_2026-11-30', true)
    let taxes = (await backend.readConfig()).statementTaxes
    expect(taxes['a1_2026-11-27'].lines).toHaveLength(2)
    expect(taxes['a1_2026-11-27'].lines.find((l) => l.id === id)).toEqual({ id, kind: 'tax', amount: 12000, note: 'Sellos' })
    expect(taxes['a2_2026-11-30']).toEqual({ lines: [], none: true })
    await backend.removeTaxLine('a1_2026-11-27', id)
    await backend.setNoTaxes('a2_2026-11-30', false)
    taxes = (await backend.readConfig()).statementTaxes
    expect(taxes['a1_2026-11-27'].lines.map((l) => l.kind)).toEqual(['refund'])
    expect(taxes['a2_2026-11-30']).toEqual({ lines: [], none: false })
  })
})

describe('fake backend statement tax order', () => {
  it('reads the lines back in the order they were added', async () => {
    const backend = createFakeBackend()
    const amounts = [5, 4, 3, 2, 1, 6, 7]
    for (const amount of amounts) await backend.addTaxLine('a1_2026-11-27', { kind: 'tax', amount })
    expect((await backend.readConfig()).statementTaxes['a1_2026-11-27'].lines.map((l) => l.amount)).toEqual(amounts)
  })
})

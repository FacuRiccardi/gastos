import { describe, expect, it } from 'vitest'
import type { Plan } from '../installments/types'
import type { Expense } from '../lib/expense'
import { DataStore } from './dataStore'
import { createFakeBackend } from './fakeBackend'
import { uncategorizedToExpense } from './monthDoc'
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
  categoryId,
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
      people: [{ id: 'pa', name: 'Ana' }],
      merchants: [
        { key: 'cafe', merchant: 'CAFE', categoryId: 'c1' },
        { key: 'kiosco', merchant: 'KIOSCO', categoryId: 'c1' },
        { key: 'mercado', merchant: 'MERCADO', categoryId: 'c2' },
      ],
    },
    months: [
      month('2026-09', { expenses: [expense('p0', '2026-09', 'SHOP 1')], rate: 900, cap: 400 }),
      month('2026-10', {
        expenses: [expense('p1', '2026-10', 'SHOP 1'), expense('p2', '2026-10', 'CAFE', 'c1'), expense('p3', '2026-10', 'OTRO')],
        rate: 1000,
        cap: 500,
      }),
    ],
    uncategorized: [item('p0', '2026-09', 'SHOP 1'), item('p1', '2026-10', 'SHOP 1'), item('p3', '2026-10', 'OTRO')],
  })

const monthOf = (store: DataStore, id: string) => store.getState().months.get(id)?.data ?? null
const categoryIn = (store: DataStore, monthId: string, id: string) => monthOf(store, monthId)?.expenses.find((e) => e.id === id)?.categoryId
const listed = (store: DataStore) => store.getState().uncategorized.data?.map((i) => i.id)

describe('DataStore', () => {
  it('ensureMonths reads each month once, even when asked twice or concurrently', async () => {
    const backend = seeded()
    const store = new DataStore(backend)
    await Promise.all([store.ensureMonths(['2026-09', '2026-10']), store.ensureMonths(['2026-10'])])
    await store.ensureMonths(['2026-09', '2026-10'])
    expect(backend.reads).toEqual(['month:2026-09', 'month:2026-10'])
    expect(monthOf(store, '2026-10')?.rate).toBe(1000)
    expect(store.getState().months.get('2026-09')?.status).toBe('ready')
  })

  it("ensureMonths('all') reads every month of config.months", async () => {
    const backend = seeded()
    const store = new DataStore(backend)
    await store.ensureMonths('all')
    expect(backend.reads.filter((r) => r.startsWith('month:'))).toEqual(['month:2026-09', 'month:2026-10'])
    expect([...store.getState().months.keys()]).toEqual(['2026-09', '2026-10'])
    await store.loadConfig()
    expect(backend.reads.filter((r) => r === 'config')).toHaveLength(8)
  })

  it('a missing month is cached as null and not read again', async () => {
    const backend = seeded()
    const store = new DataStore(backend)
    await store.ensureMonths(['2030-01'])
    await store.ensureMonths(['2030-01'])
    expect(backend.reads).toEqual(['month:2030-01'])
    expect(store.getState().months.get('2030-01')).toEqual({ status: 'ready', data: null, error: null })
  })

  it('setExpenseCategory updates the loaded month and the uncategorized list without reading', async () => {
    const backend = seeded()
    const store = new DataStore(backend)
    await store.loadUncategorized()
    await store.ensureMonths(['2026-10'])
    const before = store.getState()
    const reads = backend.reads.length
    const p1 = monthOf(store, '2026-10')?.expenses.find((e) => e.id === 'p1') as Expense

    await store.categoriesApi.setExpenseCategory(p1, 'c2')
    expect(categoryIn(store, '2026-10', 'p1')).toBe('c2')
    expect(listed(store)).toEqual(['p3', 'p0'])
    expect(store.getState()).not.toBe(before)

    const p2 = monthOf(store, '2026-10')?.expenses.find((e) => e.id === 'p2') as Expense
    await store.categoriesApi.setExpenseCategory(p2, null)
    expect(categoryIn(store, '2026-10', 'p2')).toBeNull()
    expect(listed(store)).toContain('p2')

    await store.categoriesApi.setExpenseCategory({ ...p1, status: 'rejected' }, null)
    expect(listed(store)).not.toContain('p1')

    await store.categoriesApi.setExpenseCategory({ ...p1, status: 'reversed' }, null)
    expect(listed(store)).not.toContain('p1')
    expect(backend.reads).toHaveLength(reads)
  })

  it('setShare updates the loaded purchase, keeps its category and clears with null', async () => {
    const backend = seeded()
    const store = new DataStore(backend)
    await store.ensureMonths(['2026-10'])
    const purchase = (id: string) => monthOf(store, '2026-10')?.expenses.find((e) => e.id === id)
    const p2 = purchase('p2') as Expense

    await store.sharingApi.setShare(p2, { personId: 'pa', percent: 30 })
    expect(purchase('p2')?.share).toEqual({ personId: 'pa', percent: 30 })
    expect(purchase('p2')?.categoryId).toBe('c1')
    expect(purchase('p1')?.share).toBeNull()

    await store.sharingApi.setShare(p2, null)
    expect(purchase('p2')?.share).toBeNull()
    expect(purchase('p2')?.categoryId).toBe('c1')
  })

  it('createPerson reuses a person with the same name, adds a new one sorted, and rejects an empty name', async () => {
    const backend = seeded()
    const store = new DataStore(backend)
    await store.loadConfig()
    const names = () => store.getState().config.data?.people.map((p) => p.name)

    expect(await store.sharingApi.createPerson('  ana ')).toBe('pa')
    expect(names()).toEqual(['Ana'])
    expect((await backend.readConfig()).people).toHaveLength(1)

    const id = await store.sharingApi.createPerson('Cuñada')
    expect(names()).toEqual(['Ana', 'Cuñada'])
    expect(store.getState().config.data?.people.find((p) => p.name === 'Cuñada')?.id).toBe(id)
    expect((await backend.readConfig()).people).toHaveLength(2)

    await expect(store.sharingApi.createPerson('   ')).rejects.toThrow()
    expect(names()).toEqual(['Ana', 'Cuñada'])
  })

  it('categorizing a purchase of a month that was never loaded works and the month later shows the category', async () => {
    const backend = seeded()
    const store = new DataStore(backend)
    await store.loadUncategorized()
    const p0 = store.getState().uncategorized.data?.find((i) => i.id === 'p0') as UncategorizedItem

    await store.categorize(uncategorizedToExpense(p0), 'c1')
    expect(listed(store)).not.toContain('p0')
    expect(store.getState().months.has('2026-09')).toBe(false)

    await store.ensureMonths(['2026-09'])
    expect(categoryIn(store, '2026-09', 'p0')).toBe('c1')
  })

  it('categorize applies the category to every listed purchase of the same merchant', async () => {
    const backend = seeded()
    const store = new DataStore(backend)
    await store.loadConfig()
    await store.loadUncategorized()
    await store.ensureMonths(['2026-10'])
    const p1 = monthOf(store, '2026-10')?.expenses.find((e) => e.id === 'p1') as Expense

    await store.categorize(p1, 'c2')
    expect(listed(store)).toEqual(['p3'])
    expect(categoryIn(store, '2026-10', 'p1')).toBe('c2')
    expect(store.getState().config.data?.merchants).toContainEqual({ key: 'shop', merchant: 'SHOP 1', categoryId: 'c2' })
    expect((await backend.readMonth('2026-09'))?.expenses[0].categoryId).toBe('c2')
  })

  it('setArchived drops the dictionary entries of the category', async () => {
    const backend = seeded()
    const store = new DataStore(backend)
    await store.loadConfig()

    await store.categoriesApi.setArchived('c1', true)
    const config = store.getState().config.data
    expect(config?.categories.find((c) => c.id === 'c1')?.archived).toBe(true)
    expect(config?.merchants.map((m) => m.key)).toEqual(['mercado'])
    expect((await backend.readConfig()).merchants.map((m) => m.key)).toEqual(['mercado'])
  })

  it('writing to a month that does not exist adds it to config.months and the next ensureMonths reads it with the inherited values', async () => {
    const backend = seeded()
    const store = new DataStore(backend)
    await store.loadConfig()
    await store.ensureMonths(['2026-11'])
    expect(monthOf(store, '2026-11')).toBeNull()

    await store.fixedApi.save('t1', '2026-11', 70)
    expect(store.getState().config.data?.months).toEqual(['2026-09', '2026-10', '2026-11'])
    expect(store.getState().months.has('2026-11')).toBe(false)

    await store.ensureMonths(['2026-11'])
    expect(monthOf(store, '2026-11')).toEqual(month('2026-11', { fixed: { t1: 70 }, rate: 1000, rateInherited: true, cap: 500, capInherited: true }))
  })

  it('mirrors entry, rate and cap writes in the loaded month', async () => {
    const backend = seeded()
    const store = new DataStore(backend)
    await store.ensureMonths(['2026-10'])
    const reads = backend.reads.length

    const id = await store.entriesApi('incomes').add({ amount: 5, currency: 'USD', date: '2026-10-05', owner: 'Ana' })
    await store.entriesApi('incomes').add({ amount: 7, currency: 'ARS', date: '2026-10-20' })
    await store.ratesApi.save('2026-10', 1200)
    await store.capsApi.save('2026-10', 300)
    const october = monthOf(store, '2026-10')
    expect(october?.incomes.map((e) => e.date)).toEqual(['2026-10-20', '2026-10-05'])
    expect(october?.incomes[1]).toEqual({ id, amount: 5, currency: 'USD', date: '2026-10-05', owner: 'Ana' })
    expect(october).toMatchObject({ rate: 1200, rateInherited: false, cap: 300, capInherited: false })

    await store.entriesApi('incomes').remove(october!.incomes[1])
    expect(monthOf(store, '2026-10')?.incomes).toHaveLength(1)
    expect(backend.reads).toHaveLength(reads)
  })

  it('a failed backend write leaves the state unchanged and rejects', async () => {
    const backend = seeded()
    backend.setRate = async () => {
      throw new Error('offline')
    }
    const store = new DataStore(backend)
    await store.ensureMonths(['2026-10'])
    const before = store.getState()

    await expect(store.ratesApi.save('2026-10', 1)).rejects.toThrow('offline')
    expect(store.getState()).toBe(before)
  })

  it('a failed read marks only that month as an error', async () => {
    const backend = seeded()
    backend.readMonth = async () => {
      throw new Error('offline')
    }
    const store = new DataStore(backend)
    await store.ensureMonths(['2026-10'])
    expect(store.getState().months.get('2026-10')).toMatchObject({ status: 'error', data: null })
    expect(store.getState().months.get('2026-10')?.error).toBeTruthy()
  })
})

describe('DataStore installments', () => {
  // Installment 3 of 6 of a plan bought on 2026-09-10: installments 1 and 2 live in months the store has not loaded.
  const plan: Plan = {
    id: 'pl',
    merchant: 'TIENDA',
    total: 600,
    currency: 'ARS',
    count: 6,
    cardLast4: '1234',
    cardType: 'credit',
    cardHolder: 'ANA',
    firstDate: '2026-09-10',
    created: 3,
    status: 'active',
    categoryId: null,
    share: null,
  }
  const cuota = (k: number, monthId: string): Expense => ({ ...expense(`pl_${k}`, monthId, 'TIENDA'), installment: { plan: 'pl', number: k, of: 6 } })
  const months = ['2026-09', '2026-10', '2026-11']
  const ids = ['pl_1', 'pl_2', 'pl_3']

  async function open() {
    const backend = createFakeBackend({
      config: { plans: [plan], people: [{ id: 'pa', name: 'Ana' }] },
      months: [
        month('2026-09', { expenses: [cuota(1, '2026-09'), expense('p0', '2026-09', 'TIENDA')] }),
        month('2026-10', { expenses: [cuota(2, '2026-10')] }),
        month('2026-11', { expenses: [cuota(3, '2026-11'), expense('p9', '2026-11', 'OTRO')] }),
      ],
      uncategorized: [item('pl_1', '2026-09', 'TIENDA'), item('pl_2', '2026-10', 'TIENDA'), item('pl_3', '2026-11', 'TIENDA'), item('p0', '2026-09', 'TIENDA'), item('p9', '2026-11', 'OTRO')],
    })
    const store = new DataStore(backend)
    await store.loadConfig()
    await store.loadUncategorized()
    await store.ensureMonths(['2026-11'])
    const reads = backend.reads.length
    const third = monthOf(store, '2026-11')?.expenses.find((e) => e.id === 'pl_3') as Expense
    // What the backend holds for the three installments.
    const persisted = async () =>
      Promise.all(months.map(async (m, i) => (await backend.readMonth(m))?.expenses.find((e) => e.id === ids[i]))) as Promise<Expense[]>
    const storedPlan = async () => (await backend.readConfig()).plans[0]
    const statePlan = () => store.getState().config.data?.plans[0]
    return { backend, store, reads, third, persisted, storedPlan, statePlan }
  }

  it('categorize writes the plan and every installment across months, remembers the merchant and unlists them all', async () => {
    const { backend, store, reads, third, persisted, storedPlan, statePlan } = await open()
    await store.categorize(third, 'c2')
    expect(backend.reads).toHaveLength(reads)

    expect((await persisted()).map((e) => e.categoryId)).toEqual(['c2', 'c2', 'c2'])
    expect((await storedPlan()).categoryId).toBe('c2')
    expect(statePlan()?.categoryId).toBe('c2')
    expect(categoryIn(store, '2026-11', 'pl_3')).toBe('c2')
    expect(store.getState().months.has('2026-09')).toBe(false)
    // The other listed purchase of the same merchant goes too, as with any purchase.
    expect(listed(store)).toEqual(['p9'])
    expect((await backend.readUncategorized()).map((i) => i.id)).toEqual(['p9'])
    expect((await backend.readMonth('2026-09'))?.expenses.find((e) => e.id === 'p0')?.categoryId).toBe('c2')
    expect(store.getState().config.data?.merchants).toContainEqual({ key: 'tienda', merchant: 'TIENDA', categoryId: 'c2' })
    expect((await backend.readConfig()).merchants).toContainEqual({ key: 'tienda', merchant: 'TIENDA', categoryId: 'c2' })
  })

  it.each([
    ['with its installment', true],
    ['stored before uncategorized items kept the installment', false],
  ])('categorizing a cuota from "Por categorizar" (%s) edits the plan and every created installment', async (_, keepsInstallment) => {
    const cuotaItem = (k: number, monthId: string): UncategorizedItem => ({
      ...item(`pl_${k}`, monthId, 'TIENDA'),
      ...(keepsInstallment ? { installment: { plan: 'pl', number: k, of: 6 } } : {}),
    })
    const backend = createFakeBackend({
      config: { plans: [plan] },
      months: [
        month('2026-09', { expenses: [cuota(1, '2026-09')] }),
        month('2026-10', { expenses: [cuota(2, '2026-10')] }),
        month('2026-11', { expenses: [cuota(3, '2026-11'), expense('p9', '2026-11', 'OTRO')] }),
      ],
      uncategorized: [cuotaItem(1, '2026-09'), cuotaItem(2, '2026-10'), cuotaItem(3, '2026-11'), item('p9', '2026-11', 'OTRO')],
    })
    const store = new DataStore(backend)
    await store.loadConfig()
    await store.loadUncategorized()
    const second = store.getState().uncategorized.data?.find((i) => i.id === 'pl_2') as UncategorizedItem
    expect(second.installment ?? null).toEqual(keepsInstallment ? { plan: 'pl', number: 2, of: 6 } : null)

    await store.categorize(uncategorizedToExpense(second), 'c2')

    expect((await backend.readConfig()).plans[0].categoryId).toBe('c2')
    expect(store.getState().config.data?.plans[0].categoryId).toBe('c2')
    const stored = await Promise.all(months.map(async (m, i) => (await backend.readMonth(m))?.expenses.find((e) => e.id === ids[i])?.categoryId))
    expect(stored).toEqual(['c2', 'c2', 'c2'])
    expect(listed(store)).toEqual(['p9'])
    expect((await backend.readUncategorized()).map((i) => i.id)).toEqual(['p9'])
  })

  it('setExpenseCategory goes to the whole plan, and null lists every counting installment again', async () => {
    const { backend, store, third, persisted, storedPlan, statePlan } = await open()
    await store.categoriesApi.setExpenseCategory(third, 'c1')
    expect((await persisted()).map((e) => e.categoryId)).toEqual(['c1', 'c1', 'c1'])
    expect(listed(store)).toEqual(['p9', 'p0'])
    expect((await backend.readConfig()).merchants.map((m) => m.key)).not.toContain('tienda')

    await store.categoriesApi.setExpenseCategory({ ...third, categoryId: 'c1' }, null)
    expect((await persisted()).map((e) => e.categoryId)).toEqual([null, null, null])
    expect((await storedPlan()).categoryId).toBeNull()
    expect(statePlan()?.categoryId).toBeNull()
    expect(categoryIn(store, '2026-11', 'pl_3')).toBeNull()
    // Installments of months not loaded are listed from the plan: amount from the split, date of the installment.
    const unlisted = (await backend.readUncategorized()).filter((i) => i.id.startsWith('pl_'))
    expect(unlisted).toEqual([
      { ...item('pl_3', '2026-11', 'TIENDA'), installment: { plan: 'pl', number: 3, of: 6 } },
      { ...item('pl_2', '2026-10', 'TIENDA'), installment: { plan: 'pl', number: 2, of: 6 } },
      { ...item('pl_1', '2026-09', 'TIENDA'), installment: { plan: 'pl', number: 1, of: 6 } },
    ])
    expect(store.getState().uncategorized.data?.filter((i) => i.id.startsWith('pl_'))).toEqual(unlisted)
  })

  it('a null category does not list the installments of a cancelled plan', async () => {
    const { backend, store, third } = await open()
    await store.categoriesApi.setExpenseCategory(third, 'c1')
    store['patchConfig']((c) => ({ ...c, plans: c.plans.map((p) => ({ ...p, status: 'cancelled' as const })) }))
    await store.categoriesApi.setExpenseCategory({ ...third, status: 'reversed' }, null)
    expect(listed(store)).toEqual(['p9', 'p0'])
    expect((await backend.readUncategorized()).map((i) => i.id)).toEqual(['p9', 'p0'])
  })

  it('setShare writes the share to the plan and every installment, and null clears them', async () => {
    const { store, third, persisted, storedPlan, statePlan } = await open()
    const share = { personId: 'pa', percent: 50 }
    await store.sharingApi.setShare(third, share)
    expect((await persisted()).map((e) => e.share)).toEqual([share, share, share])
    expect((await storedPlan()).share).toEqual(share)
    expect(statePlan()?.share).toEqual(share)
    expect(monthOf(store, '2026-11')?.expenses.find((e) => e.id === 'pl_3')?.share).toEqual(share)

    await store.sharingApi.setShare(third, null)
    expect((await persisted()).map((e) => e.share)).toEqual([null, null, null])
    expect((await storedPlan()).share).toBeNull()
    expect(statePlan()?.share).toBeNull()
  })

  it('plansApi.setEdit applies the edit to the plan and its installments', async () => {
    const { store, persisted, statePlan } = await open()
    await store.plansApi.setEdit(plan, { category: 'c1' })
    expect((await persisted()).map((e) => e.categoryId)).toEqual(['c1', 'c1', 'c1'])
    expect(statePlan()?.categoryId).toBe('c1')
    expect(listed(store)).toEqual(['p9', 'p0'])
    expect(categoryIn(store, '2026-11', 'pl_3')).toBe('c1')
  })
})

describe('DataStore cardsApi', () => {
  const seededCards = () =>
    createFakeBackend({
      config: {
        cards: {
          accounts: [
            { id: 'a1', name: 'Banco Uno', owner: 'ANA' },
            { id: 'a2', name: 'Banco Dos', owner: 'LUIS' },
          ],
          cards: [
            { last4: '1111', type: 'credit', holder: 'ANA', accountId: 'a1' },
            { last4: '2222', type: 'debit', holder: 'LUIS', accountId: 'a2' },
          ],
          cycles: [
            { accountId: 'a1', closingDate: '2026-09-05', dueDate: '2026-09-15', month: '2026-09' },
            { accountId: 'a1', closingDate: '2026-10-05', dueDate: null, month: '2026-10' },
            { accountId: 'a2', closingDate: '2026-10-07', dueDate: '2026-10-17', month: '2026-10' },
          ],
        },
      },
    })

  async function open() {
    const backend = seededCards()
    const store = new DataStore(backend)
    await store.loadConfig()
    const reads = [...backend.reads]
    const cardsOf = () => store.getState().config.data?.cards
    // What a fresh read of the same backend returns: the store must match it.
    const persisted = async () => {
      const fresh = new DataStore(backend)
      await fresh.loadConfig()
      return fresh.getState().config.data?.cards
    }
    return { backend, store, reads, cardsOf, persisted }
  }

  it('createAccount adds the account without reading', async () => {
    const { backend, store, reads, cardsOf, persisted } = await open()
    const id = await store.cardsApi.createAccount({ name: 'Banco Tres', owner: 'ANA' })
    expect(cardsOf()?.accounts).toContainEqual({ id, name: 'Banco Tres', owner: 'ANA' })
    expect(cardsOf()?.accounts).toHaveLength(3)
    expect(backend.reads).toEqual(reads)
    expect(cardsOf()).toEqual(await persisted())
  })

  it('updateAccount changes name and owner without reading', async () => {
    const { backend, store, reads, cardsOf, persisted } = await open()
    await store.cardsApi.updateAccount('a1', { name: 'Banco Nuevo', owner: 'LUIS' })
    expect(cardsOf()?.accounts).toEqual([
      { id: 'a1', name: 'Banco Nuevo', owner: 'LUIS' },
      { id: 'a2', name: 'Banco Dos', owner: 'LUIS' },
    ])
    expect(cardsOf()?.cards).toHaveLength(2)
    expect(backend.reads).toEqual(reads)
    expect(cardsOf()).toEqual(await persisted())
  })

  it('deleteAccount removes the account with its cards and cycles and keeps the others', async () => {
    const { backend, store, reads, cardsOf, persisted } = await open()
    await store.cardsApi.deleteAccount('a1')
    expect(cardsOf()).toEqual({
      accounts: [{ id: 'a2', name: 'Banco Dos', owner: 'LUIS' }],
      cards: [{ last4: '2222', type: 'debit', holder: 'LUIS', accountId: 'a2' }],
      cycles: [{ accountId: 'a2', closingDate: '2026-10-07', dueDate: '2026-10-17', month: '2026-10' }],
    })
    expect(backend.reads).toEqual(reads)
    expect(cardsOf()).toEqual(await persisted())
  })

  it('saveCard adds a new card and moves an existing one to another account', async () => {
    const { backend, store, reads, cardsOf, persisted } = await open()
    await store.cardsApi.saveCard({ last4: '3333', type: 'credit', holder: 'ANA', accountId: 'a2' })
    await store.cardsApi.saveCard({ last4: '1111', type: 'credit', holder: 'ANA NUEVA', accountId: 'a2' })
    expect(cardsOf()?.cards).toEqual([
      { last4: '1111', type: 'credit', holder: 'ANA NUEVA', accountId: 'a2' },
      { last4: '2222', type: 'debit', holder: 'LUIS', accountId: 'a2' },
      { last4: '3333', type: 'credit', holder: 'ANA', accountId: 'a2' },
    ])
    expect(backend.reads).toEqual(reads)
    expect(cardsOf()).toEqual(await persisted())
  })

  it('removeCard drops only that card', async () => {
    const { backend, store, reads, cardsOf, persisted } = await open()
    await store.cardsApi.removeCard({ last4: '1111', type: 'credit' })
    expect(cardsOf()?.cards).toEqual([{ last4: '2222', type: 'debit', holder: 'LUIS', accountId: 'a2' }])
    expect(backend.reads).toEqual(reads)
    expect(cardsOf()).toEqual(await persisted())
  })

  it('addCycles adds new cycles and replaces one with the same closing date', async () => {
    const { backend, store, reads, cardsOf, persisted } = await open()
    await store.cardsApi.addCycles('a1', [
      { closingDate: '2026-11-05', dueDate: '2026-11-15', month: '2026-11' },
      { closingDate: '2026-10-05', dueDate: '2026-10-16', month: '2026-10' },
    ])
    expect(cardsOf()?.cycles).toEqual([
      { accountId: 'a1', closingDate: '2026-09-05', dueDate: '2026-09-15', month: '2026-09' },
      { accountId: 'a1', closingDate: '2026-10-05', dueDate: '2026-10-16', month: '2026-10' },
      { accountId: 'a1', closingDate: '2026-11-05', dueDate: '2026-11-15', month: '2026-11' },
      { accountId: 'a2', closingDate: '2026-10-07', dueDate: '2026-10-17', month: '2026-10' },
    ])
    expect(backend.reads).toEqual(reads)
    expect(cardsOf()).toEqual(await persisted())
  })

  it('deleteCycle drops only that cycle', async () => {
    const { backend, store, reads, cardsOf, persisted } = await open()
    await store.cardsApi.deleteCycle('a1', '2026-10-05')
    expect(cardsOf()?.cycles).toEqual([
      { accountId: 'a1', closingDate: '2026-09-05', dueDate: '2026-09-15', month: '2026-09' },
      { accountId: 'a2', closingDate: '2026-10-07', dueDate: '2026-10-17', month: '2026-10' },
    ])
    expect(backend.reads).toEqual(reads)
    expect(cardsOf()).toEqual(await persisted())
  })
})

describe('DataStore statement taxes', () => {
  it('updates the config without reading it again, and deleting a cycle leaves the taxes alone', async () => {
    const backend = createFakeBackend({
      config: { cards: { accounts: [{ id: 'a1', name: 'BBVA', owner: 'Ana' }], cards: [], cycles: [{ accountId: 'a1', closingDate: '2026-11-27', dueDate: null, month: '2026-11' }] } },
    })
    const store = new DataStore(backend)
    await store.loadConfig()
    const reads = backend.reads.length
    const id = await store.statementTaxesApi.addLine('a1_2026-11-27', { kind: 'tax', amount: 100 })
    expect(store.getState().config.data?.statementTaxes['a1_2026-11-27']).toEqual({ lines: [{ id, kind: 'tax', amount: 100 }], none: false })
    await store.statementTaxesApi.setNone('a1_2026-11-27', true)
    expect(store.getState().config.data?.statementTaxes['a1_2026-11-27'].none).toBe(true)
    await store.statementTaxesApi.removeLine('a1_2026-11-27', id)
    expect(store.getState().config.data?.statementTaxes['a1_2026-11-27']).toEqual({ lines: [], none: true })
    await store.cardsApi.deleteCycle('a1', '2026-11-27')
    expect(store.getState().config.data?.statementTaxes['a1_2026-11-27']).toEqual({ lines: [], none: true })
    expect((await backend.readConfig()).statementTaxes['a1_2026-11-27']).toEqual({ lines: [], none: true })
    expect(backend.reads.length).toBe(reads + 8)
  })
})

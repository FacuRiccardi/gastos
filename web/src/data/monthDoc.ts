// Turns the raw month, config and meta documents into the shapes the app computes with.
import type { Rates } from '../balance/ratesApi'
import type { CardsData } from '../cards/cardsApi'
import type { Card } from '../cards/types'
import type { Category } from '../categories/types'
import type { FixedData, FixedType } from '../fixed/fixedApi'
import type { Caps } from '../home/capsApi'
import type { Plan } from '../installments/types'
import type { Expense } from '../lib/expense'
import type { MerchantEntry } from '../merchants/merchantsApi'
import type { Entry, EntryKind } from '../money/entries'
import type { Person, Share } from '../shared/types'
import type { NewTaxLine, StatementTaxesMap, TaxLine } from '../statementTaxes/types'
import type { AppConfig, MonthData, MonthId, SeenCard, UncategorizedItem } from './types'

type Raw = Record<string, unknown>
type TimestampLike = { toDate(): Date }

const mapOf = (value: unknown): Record<string, Raw> => (value && typeof value === 'object' ? (value as Record<string, Raw>) : {})
const byKey = (map: Record<string, Raw>) => Object.entries(map).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
const dateOf = (value: unknown) => (value as TimestampLike).toDate()
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'es-AR')
// Same order as the old `orderBy('purchaseDate', 'desc')`: ties go by id, descending.
export const newestFirst = (a: { id: string; purchaseDate: Date }, b: { id: string; purchaseDate: Date }) =>
  b.purchaseDate.getTime() - a.purchaseDate.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
export const newestEntryFirst = (a: Entry, b: Entry) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)

function toShare(value: unknown): Share | null {
  const share = value as Partial<Share> | null | undefined
  return typeof share?.personId === 'string' && typeof share.percent === 'number' ? { personId: share.personId, percent: share.percent } : null
}

function toInstallment(value: unknown): Expense['installment'] {
  const i = value as Partial<NonNullable<Expense['installment']>> | null | undefined
  return typeof i?.plan === 'string' && typeof i.number === 'number' && typeof i.of === 'number' ? { plan: i.plan, number: i.number, of: i.of } : null
}

// The `installment` key only when there is one, so plain purchases keep their shape.
export const withInstallment = (installment: Expense['installment']) => (installment ? { installment } : {})

function toEntry(id: string, d: Raw): Entry {
  return { id, amount: d.amount as number, currency: d.currency as Entry['currency'], date: d.date as string, ...(d.owner ? { owner: d.owner as string } : {}) }
}

export function toMonthData(id: MonthId, raw: Raw): MonthData {
  const edits = mapOf(raw.edits)
  const expenses = Object.entries(mapOf(raw.purchases)).map(
    ([purchaseId, p]): Expense => ({
      id: purchaseId,
      month: id,
      purchaseDate: dateOf(p.purchaseDate),
      receivedAt: dateOf(p.receivedAt),
      merchant: p.merchant as string,
      amount: p.amount as number,
      currency: p.currency as string,
      cardLast4: p.cardLast4 as string,
      cardType: p.cardType as Expense['cardType'],
      cardHolder: p.cardHolder as string,
      status: p.status as Expense['status'],
      installment: toInstallment(p.installment),
      categoryId: (edits[purchaseId]?.category as string | undefined) ?? null,
      share: toShare(edits[purchaseId]?.share),
    }),
  )
  return {
    id,
    expenses: expenses.sort(newestFirst),
    incomes: Object.entries(mapOf(raw.incomes)).map(([entryId, d]) => toEntry(entryId, d)).sort(newestEntryFirst),
    savings: Object.entries(mapOf(raw.savings)).map(([entryId, d]) => toEntry(entryId, d)).sort(newestEntryFirst),
    fixed: { ...(raw.fixed as Record<string, number> | undefined) },
    rate: (raw.rate as number | null | undefined) ?? null,
    rateInherited: raw.rateInherited === true,
    cap: (raw.cap as number | null | undefined) ?? null,
    capInherited: raw.capInherited === true,
  }
}

type RawConfig = {
  cards?: Raw | null
  categories?: Raw | null
  fixedTypes?: Raw | null
  merchants?: Raw | null
  people?: Raw | null
  months?: Raw | null
  installments?: Raw | null
  statementTaxes?: Raw | null
}

/** The plans of `config/installments`, with the category and share of their `edits`. */
function toPlans(raw: Raw | null | undefined): Plan[] {
  const edits = mapOf(raw?.edits)
  return byKey(mapOf(raw?.plans)).map(
    ([id, d]): Plan => ({
      id,
      merchant: d.merchant as string,
      total: d.total as number,
      currency: d.currency as string,
      count: d.count as number,
      cardLast4: d.cardLast4 as string,
      cardType: d.cardType as Plan['cardType'],
      cardHolder: d.cardHolder as string,
      firstDate: d.firstDate as string,
      created: d.created as number,
      status: d.status as Plan['status'],
      categoryId: (edits[id]?.category as string | undefined) ?? null,
      share: toShare(edits[id]?.share),
    }),
  )
}

let lastLineTime = 0
/**
 * A new tax line id that sorts after every earlier one, so lines read back (sorted by id) in the order they were
 * entered: the creation time in ms, zero-padded, never repeated within this page, plus a random part.
 */
export function newTaxLineId(): string {
  lastLineTime = Math.max(Date.now(), lastLineTime + 1)
  return `${String(lastLineTime).padStart(15, '0')}-${crypto.randomUUID().slice(0, 8)}`
}

/** A tax line as stored: the note only when there is one. */
export function taxLineDoc(line: NewTaxLine): Raw {
  return { kind: line.kind, amount: line.amount, ...(line.note ? { note: line.note } : {}) }
}

/** `config/statementTaxes`: the lines of each statement by id, and its "no taxes" mark. */
function toStatementTaxes(raw: Raw | null | undefined): StatementTaxesMap {
  return Object.fromEntries(
    byKey(mapOf(raw?.items)).map(([cycleId, d]) => [
      cycleId,
      {
        lines: byKey(mapOf(d.lines)).map(
          ([id, l]): TaxLine => ({ id, kind: l.kind as TaxLine['kind'], amount: l.amount as number, ...(typeof l.note === 'string' ? { note: l.note } : {}) }),
        ),
        none: d.none === true,
      },
    ]),
  )
}

export function toAppConfig(raw: RawConfig): AppConfig {
  const cards = raw.cards ?? {}
  const cardsData: CardsData = {
    accounts: byKey(mapOf(cards.accounts)).map(([id, d]) => ({ id, name: d.name as string, owner: d.owner as string })),
    cards: byKey(mapOf(cards.cards)).map(([, d]) => ({
      last4: d.last4 as string,
      type: d.type as Card['type'],
      holder: d.holder as string,
      accountId: d.accountId as string,
    })),
    cycles: byKey(mapOf(cards.cycles)).map(([key, d]) => {
      const closingDate = d.closingDate as string
      let month = d.month as string | undefined
      if (typeof month !== 'string') {
        month = closingDate.slice(0, 7)
        console.warn(`Cycle ${key} has no month; using its closing month ${month}`)
      }
      return { accountId: d.accountId as string, closingDate, dueDate: (d.dueDate as string | null | undefined) ?? null, month }
    }),
  }
  const seenCards = byKey(mapOf(cards.seenCards)).map(
    ([, d]): SeenCard => ({ last4: d.last4 as string, type: d.type as SeenCard['type'], holder: d.holder as string, lastSeen: d.lastSeen as string }),
  )
  const categories = byKey(mapOf(raw.categories?.items))
    .map(([id, d]): Category => ({ id, name: (d.name as string | undefined) ?? '', color: d.color as string, archived: d.archived === true }))
    .sort(byName)
  const fixedTypes = byKey(mapOf(raw.fixedTypes?.items))
    .map(([id, d]): FixedType => ({ id, name: (d.name as string | undefined) ?? '', disabled: d.disabled === true }))
    .sort(byName)
  const merchants = byKey(mapOf(raw.merchants?.items))
    .map(([key, d]): MerchantEntry => ({ key, merchant: d.merchant as string, categoryId: d.categoryId as string }))
    .sort((a, b) => a.merchant.localeCompare(b.merchant, 'es-AR'))
  const people = byKey(mapOf(raw.people?.items))
    .map(([id, d]): Person => ({ id, name: (d.name as string | undefined) ?? '' }))
    .sort(byName)
  const months = [...((raw.months?.list as MonthId[] | undefined) ?? [])].sort()
  return { cards: cardsData, seenCards, categories, fixedTypes, merchants, people, months, plans: toPlans(raw.installments), statementTaxes: toStatementTaxes(raw.statementTaxes) }
}

/** The `meta/uncategorized` document, newest purchase first. */
export function toUncategorized(raw: Raw | null | undefined): UncategorizedItem[] {
  return Object.entries(mapOf(raw?.items))
    .map(
      ([id, d]): UncategorizedItem => ({
        id,
        month: d.month as MonthId,
        merchant: d.merchant as string,
        amount: d.amount as number,
        currency: d.currency as string,
        purchaseDate: dateOf(d.purchaseDate),
        cardLast4: d.cardLast4 as string,
        cardType: d.cardType as UncategorizedItem['cardType'],
        cardHolder: d.cardHolder as string,
        ...withInstallment(toInstallment(d.installment)),
      }),
    )
    .sort(newestFirst)
}

export function uncategorizedToExpense(item: UncategorizedItem): Expense {
  return { ...item, receivedAt: item.purchaseDate, status: 'approved', categoryId: null }
}

export function expenseToUncategorized(e: Expense): UncategorizedItem {
  return {
    id: e.id,
    month: e.month,
    merchant: e.merchant,
    amount: e.amount,
    currency: e.currency,
    purchaseDate: e.purchaseDate,
    cardLast4: e.cardLast4,
    cardType: e.cardType,
    cardHolder: e.cardHolder,
    ...withInstallment(e.installment),
  }
}

export function expensesOf(months: MonthData[]): Expense[] {
  return months.flatMap((m) => m.expenses).sort(newestFirst)
}

export function ratesOf(months: MonthData[]): Rates {
  return Object.fromEntries(months.filter((m) => m.rate !== null).map((m) => [m.id, m.rate as number]))
}

export function capsOf(months: MonthData[]): Caps {
  return Object.fromEntries(months.filter((m) => m.cap !== null).map((m) => [m.id, m.cap as number]))
}

export function fixedOf(types: FixedType[], months: MonthData[]): FixedData {
  return { types, entries: months.flatMap((m) => Object.entries(m.fixed).map(([typeId, amount]) => ({ typeId, month: m.id, amount }))) }
}

export function entriesOf(kind: EntryKind, months: MonthData[]): Entry[] {
  return months.flatMap((m) => m[kind]).sort(newestEntryFirst)
}

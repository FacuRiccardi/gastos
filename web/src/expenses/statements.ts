import type { CardsData } from '@/cards/cardsApi'
import { cardKey, type Account, type Card } from '@/cards/types'
import { addMonths } from '@/fixed/fixedApi'
import { addDays, buenosAiresDay } from '@/lib/dates'
import type { Expense } from '@/lib/expense'
import { counts } from '@/lib/status'

// Statement periods of an account. Closing dates are `YYYY-MM-DD` strings; a period is
// (previous closing, closing]: the closing day belongs to the period that ends on it. The month of a period is
// the stored `month` of the closing cycle it ends on, not the month of its closing date.

export type MoneyTotals = Record<string, number>

export type CycleDates = { closingDate: string; month: string }

export type Period = { start: string; end: string; month: string }

const sortedUnique = (closingDates: string[]) => [...new Set(closingDates)].sort()

/** The cycles ordered by closing date, without repeated closing dates. */
export function sortedCycles(cycles: CycleDates[]): CycleDates[] {
  const byDate = new Map<string, CycleDates>()
  for (const cycle of cycles) if (!byDate.has(cycle.closingDate)) byDate.set(cycle.closingDate, cycle)
  return [...byDate.values()].sort((a, b) => a.closingDate.localeCompare(b.closingDate))
}

/** Periods between consecutive closings, newest first, each with the month of the closing it ends on. Fewer than two distinct dates: none. */
export function buildPeriods(cycles: CycleDates[]): Period[] {
  const sorted = sortedCycles(cycles)
  const periods: Period[] = []
  for (let i = 1; i < sorted.length; i++) {
    periods.push({ start: addDays(sorted[i - 1].closingDate, 1), end: sorted[i].closingDate, month: sorted[i].month })
  }
  return periods.reverse()
}

/**
 * The month of the group the home view shows as current, given the closings of each account. Periods are grouped
 * by the stored month of their closing (as in Gastos), so it is the earliest month among the next closing (today or
 * later) of each account: an account that already closed the month waits for the others. With every closing
 * behind, the month after the latest stored one; without closings, today's month.
 */
export function currentGroupMonth(cyclesByAccount: CycleDates[][], today: string): string {
  const next = cyclesByAccount.flatMap((cycles) => sortedCycles(cycles).find((c) => c.closingDate >= today)?.month ?? [])
  if (next.length > 0) return next.sort()[0]
  const latest = cyclesByAccount.flat().map((c) => c.month).sort().pop()
  return latest ? addMonths(latest, 1) : today.slice(0, 7)
}

export function periodTabId(period: Period): string {
  return `period:${period.end}`
}

/**
 * The tab a purchase day belongs to: 'open' (after the latest closing, or no dates at all),
 * 'old' (on or before the oldest closing) or the id of the period containing the day.
 */
export function tabIdFor(day: string, closingDates: string[]): string {
  const dates = sortedUnique(closingDates)
  if (dates.length === 0 || day > dates[dates.length - 1]) return 'open'
  if (day <= dates[0]) return 'old'
  const end = dates.find((closing) => day <= closing)!
  return `period:${end}`
}

// ---- Account views ----

export type CardView = { card: Card; expenses: Expense[]; count: number; totals: MoneyTotals }

export type TabView = {
  id: string
  kind: 'open' | 'period' | 'old'
  period: Period | null
  cards: CardView[]
  totals: MoneyTotals
  count: number
}

export type AccountView = {
  account: Account
  tabs: TabView[]
  latestPeriod: Period | null
  creditCardCount: number
}

const addMoney = (totals: MoneyTotals, currency: string, amount: number) => {
  totals[currency] = Math.round(((totals[currency] ?? 0) + amount) * 100) / 100
}

/**
 * Account → period tabs → credit cards. Only purchases of a stored credit card (matched by last 4
 * digits + type, never by holder) of an existing account are used. Every period is a tab; "open"
 * and "old" tabs exist only when they have purchases (an account without dates always has "open").
 */
export function buildAccountViews(expenses: Expense[], data: CardsData): AccountView[] {
  return [...data.accounts]
    .sort((a, b) => a.name.localeCompare(b.name, 'es-AR'))
    .map((account) => {
      const accountCycles = data.cycles.filter((c) => c.accountId === account.id)
      const closingDates = accountCycles.map((c) => c.closingDate)
      const periods = buildPeriods(accountCycles)
      const creditCards = data.cards
        .filter((c) => c.accountId === account.id && c.type === 'credit')
        .sort((a, b) => a.holder.localeCompare(b.holder, 'es-AR') || a.last4.localeCompare(b.last4))

      // tab id -> card key -> purchases
      const byTab = new Map<string, Map<string, Expense[]>>()
      const byKey = new Set(creditCards.map(cardKey))
      for (const expense of expenses) {
        const key = cardKey({ last4: expense.cardLast4, type: expense.cardType })
        if (!byKey.has(key)) continue
        const tabId = tabIdFor(buenosAiresDay(expense.purchaseDate), closingDates)
        const cards = byTab.get(tabId) ?? new Map<string, Expense[]>()
        cards.set(key, [...(cards.get(key) ?? []), expense])
        byTab.set(tabId, cards)
      }

      const makeTab = (id: string, kind: TabView['kind'], period: Period | null): TabView => {
        const cards = creditCards.map((card): CardView => {
          const list = [...(byTab.get(id)?.get(cardKey(card)) ?? [])].sort(
            (a, b) => b.purchaseDate.getTime() - a.purchaseDate.getTime(),
          )
          const totals: MoneyTotals = {}
          for (const e of list) if (counts(e)) addMoney(totals, e.currency, e.amount)
          return { card, expenses: list, count: list.length, totals }
        })
        const totals: MoneyTotals = {}
        for (const c of cards) for (const [currency, amount] of Object.entries(c.totals)) addMoney(totals, currency, amount)
        return { id, kind, period, cards, totals, count: cards.reduce((n, c) => n + c.count, 0) }
      }

      const tabs: TabView[] = []
      const open = makeTab('open', 'open', null)
      if (open.count > 0 || closingDates.length === 0) tabs.push(open)
      for (const period of periods) tabs.push(makeTab(periodTabId(period), 'period', period))
      const old = makeTab('old', 'old', null)
      if (old.count > 0) tabs.push(old)

      return { account, tabs, latestPeriod: periods[0] ?? null, creditCardCount: creditCards.length }
    })
}

// ---- Total to pay ----

export type TotalToPayResult = {
  totals: MoneyTotals
  included: { account: Account; period: Period; totals: MoneyTotals; expenses: Expense[] }[]
  excluded: Account[]
}

/** The month shown by default: the current one when it has periods, else the newest. */
export function defaultMonth(months: string[], today: string): string | null {
  const current = today.slice(0, 7)
  return months.includes(current) ? current : (months[0] ?? null)
}

/**
 * Sum, over every account, of the period whose closing cycle belongs to `month` ('YYYY-MM'). Without
 * a month, the latest period of each account is used. It never uses the "open" tab. Accounts with
 * no such period do not contribute and are reported.
 */
export function computeTotalToPay(views: AccountView[], month?: string | null): TotalToPayResult {
  const result: TotalToPayResult = { totals: {}, included: [], excluded: [] }
  for (const view of views) {
    const tab = month
      ? view.tabs.find((t) => t.period && t.period.month === month)
      : view.tabs.find((t) => view.latestPeriod && t.id === periodTabId(view.latestPeriod))
    if (!tab?.period) {
      result.excluded.push(view.account)
      continue
    }
    result.included.push({ account: view.account, period: tab.period, totals: tab.totals, expenses: tab.cards.flatMap((c) => c.expenses) })
    for (const [currency, amount] of Object.entries(tab.totals)) addMoney(result.totals, currency, amount)
  }
  return result
}

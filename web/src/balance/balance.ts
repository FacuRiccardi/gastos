import type { CardsData } from '@/cards/cardsApi'
import type { Account } from '@/cards/types'
import type { AccountView } from '@/expenses/statements'
import type { FixedData } from '@/fixed/fixedApi'
import { addDays } from '@/lib/dates'
import type { Expense } from '@/lib/expense'
import type { Currency, Entry, Owner } from '@/money/entries'
import { sharedByPerson } from '@/shared/sharedTotals'
import { cycleKey } from '@/cards/types'
import { netOf } from '@/statementTaxes/logic'
import type { StatementTaxesMap } from '@/statementTaxes/types'
import type { Rates } from './ratesApi'

// Used only when a closing date has no due date loaded.
const DEFAULT_DUE_DELAY_DAYS = 14

const r2 = (n: number) => Math.round(n * 100) / 100

export type IncomeLine = { owner: Owner | null; currency: Currency; amount: number }
export type Balance = {
  month: string
  incomeLines: IncomeLine[]
  rate: number | null
  // The rate was copied from an earlier month when this one was created and nobody confirmed it.
  rateInherited: boolean
  usdIncome: number
  // Pesos income plus the dollar income at the month's rate. Without a rate the dollars are left out.
  incomeTotal: number
  missingRate: boolean
  fixed: { typeId: string; name: string; amount: number }[]
  fixedTotal: number
  cards: { account: Account; closing: string; amount: number; usd: number }[]
  cardsUsd: number
  // What other people owe for the shared purchases of these statements, in pesos.
  cardsShared: number
  // Net taxes (taxes minus refunds) of the statements due in the month, per account with at least one line, in pesos.
  taxes: { account: Account; amount: number }[]
  taxesTotal: number
  // Pesos of the statements plus their dollars at the month's rate, minus the shared part, plus the taxes. Without a rate the dollars are left out.
  cardsTotal: number
  missingCardsRate: boolean
  // Some statement has a currency other than pesos or dollars, which is not counted.
  cardsForeign: boolean
  expensesTotal: number
  balance: number
  savedThisMonth: Partial<Record<Currency, number>>
  savedUntilNow: Partial<Record<Currency, number>>
}

/** The due date of the statement that closed on `closing` (an estimate when none was loaded). */
export function dueDateOf(closing: string, dueDate: string | null): string {
  return dueDate ?? addDays(closing, DEFAULT_DUE_DELAY_DAYS)
}

/** The month ('YYYY-MM') in which the statement that closed on `closing` is paid. */
export function dueMonthOf(closing: string, dueDate: string | null): string {
  return dueDateOf(closing, dueDate).slice(0, 7)
}

/**
 * The balance of a month: income of the month, minus the fixed expenses of the month, minus the card
 * statements that fall due in the month (the card spending of the previous month).
 */
export function buildBalance({
  month,
  incomes,
  savings,
  fixed,
  rates,
  rateInherited,
  views,
  cycles,
  statementTaxes,
}: {
  month: string
  incomes: Entry[]
  savings: Entry[]
  fixed: FixedData
  rates: Rates
  rateInherited: boolean
  views: AccountView[]
  cycles: CardsData['cycles']
  statementTaxes: StatementTaxesMap
}): Balance {
  // ---- incomes
  const lines = new Map<string, IncomeLine>()
  for (const e of incomes.filter((i) => i.date.startsWith(month))) {
    const key = `${e.owner ?? ''}|${e.currency}`
    const line = lines.get(key) ?? { owner: e.owner ?? null, currency: e.currency, amount: 0 }
    line.amount = r2(line.amount + e.amount)
    lines.set(key, line)
  }
  const incomeLines = [...lines.values()].sort((a, b) => (a.owner ?? '').localeCompare(b.owner ?? '') || a.currency.localeCompare(b.currency))
  const arsIncome = incomeLines.filter((l) => l.currency === 'ARS').reduce((s, l) => s + l.amount, 0)
  const usdIncome = r2(incomeLines.filter((l) => l.currency === 'USD').reduce((s, l) => s + l.amount, 0))
  const rate = rates[month] ?? null
  const missingRate = usdIncome > 0 && !rate
  const incomeTotal = r2(arsIncome + (rate ? usdIncome * rate : 0))

  // ---- fixed expenses of the month
  const fixedLines = fixed.entries
    .filter((e) => e.month === month)
    .map((e) => ({ typeId: e.typeId, name: fixed.types.find((t) => t.id === e.typeId)?.name ?? '', amount: e.amount }))
    .filter((l) => l.name)
    .sort((a, b) => a.name.localeCompare(b.name, 'es-AR'))
  const fixedTotal = r2(fixedLines.reduce((s, l) => s + l.amount, 0))

  // ---- card statements due in the month
  const dueOf = (accountId: string, closing: string) => cycles.find((c) => c.accountId === accountId && c.closingDate === closing)?.dueDate ?? null
  const cards: Balance['cards'] = []
  const cardExpenses: Expense[] = []
  let cardsForeign = false
  for (const view of views) {
    for (const tab of view.tabs) {
      if (!tab.period || dueMonthOf(tab.period.end, dueOf(view.account.id, tab.period.end)) !== month) continue
      if (Object.keys(tab.totals).some((c) => c !== 'ARS' && c !== 'USD')) cardsForeign = true
      cards.push({ account: view.account, closing: tab.period.end, amount: tab.totals.ARS ?? 0, usd: tab.totals.USD ?? 0 })
      cardExpenses.push(...tab.cards.flatMap((c) => c.expenses))
    }
  }
  const cardsUsd = r2(cards.reduce((s, c) => s + c.usd, 0))
  const missingCardsRate = cardsUsd > 0 && !rate
  const cardsShared = sharedByPerson(cardExpenses, [], rate).total
  // ---- taxes of the statements due in the month: from the cycles, so the first cycle of an account (no period) counts too
  const taxes: Balance['taxes'] = []
  for (const view of views) {
    const due = cycles.filter(
      (c) => c.accountId === view.account.id && dueMonthOf(c.closingDate, c.dueDate) === month && (statementTaxes[cycleKey(c.accountId, c.closingDate)]?.lines.length ?? 0) > 0,
    )
    if (due.length > 0) taxes.push({ account: view.account, amount: r2(due.reduce((s, c) => s + netOf(statementTaxes[cycleKey(c.accountId, c.closingDate)]), 0)) })
  }
  const taxesTotal = r2(taxes.reduce((s, t) => s + t.amount, 0))
  const cardsTotal = r2(cards.reduce((s, c) => s + c.amount, 0) + (rate ? cardsUsd * rate : 0) - cardsShared + taxesTotal)

  // ---- savings (shown, not part of the balance)
  const sum = (list: Entry[]) => {
    const totals: Partial<Record<Currency, number>> = {}
    for (const e of list) totals[e.currency] = r2((totals[e.currency] ?? 0) + e.amount)
    return totals
  }

  const expensesTotal = r2(fixedTotal + cardsTotal)
  return {
    month,
    incomeLines,
    rate,
    rateInherited,
    usdIncome,
    incomeTotal,
    missingRate,
    fixed: fixedLines,
    fixedTotal,
    cards,
    cardsUsd,
    cardsShared,
    taxes,
    taxesTotal,
    cardsTotal,
    missingCardsRate,
    cardsForeign,
    expensesTotal,
    balance: r2(incomeTotal - expensesTotal),
    savedThisMonth: sum(savings.filter((s) => s.date.startsWith(month))),
    savedUntilNow: sum(savings.filter((s) => s.date.slice(0, 7) <= month)),
  }
}

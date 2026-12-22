import { ChevronDownIcon } from 'lucide-react'
import { useMemo, useState, type CSSProperties } from 'react'
import type { CardsData } from '@/cards/cardsApi'
import { CollapsibleCard } from '@/components/CollapsibleCard'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { buildBalance, dueMonthOf, type Balance } from '@/balance/balance'
import type { Rates } from '@/balance/ratesApi'
import type { MonthId } from '@/data/types'
import { buildAccountViews } from '@/expenses/statements'
import { addMonths, type FixedData } from '@/fixed/fixedApi'
import { buenosAiresDay } from '@/lib/dates'
import type { Expense } from '@/lib/expense'
import { formatMoney } from '@/lib/format'
import { useIsPhone } from '@/lib/useMediaQuery'
import { OWNERS, type Entry, type Owner } from '@/money/entries'
import { strings } from '@/strings'
import { cycleKey } from '@/cards/types'
import type { StatementTaxesMap } from '@/statementTaxes/types'

const s = strings.history
// The balance is the only coloured number. Its colour depends on how much of the month's income it is:
// the normal text colour at 0%, fully green at +100% (everything earned was saved) and fully red at -100%
// (the expenses were twice the income). In between, the colour is mixed in proportion.
const greenMix = 'text-[color:color-mix(in_srgb,#16a34a_var(--mix),var(--foreground))] dark:text-[color:color-mix(in_srgb,#4ade80_var(--mix),var(--foreground))]'
const redMix = 'text-[color:color-mix(in_srgb,#dc2626_var(--mix),var(--foreground))] dark:text-[color:color-mix(in_srgb,#f87171_var(--mix),var(--foreground))]'

/** The balance as a share of the income, from -1 to 1. With no income, any deficit counts as -100%. */
export function balanceRatio(balance: number, income: number): number {
  if (income <= 0) return balance < 0 ? -1 : 0
  return Math.max(-1, Math.min(1, balance / income))
}

const balanceColor = (balance: number, income: number): { className: string; style: CSSProperties; title: string } => {
  const ratio = balanceRatio(balance, income)
  return {
    className: ratio < 0 ? redMix : greenMix,
    style: { '--mix': `${Math.round(Math.abs(ratio) * 100)}%` } as CSSProperties,
    title: `${Math.round(ratio * 100)}% ${s.ofIncome}`,
  }
}

// Pesos income of one person in the month, with the dollars at the month's rate (without a rate they are left out).
const incomeOf = (b: Balance, owner: Owner) =>
  b.incomeLines.filter((l) => l.owner === owner).reduce((sum, l) => sum + (l.currency === 'ARS' ? l.amount : b.rate ? l.amount * b.rate : 0), 0)

// The note under the income total: no rate, or a rate copied from an earlier month that nobody confirmed.
const rateNote = (b: Balance) =>
  b.missingRate || b.missingCardsRate ? s.noRate : b.rateInherited && (b.usdIncome > 0 || b.cardsUsd > 0) ? s.inheritedRate : null

const money = (amount: number, currency: 'ARS' | 'USD' = 'ARS') => (amount === 0 ? '—' : formatMoney(amount, currency))

const balanceCell = (b: Balance) => {
  const color = balanceColor(b.balance, b.incomeTotal)
  return { className: `text-right font-semibold tabular-nums ${color.className}`, style: color.style, title: color.title }
}

// "Histórico": one row per month with the same columns as the spreadsheet, but all the fixed
// expenses in a single column. Each row is the balance of that month (see BalanceScreen).
export function HistoryScreen({
  expenses,
  cards,
  fixed,
  incomes,
  savings,
  rates,
  inheritedRates,
  statementTaxes,
}: {
  expenses: Expense[]
  cards: CardsData
  fixed: FixedData
  incomes: Entry[]
  savings: Entry[]
  rates: Rates
  inheritedRates: Set<MonthId>
  statementTaxes: StatementTaxesMap
}) {
  const views = useMemo(() => buildAccountViews(expenses, cards), [expenses, cards])
  const phone = useIsPhone()
  const [openMonth, setOpenMonth] = useState<string | null>(null)

  const rows = useMemo(() => {
    const current = buenosAiresDay(new Date()).slice(0, 7)
    const found = new Set<string>()
    for (const i of incomes) found.add(i.date.slice(0, 7))
    for (const e of savings) found.add(e.date.slice(0, 7))
    for (const e of fixed.entries) found.add(e.month)
    for (const view of views) {
      for (const tab of view.tabs) {
        if (!tab.period) continue
        const end = tab.period.end
        const due = cards.cycles.find((c) => c.accountId === view.account.id && c.closingDate === end)?.dueDate ?? null
        found.add(dueMonthOf(end, due))
      }
    }
    // A statement with only taxes (no purchase period, e.g. the first one of an account) still makes its due month a row.
    for (const c of cards.cycles) if ((statementTaxes[cycleKey(c.accountId, c.closingDate)]?.lines.length ?? 0) > 0) found.add(dueMonthOf(c.closingDate, c.dueDate))
    const months = [...found].filter((m) => m <= current).sort()
    if (months.length === 0) return []
    // Every month from the first one with data up to the current one, newest first.
    const all: string[] = []
    for (let m = months[0]; m <= current; m = addMonths(m, 1)) all.push(m)
    return all
      .reverse()
      .map((month) =>
        buildBalance({ month, incomes, savings, fixed, rates, rateInherited: inheritedRates.has(month), views, cycles: cards.cycles, statementTaxes }),
      )
  }, [incomes, savings, fixed, rates, inheritedRates, views, cards.cycles, statementTaxes])

  return (
    <CollapsibleCard title={s.title} tooltip={`${s.intro} ${s.note}`}>
      {rows.length === 0 ? (
        <p className="text-center text-muted-foreground">{s.empty}</p>
      ) : phone ? (
        // On a phone the wide table does not fit: one card per month, the balance on top and the rest when it is tapped.
        <ul className="grid gap-2">
          {rows.map((b) => {
            const open = openMonth === b.month
            const lines: [string, string][] = [
              ...OWNERS.map((owner): [string, string] => [s.incomeOf(owner), money(incomeOf(b, owner))]),
              [s.incomeTotal, money(b.incomeTotal)],
              [s.fixed, money(b.fixedTotal)],
              [s.cards, money(b.cardsTotal)],
              [s.savings, money(b.savedThisMonth.USD ?? 0, 'USD')],
            ]
            return (
              <li key={b.month} className="rounded-lg border">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => setOpenMonth(open ? null : b.month)}
                  className="flex min-h-12 w-full items-center gap-2 rounded-lg px-3 py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <ChevronDownIcon className={`size-4 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
                  <span className="flex-1 font-medium">{strings.gastos.monthLabel(b.month)}</span>
                  <span {...balanceCell(b)}>{formatMoney(b.balance, 'ARS')}</span>
                </button>
                {open && (
                  <dl className="grid gap-1 border-t px-3 py-2 text-sm">
                    {lines.map(([label, value]) => (
                      <div key={label} className="flex justify-between gap-3">
                        <dt className="text-muted-foreground">{label}</dt>
                        <dd className="tabular-nums">{value}</dd>
                      </div>
                    ))}
                    {rateNote(b) && <p className="text-xs text-amber-700 dark:text-amber-400">{rateNote(b)}</p>}
                  </dl>
                )}
              </li>
            )
          })}
        </ul>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{s.month}</TableHead>
              <TableHead className="text-right">{s.balance}</TableHead>
              {OWNERS.map((owner) => (
                <TableHead key={owner} className="text-right">
                  {s.incomeOf(owner)}
                </TableHead>
              ))}
              <TableHead className="text-right">{s.incomeTotal}</TableHead>
              <TableHead className="text-right">{s.fixed}</TableHead>
              <TableHead className="text-right">{s.cards}</TableHead>
              <TableHead className="text-right">{s.savings}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((b) => (
              <TableRow key={b.month}>
                <TableCell className="whitespace-nowrap font-medium">{strings.gastos.monthLabel(b.month)}</TableCell>
                <TableCell {...balanceCell(b)}>{formatMoney(b.balance, 'ARS')}</TableCell>
                {OWNERS.map((owner) => (
                  <TableCell key={owner} className="text-right tabular-nums">
                    {money(incomeOf(b, owner))}
                  </TableCell>
                ))}
                <TableCell className="text-right tabular-nums">
                  {money(b.incomeTotal)}
                  {rateNote(b) && <span className="block text-xs text-amber-700 dark:text-amber-400">{rateNote(b)}</span>}
                </TableCell>
                <TableCell className="text-right tabular-nums">{money(b.fixedTotal)}</TableCell>
                <TableCell className="text-right tabular-nums">{money(b.cardsTotal)}</TableCell>
                <TableCell className="text-right tabular-nums">{money(b.savedThisMonth.USD ?? 0, 'USD')}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </CollapsibleCard>
  )
}

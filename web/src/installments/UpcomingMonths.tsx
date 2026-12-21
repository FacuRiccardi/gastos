import { useCallback, useMemo, useState } from 'react'
import { CollapsibleCard } from '@/components/CollapsibleCard'
import { useToast } from '@/components/Toast'
import { useConfig, useDataStore } from '@/data/DataProvider'
import type { MonthId } from '@/data/types'
import { cardLabel } from '@/expenses/historyLogic'
import { PurchasesTable } from '@/expenses/PurchasesTable'
import { buenosAiresDay } from '@/lib/dates'
import type { Expense } from '@/lib/expense'
import { formatMoney } from '@/lib/format'
import { useSharing } from '@/shared/useSharing'
import { strings } from '@/strings'
import type { PlanEdit } from './types'
import { upcomingInstallments } from './upcoming'

const s = strings.upcoming

/** Sum per currency, rounded to cents. The pesos go first; any other currency follows on its own line. */
function totalsOf(expenses: Expense[]): string[] {
  const totals = new Map<string, number>()
  for (const e of expenses) totals.set(e.currency, Math.round(((totals.get(e.currency) ?? 0) + e.amount) * 100) / 100)
  return [...totals].sort(([a], [b]) => (a === 'ARS' ? -1 : b === 'ARS' ? 1 : a.localeCompare(b))).map(([currency, amount]) => formatMoney(amount, currency))
}

function Totals({ expenses }: { expenses: Expense[] }) {
  return (
    <span className="grid justify-items-end tabular-nums">
      {totalsOf(expenses).map((line) => (
        <span key={line}>{line}</span>
      ))}
    </span>
  )
}

// A card with the installments already committed for the coming months; tap a month to list them.
export function UpcomingMonths() {
  const config = useConfig()
  const plans = config.data?.plans
  const today = buenosAiresDay(new Date())
  const months = useMemo(() => (plans ? upcomingInstallments(plans, today) : new Map<MonthId, Expense[]>()), [plans, today])
  if (months.size === 0 || !config.data) return null
  return (
    <CollapsibleCard title={s.title}>
      <UpcomingList months={months} />
    </CollapsibleCard>
  )
}

function UpcomingList({ months }: { months: Map<MonthId, Expense[]> }) {
  const config = useConfig()
  const store = useDataStore()
  const baseSharing = useSharing()
  const toast = useToast()
  const [opened, setOpened] = useState<MonthId | null>(null)
  const [failed, setFailed] = useState(false)
  const plans = config.data?.plans
  const cards = config.data?.cards
  const { plansApi } = store

  const save = useCallback(
    (planId: string | undefined, edit: PlanEdit): Promise<void> => {
      const plan = plans?.find((p) => p.id === planId)
      if (!plan) return Promise.resolve()
      setFailed(false)
      const done = plansApi.setEdit(plan, edit).then(() => toast(strings.saved))
      done.catch(() => setFailed(true))
      return done
    },
    [plans, plansApi, toast],
  )
  // A future installment is not a purchase yet: category and share are written to its plan only.
  const onCategoryChange = useCallback((expense: Expense, categoryId: string | null) => void save(expense.installment?.plan, { category: categoryId }).catch(() => {}), [save])
  const sharing = useMemo(
    () => baseSharing && { people: baseSharing.people, api: { ...baseSharing.api, setShare: (expense: Expense, share: Parameters<typeof baseSharing.api.setShare>[1]) => save(expense.installment?.plan, { share }) } },
    [baseSharing, save],
  )
  const cardOf = useMemo(() => (cards ? (e: Expense) => cardLabel(e, cards) : undefined), [cards])

  return (
    <>
      <p className="text-sm text-muted-foreground">{s.subtitle}</p>
      {failed && (
        <p role="alert" className="rounded-md border border-destructive p-3 text-destructive">
          {strings.categories.saveError}
        </p>
      )}
      <ul className="grid gap-2">
        {[...months].map(([month, expenses]) => {
          const label = strings.gastos.monthLabel(month)
          const isOpen = opened === month
          return (
            <li key={month} className="rounded-lg border">
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpened(isOpen ? null : month)}
                className="flex w-full items-center justify-between gap-3 rounded-lg p-3 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 max-sm:min-h-11"
              >
                <span className="grid">
                  <span className="font-medium">{label}</span>
                  <span className="text-xs text-muted-foreground">{s.installments(expenses.length)}</span>
                </span>
                <Totals expenses={expenses} />
              </button>
              {isOpen && (
                <div className="grid gap-3 border-t p-3">
                  <PurchasesTable expenses={expenses} categories={config.data?.categories} onCategoryChange={onCategoryChange} cardOf={cardOf} sharing={sharing} />
                  <div className="flex items-start justify-between gap-3 font-medium">
                    <span>{s.monthTotal}</span>
                    <Totals expenses={expenses} />
                  </div>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </>
  )
}

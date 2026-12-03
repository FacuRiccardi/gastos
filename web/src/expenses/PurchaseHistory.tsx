import { useMemo, useState } from 'react'
import { CollapsibleCard } from '@/components/CollapsibleCard'
import { ListSkeleton } from '@/components/LoadingSkeletons'
import { ScreenError } from '@/components/ScreenError'
import { Button } from '@/components/ui/button'
import { useConfig, useMonths } from '@/data/DataProvider'
import { expensesOf } from '@/data/monthDoc'
import type { MonthData } from '@/data/types'
import { useSharing } from '@/shared/useSharing'
import { buenosAiresDay } from '@/lib/dates'
import type { Expense } from '@/lib/expense'
import { strings } from '@/strings'
import { cardLabel, historyMonths } from './historyLogic'
import { PurchasesTable } from './PurchasesTable'

const s = strings.purchaseHistory

type CategoryChange = (expense: Expense, categoryId: string | null) => void

// The list mounts only while the card is open, so a closed card reads nothing.
export function PurchaseHistory({ onCategoryChange }: { onCategoryChange: CategoryChange }) {
  return (
    <CollapsibleCard title={s.title}>
      <HistoryList onCategoryChange={onCategoryChange} />
    </CollapsibleCard>
  )
}

function HistoryList({ onCategoryChange }: { onCategoryChange: CategoryChange }) {
  const config = useConfig()
  const sharing = useSharing()
  const current = buenosAiresDay(new Date()).slice(0, 7)
  const all = useMemo(() => (config.data ? historyMonths(config.data.months, current) : null), [config.data, current])
  const [count, setCount] = useState(1)
  const months = useMonths(all ? all.slice(0, count) : null)

  // Reading one more month must not blank the purchases already on screen.
  const [shown, setShown] = useState<MonthData[] | null>(null)
  if (months.status === 'ready' && months.data !== shown) setShown(months.data)

  const more = all !== null && count < all.length
  const last = all?.[count - 1]
  const lastIsEmpty = months.status === 'ready' && !months.data?.some((m) => m.id === last && m.expenses.length > 0)
  if (lastIsEmpty && more) setCount(count + 1)

  const expenses = useMemo(() => (shown ? expensesOf(shown) : []), [shown])
  const cards = config.data?.cards
  const cardOf = useMemo(() => (cards ? (e: Expense) => cardLabel(e, cards) : undefined), [cards])

  const error = [config, months].find((l) => l.status === 'error')
  if (error) return <ScreenError>{error.error}</ScreenError>

  const loading = months.status !== 'ready' || (lastIsEmpty && more)
  if (expenses.length === 0) return loading ? <ListSkeleton /> : <p className="text-muted-foreground">{s.empty}</p>

  return (
    <>
      <PurchasesTable expenses={expenses} categories={config.data?.categories} onCategoryChange={onCategoryChange} cardOf={cardOf} sharing={sharing} />
      {more || loading ? (
        <Button variant="outline" className="justify-self-center" disabled={loading} onClick={() => setCount(count + 1)}>
          {s.loadPrevious}
        </Button>
      ) : (
        <p className="text-center text-sm text-muted-foreground">{s.noMore}</p>
      )}
    </>
  )
}

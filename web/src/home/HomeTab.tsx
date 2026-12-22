import { useMemo } from 'react'
import { findUnassignedCards } from '@/cards/cardLogic'
import { HomeSkeleton } from '@/components/LoadingSkeletons'
import { ScreenError } from '@/components/ScreenError'
import { useConfig, useMonths, useUncategorized } from '@/data/DataProvider'
import { capsOf, entriesOf, expensesOf, fixedOf, ratesOf } from '@/data/monthDoc'
import { homeMonths } from '@/data/monthsFor'
import { useSharing } from '@/shared/useSharing'
import { buenosAiresDay } from '@/lib/dates'
import type { Expense } from '@/lib/expense'
import { HomeScreen, type HomeTarget } from './HomeScreen'
import { pendingStatementTaxes } from '@/statementTaxes/logic'

export function HomeTab({
  onCategoryChange,
  onNavigate,
}: {
  onCategoryChange: (expense: Expense, categoryId: string | null) => void
  onNavigate: (tab: HomeTarget, month?: string) => void
}) {
  const config = useConfig()
  const uncategorized = useUncategorized()
  const sharing = useSharing()
  const today = buenosAiresDay(new Date())
  const ids = config.data ? homeMonths(config.data.cards, config.data.months, today) : null
  const months = useMonths(ids)

  const data = useMemo(() => {
    if (!config.data || !months.data) return null
    const m = months.data
    return {
      expenses: expensesOf(m),
      fixed: fixedOf(config.data.fixedTypes, m),
      incomes: entriesOf('incomes', m),
      caps: capsOf(m),
      rates: ratesOf(m),
      newCards: findUnassignedCards(config.data.seenCards, config.data.cards.cards, config.data.cards.accounts),
      // In memory: the cycles and the taxes come with the config, so checking the whole history reads nothing.
      pendingTaxes: pendingStatementTaxes(config.data.cards.cycles, config.data.cards.accounts, config.data.statementTaxes, today),
    }
  }, [config.data, months.data])

  const error = [config, months].find((l) => l.status === 'error')
  if (error) return <ScreenError>{error.error}</ScreenError>
  // A failed uncategorized read only hides its alert.
  if (!config.data || uncategorized.status === 'loading' || !data) return <HomeSkeleton />

  return (
    <HomeScreen
      expenses={data.expenses}
      cards={config.data.cards}
      fixed={data.fixed}
      categories={config.data.categories}
      incomes={data.incomes}
      caps={data.caps}
      rates={data.rates}
      uncategorizedCount={uncategorized.data?.length ?? 0}
      newCards={data.newCards}
      pendingTaxes={data.pendingTaxes}
      onCategoryChange={onCategoryChange}
      sharing={sharing}
      onNavigate={onNavigate}
    />
  )
}

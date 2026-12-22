import { useMemo, useState } from 'react'
import { ClosedCardsSkeleton, ListSkeleton } from '@/components/LoadingSkeletons'
import { ScreenError } from '@/components/ScreenError'
import { useConfig, useDataStore, useMonths } from '@/data/DataProvider'
import { entriesOf, fixedOf } from '@/data/monthDoc'
import { inheritSource } from '@/data/months'
import type { MonthId } from '@/data/types'
import { FixedScreen } from '@/fixed/FixedScreen'
import type { FixedType } from '@/fixed/fixedApi'
import { CapsScreen, type MonthCap } from '@/home/CapsScreen'
import { buenosAiresDay } from '@/lib/dates'
import { MoneyScreen } from '@/money/MoneyScreen'
import type { AppConfig } from '@/data/types'
import { initialTaxesMonth } from '@/statementTaxes/logic'
import { StatementTaxesScreen } from '@/statementTaxes/StatementTaxesScreen'
import { BudgetScreen, type BudgetSection } from './BudgetScreen'

const currentMonth = () => buenosAiresDay(new Date()).slice(0, 7)

function FixedCard({ types }: { types: FixedType[] }) {
  const store = useDataStore()
  const [month, setMonth] = useState(currentMonth)
  const months = useMonths([month])
  const data = useMemo(() => fixedOf(types, months.data ?? []), [types, months.data])
  if (months.status === 'error') return <ScreenError>{months.error}</ScreenError>
  return <FixedScreen data={data} api={store.fixedApi} isMonthLoaded={(m) => m === month && months.status === 'ready'} onMonthChange={setMonth} />
}

function MoneyCard() {
  const store = useDataStore()
  const months = useMonths('all')
  const data = useMemo(() => (months.data ? { incomes: entriesOf('incomes', months.data), savings: entriesOf('savings', months.data) } : null), [months.data])
  if (months.status === 'error') return <ScreenError>{months.error}</ScreenError>
  if (!data) return <ListSkeleton rows={4} />
  return <MoneyScreen incomes={data.incomes} savings={data.savings} incomesApi={store.entriesApi('incomes')} savingsApi={store.entriesApi('savings')} />
}

function CapsCard({ existing }: { existing: MonthId[] }) {
  const store = useDataStore()
  const [month, setMonth] = useState(currentMonth)
  // A month without a document shows what it would inherit when created, read from the month it would copy.
  const source = existing.includes(month) ? month : inheritSource(existing, month)
  const months = useMonths(source ? [source] : [])
  if (months.status === 'error') return <ScreenError>{months.error}</ScreenError>
  let cap: MonthCap | null = null
  if (months.data) {
    const read = months.data.find((m) => m.id === source)
    const amount = read?.cap ?? null
    cap = { amount, inherited: source === month ? (read?.capInherited ?? false) : amount !== null }
  }
  return <CapsScreen month={month} onMonthChange={setMonth} cap={cap} api={store.capsApi} />
}

// Reads only the config: the cycles, the accounts and the taxes already loaded.
function TaxesCard({ config, taxesMonth }: { config: AppConfig; taxesMonth?: MonthId | null }) {
  const store = useDataStore()
  const today = buenosAiresDay(new Date())
  const [month, setMonth] = useState(() => taxesMonth ?? initialTaxesMonth(config.cards.cycles, today))
  return (
    <StatementTaxesScreen
      month={month}
      onMonthChange={setMonth}
      accounts={config.cards.accounts}
      cycles={config.cards.cycles}
      taxes={config.statementTaxes}
      api={store.statementTaxesApi}
      today={today}
    />
  )
}

// `taxesMonth`: the month the taxes card opens on (the home view's alert points to the oldest pending statement).
export function BudgetTab({ initialOpen, taxesMonth }: { initialOpen?: BudgetSection | null; taxesMonth?: MonthId | null }) {
  const config = useConfig()
  if (config.status === 'error') return <ScreenError>{config.error}</ScreenError>
  if (!config.data) return <ClosedCardsSkeleton count={4} />
  return (
    <BudgetScreen
      fixed={<FixedCard types={config.data.fixedTypes} />}
      money={<MoneyCard />}
      caps={<CapsCard existing={config.data.months} />}
      taxes={<TaxesCard config={config.data} taxesMonth={taxesMonth} />}
      initialOpen={initialOpen}
    />
  )
}

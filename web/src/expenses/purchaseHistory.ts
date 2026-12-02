import type { CardsData } from '@/cards/cardsApi'
import { cardKey } from '@/cards/types'
import type { MonthId } from '@/data/types'
import type { Expense } from '@/lib/expense'

/** The months the history reads, in order: the current one (it may not exist yet), then the earlier ones. */
export function historyMonths(months: MonthId[], current: MonthId): MonthId[] {
  const earlier = [...new Set(months.filter((m) => m < current))].sort().reverse()
  return [current, ...earlier]
}

export function cardLabel(expense: Pick<Expense, 'cardLast4' | 'cardType'>, cards: CardsData): string {
  const key = cardKey({ last4: expense.cardLast4, type: expense.cardType })
  const card = cards.cards.find((c) => cardKey(c) === key)
  const account = card && cards.accounts.find((a) => a.id === card.accountId)
  return account ? `····${expense.cardLast4} · ${account.name}` : `····${expense.cardLast4}`
}

import type { Expense } from './expense'

// Only an approved purchase counts anywhere (totals, categories, shared, uncategorized).
export const counts = (e: Pick<Expense, 'status'>): boolean => e.status !== 'rejected' && e.status !== 'reversed'

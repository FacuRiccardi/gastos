import type { MonthId } from '@/data/types'
import type { Expense } from '@/lib/expense'
import { installmentAmounts, installmentDate } from './math'
import type { Plan } from './types'

/**
 * The installments of the active plans that are not purchases yet (`k > created`), as purchases, grouped by
 * calendar month in ascending order. Future months have no statement cut-offs, so the calendar month of the
 * installment date is the key. An overdue installment the job has not created yet is listed under its own month.
 * `today` is part of the contract with the ingestion service but not needed: what is created is already in `created`.
 */
export function upcomingInstallments(plans: Plan[], _today: string): Map<MonthId, Expense[]> {
  const byMonth = new Map<MonthId, Expense[]>()
  for (const plan of plans) {
    if (plan.status !== 'active') continue
    const amounts = installmentAmounts(plan.total, plan.count)
    for (let k = plan.created + 1; k <= plan.count; k++) {
      const date = installmentDate(plan.firstDate, k)
      const month = date.slice(0, 7)
      const at = new Date(`${date}T00:00:00-03:00`)
      const expense: Expense = {
        id: `${plan.id}_${k}`,
        month,
        purchaseDate: at,
        receivedAt: at,
        merchant: plan.merchant,
        amount: amounts[k - 1],
        currency: plan.currency,
        cardLast4: plan.cardLast4,
        cardType: plan.cardType,
        cardHolder: plan.cardHolder,
        status: 'approved',
        installment: { plan: plan.id, number: k, of: plan.count },
        categoryId: plan.categoryId,
        share: plan.share,
      }
      byMonth.set(month, [...(byMonth.get(month) ?? []), expense])
    }
  }
  for (const list of byMonth.values()) list.sort((a, b) => a.purchaseDate.getTime() - b.purchaseDate.getTime() || a.id.localeCompare(b.id))
  return new Map([...byMonth].sort(([a], [b]) => a.localeCompare(b)))
}

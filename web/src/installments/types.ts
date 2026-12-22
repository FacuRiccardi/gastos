import type { PurchaseRef } from '../data/backend'
import { monthOfDay } from '../data/months'
import type { Share } from '../shared/types'
import { installmentDate } from './math'

// An installment plan of config/installments; category and share come from its `edits`.
export type Plan = {
  id: string
  merchant: string
  total: number
  currency: string
  count: number
  cardLast4: string
  cardType: 'credit' | 'debit'
  cardHolder: string
  firstDate: string
  // How many installments are already purchases (1…created).
  created: number
  status: 'active' | 'cancelled'
  categoryId: string | null
  share: Share | null
}

export type PlanEdit = { category?: string | null; share?: Share | null }

export interface PlansApi {
  setEdit(plan: Plan, edit: PlanEdit): Promise<void>
}

/** Whether `id` is `<plan.id>_<k>`, an installment of `plan` (1 <= k <= count). */
export function isInstallmentOf(plan: Plan, id: string): boolean {
  if (!id.startsWith(`${plan.id}_`)) return false
  const k = id.slice(plan.id.length + 1)
  return /^[1-9]\d*$/.test(k) && Number(k) <= plan.count
}

/** The installments of `plan` already created: `<id>_1` … `<id>_<created>`, each in the month of its date. */
export function installmentRefs(plan: Plan): PurchaseRef[] {
  return Array.from({ length: plan.created }, (_, i) => ({ month: monthOfDay(installmentDate(plan.firstDate, i + 1)), id: `${plan.id}_${i + 1}` }))
}

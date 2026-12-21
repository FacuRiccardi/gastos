import type { Expense } from '@/lib/expense'
import { counts } from '@/lib/status'
import { strings } from '@/strings'
import type { Person } from './types'

const r2 = (n: number) => Math.round(n * 100) / 100

export function shareAmount(e: Expense): number {
  if (!e.share || !counts(e)) return 0
  return r2((e.amount * e.share.percent) / 100)
}

export function sharedByPerson(
  expenses: Expense[],
  people: Person[],
  rate: number | null,
): { total: number; people: { personId: string; name: string; amount: number }[] } {
  const net = new Map<string, number>()
  for (const e of expenses) {
    if (!e.share) continue
    const part = shareAmount(e)
    let pesos: number
    if (e.currency === 'ARS') pesos = part
    else if (e.currency === 'USD' && rate !== null) pesos = r2(part * rate)
    else continue
    net.set(e.share.personId, (net.get(e.share.personId) ?? 0) + pesos)
  }

  const names = new Map(people.map((p) => [p.id, p.name]))
  const rows = [...net]
    .map(([personId, amount]) => ({
      personId,
      name: names.get(personId) ?? strings.shared.unknownPerson,
      amount: r2(amount),
    }))
    .filter((row) => row.amount > 0)
    .sort((a, b) => b.amount - a.amount)

  return { total: r2(rows.reduce((sum, row) => sum + row.amount, 0)), people: rows }
}

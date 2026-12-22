import { cycleKey, type Account, type Cycle } from '@/cards/types'
import { currentGroupMonth } from '@/expenses/statements'
import type { StatementTaxes, StatementTaxesMap } from './types'

const r2 = (n: number) => Math.round(n * 100) / 100

/** Taxes minus refunds of a statement, in pesos. */
export function netOf(taxes: StatementTaxes | undefined): number {
  return r2((taxes?.lines ?? []).reduce((sum, l) => sum + (l.kind === 'tax' ? l.amount : -l.amount), 0))
}

/** A statement is closed from the day after its closing date: the closing day still belongs to the period. */
export function isClosed(cycle: Pick<Cycle, 'closingDate'>, today: string): boolean {
  return cycle.closingDate < today
}

export type PendingStatement = { account: Account; cycle: Cycle }

/** Closed statements with no tax lines and not marked as without taxes, oldest first. */
export function pendingStatementTaxes(cycles: Cycle[], accounts: Account[], taxes: StatementTaxesMap, today: string): PendingStatement[] {
  const byId = new Map(accounts.map((a) => [a.id, a]))
  const pending: PendingStatement[] = []
  for (const cycle of cycles) {
    const account = byId.get(cycle.accountId)
    if (!account || !isClosed(cycle, today)) continue
    const entry = taxes[cycleKey(cycle.accountId, cycle.closingDate)]
    if (entry && (entry.lines.length > 0 || entry.none)) continue
    pending.push({ account, cycle })
  }
  return pending.sort(
    (a, b) => a.cycle.closingDate.localeCompare(b.cycle.closingDate) || a.account.name.localeCompare(b.account.name, 'es-AR'),
  )
}

/** The month the taxes card opens on: that of the newest closed statement; without any, the current statement month. */
export function initialTaxesMonth(cycles: Cycle[], today: string): string {
  const closed = cycles.filter((c) => isClosed(c, today)).sort((a, b) => a.closingDate.localeCompare(b.closingDate))
  if (closed.length > 0) return closed[closed.length - 1].month
  const byAccount = new Map<string, Cycle[]>()
  for (const c of cycles) byAccount.set(c.accountId, [...(byAccount.get(c.accountId) ?? []), c])
  return currentGroupMonth([...byAccount.values()], today)
}

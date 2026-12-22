import { ChevronLeftIcon, ChevronRightIcon, Trash2Icon } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { dueDateOf } from '@/balance/balance'
import { cycleKey, type Account, type Cycle } from '@/cards/types'
import { useToast } from '@/components/Toast'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { MonthId } from '@/data/types'
import { addMonths } from '@/fixed/fixedApi'
import { formatMoney } from '@/lib/format'
import { parseAmount } from '@/money/entries'
import { strings } from '@/strings'
import { isClosed, netOf } from './logic'
import { NOTE_MAX, type StatementTaxes, type StatementTaxesApi, type StatementTaxesMap, type TaxKind } from './types'

const s = strings.taxes
const monthLabel = strings.gastos.monthLabel
const lowerMonth = (month: MonthId) => monthLabel(month).toLowerCase()
// `YYYY-MM-DD` → `DD/MM`.
const dayMonth = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`
const signed = (amount: number) => (amount < 0 ? `− ${formatMoney(-amount, 'ARS')}` : formatMoney(amount, 'ARS'))

// "Impuestos de tarjetas" (Presupuesto): the taxes and refunds of each account's statement of a month, loaded once it closed.
export function StatementTaxesScreen({
  month,
  onMonthChange,
  accounts,
  cycles,
  taxes,
  api,
  today,
}: {
  month: MonthId
  onMonthChange: (month: MonthId) => void
  accounts: Account[]
  cycles: Cycle[]
  taxes: StatementTaxesMap
  api: StatementTaxesApi
  today: string
}) {
  const sorted = [...accounts].sort((a, b) => a.name.localeCompare(b.name, 'es-AR'))
  return (
    <div className="grid gap-6">
      <div className="flex items-center gap-1">
        <Button variant="outline" size="icon-sm" aria-label={strings.fixed.nextMonth} onClick={() => onMonthChange(addMonths(month, 1))}>
          <ChevronLeftIcon />
        </Button>
        <span className="min-w-36 text-center font-medium" aria-live="polite">
          {monthLabel(month)}
        </span>
        <Button variant="outline" size="icon-sm" aria-label={strings.fixed.previousMonth} onClick={() => onMonthChange(addMonths(month, -1))}>
          <ChevronRightIcon />
        </Button>
      </div>
      {sorted.map((account) => {
        const cycle = cycles.find((c) => c.accountId === account.id && c.month === month)
        return (
          <section key={account.id} aria-label={account.name} className="grid gap-3">
            <div>
              <h3 className="font-semibold">{account.name}</h3>
              {cycle && (
                <p className="text-sm text-muted-foreground">
                  {s.statementDates(dayMonth(cycle.closingDate), dayMonth(dueDateOf(cycle.closingDate, cycle.dueDate)), lowerMonth(dueDateOf(cycle.closingDate, cycle.dueDate).slice(0, 7)))}
                </p>
              )}
            </div>
            {!cycle ? (
              <p className="text-sm text-muted-foreground">{s.noCycle(lowerMonth(month))}</p>
            ) : !isClosed(cycle, today) ? (
              <p className="text-sm text-muted-foreground">{s.open(lowerMonth(month), dayMonth(cycle.closingDate))}</p>
            ) : (
              <StatementLines key={cycleKey(cycle.accountId, cycle.closingDate)} cycleId={cycleKey(cycle.accountId, cycle.closingDate)} taxes={taxes[cycleKey(cycle.accountId, cycle.closingDate)]} api={api} />
            )}
          </section>
        )
      })}
    </div>
  )
}

function StatementLines({ cycleId, taxes, api }: { cycleId: string; taxes: StatementTaxes | undefined; api: StatementTaxesApi }) {
  const id = useId()
  const toast = useToast()
  const [kind, setKind] = useState<TaxKind>('tax')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const lines = taxes?.lines ?? []

  async function run(write: () => Promise<unknown>) {
    setPending(true)
    setProblem(null)
    try {
      await write()
      toast(strings.saved)
      return true
    } catch {
      setProblem(s.apiError)
      return false
    } finally {
      setPending(false)
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    const value = parseAmount(amount)
    if (value === null) return setProblem(s.invalidAmount)
    const clean = note.trim()
    if (clean.length > NOTE_MAX) return setProblem(s.noteTooLong)
    const ok = await run(() => api.addLine(cycleId, { kind, amount: value, ...(clean ? { note: clean } : {}) }))
    if (ok) {
      setAmount('')
      setNote('')
    }
  }

  return (
    <div className="grid gap-3">
      {lines.length > 0 ? (
        <ul className="grid gap-1 text-sm">
          {lines.map((l) => (
            <li key={l.id} className="flex items-center gap-2">
              <span className="w-24 shrink-0 text-muted-foreground">{s.kinds[l.kind]}</span>
              <span className="min-w-0 flex-1 truncate">{l.note ?? ''}</span>
              <span className={`tabular-nums ${l.kind === 'refund' ? 'text-green-600 dark:text-green-500' : ''}`}>{signed(l.kind === 'refund' ? -l.amount : l.amount)}</span>
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={pending}
                aria-label={s.removeAria(s.kinds[l.kind], l.note ?? formatMoney(l.amount, 'ARS'))}
                onClick={() => void run(() => api.removeLine(cycleId, l.id))}
              >
                <Trash2Icon />
              </Button>
            </li>
          ))}
          <li className="flex items-center gap-2 border-t pt-1 font-medium">
            <span className="flex-1">{s.net}</span>
            <span className="tabular-nums">{signed(netOf(taxes))}</span>
            <span className="w-8" aria-hidden />
          </li>
        </ul>
      ) : taxes?.none ? (
        <div className="flex items-center gap-2 text-sm">
          <span>{s.none}</span>
          <Button variant="outline" size="sm" disabled={pending} onClick={() => void run(() => api.setNone(cycleId, false))}>
            {s.unmarkNone}
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{s.noLines}</span>
          <Button variant="outline" size="sm" disabled={pending} onClick={() => void run(() => api.setNone(cycleId, true))}>
            {s.markNone}
          </Button>
        </div>
      )}
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <div className="grid gap-1">
          <label htmlFor={`${id}-kind`} className="text-sm font-medium">
            {s.kindLabel}
          </label>
          <select
            id={`${id}-kind`}
            value={kind}
            onChange={(e) => setKind(e.target.value as TaxKind)}
            className="h-8 max-sm:h-11 rounded-lg border border-input bg-transparent px-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm dark:bg-input/30"
          >
            <option value="tax">{s.kinds.tax}</option>
            <option value="refund">{s.kinds.refund}</option>
          </select>
        </div>
        <div className="grid gap-1">
          <label htmlFor={`${id}-amount`} className="text-sm font-medium">
            {s.amountLabel}
          </label>
          <Input id={`${id}-amount`} inputMode="decimal" placeholder="0,00" className="w-32" value={amount} aria-invalid={problem === s.invalidAmount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div className="grid min-w-40 flex-1 gap-1">
          <label htmlFor={`${id}-note`} className="text-sm font-medium">
            {s.noteLabel}
          </label>
          <Input id={`${id}-note`} value={note} aria-invalid={problem === s.noteTooLong} onChange={(e) => setNote(e.target.value)} />
        </div>
        <Button type="submit" disabled={pending}>
          {s.add}
        </Button>
      </form>
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
    </div>
  )
}

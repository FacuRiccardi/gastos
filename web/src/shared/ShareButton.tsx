import { UsersIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatMoney } from '@/lib/format'
import type { Expense } from '@/lib/expense'
import { strings } from '@/strings'
import { shareAmount } from './sharedTotals'
import type { Person, Sharing } from './types'

const s = strings.shared

const parsePercent = (text: string): number | null => {
  if (!/^\d{1,3}$/.test(text)) return null
  const n = Number(text)
  return n >= 1 && n <= 100 ? n : null
}

// The Dialog mounts on the first tap: every mounted one costs work that grows with the rows.
export function ShareButton({ expense, sharing }: { expense: Expense; sharing: Sharing }) {
  const [active, setActive] = useState(false)
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={s.shareAria(expense.merchant)}
        aria-pressed={!!expense.share}
        className={expense.share ? 'text-foreground' : 'text-muted-foreground'}
        onClick={() => {
          setActive(true)
          setOpen(true)
        }}
      >
        <UsersIcon />
      </Button>
      {active && (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent>
            <ShareForm expense={expense} sharing={sharing} onClose={() => setOpen(false)} />
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}

// Mounted only while the dialog is open, so it starts from the purchase each time.
function ShareForm({ expense, sharing, onClose }: { expense: Expense; sharing: Sharing; onClose: () => void }) {
  const [personId, setPersonId] = useState<string | null>(expense.share?.personId ?? null)
  const [percentText, setPercentText] = useState(String(expense.share?.percent ?? 50))
  const [added, setAdded] = useState<Person[]>([])
  const [adding, setAdding] = useState(sharing.people.length === 0)
  const [newName, setNewName] = useState('')
  const percentId = useId()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const percent = parsePercent(percentText)
  const people = [...sharing.people, ...added.filter((a) => !sharing.people.some((p) => p.id === a.id))]
  const items = people.map((p) => ({ value: p.id, label: p.name }))

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setFailed(false)
    try {
      await work()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  const addPerson = () =>
    run(async () => {
      const id = await sharing.api.createPerson(newName)
      setAdded((a) => [...a, { id, name: newName.trim() }])
      setPersonId(id)
      setAdding(false)
      setNewName('')
    })

  const save = () =>
    run(async () => {
      await sharing.api.setShare(expense, { personId: personId!, percent: percent! })
      onClose()
    })

  const remove = () =>
    run(async () => {
      await sharing.api.setShare(expense, null)
      onClose()
    })

  return (
    <>
      <DialogHeader>
        <DialogTitle>{s.title}</DialogTitle>
      </DialogHeader>
      <div className="grid gap-4">
        {adding ? (
          <div className="flex gap-2">
            <Input
              aria-label={s.newPersonAria}
              placeholder={s.newPersonPlaceholder}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <Button type="button" variant="outline" disabled={busy || newName.trim() === ''} onClick={addPerson}>
              {s.confirmPerson}
            </Button>
          </div>
        ) : (
          <div className="flex gap-2">
            <Select items={items} value={personId} onValueChange={(v) => setPersonId(v)}>
              <SelectTrigger aria-label={s.person} className="min-w-0 flex-1">
                <SelectValue placeholder={s.choosePerson} />
              </SelectTrigger>
              <SelectContent>
                {items.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="button" variant="outline" onClick={() => setAdding(true)}>
              {s.addPerson}
            </Button>
          </div>
        )}
        <div className="flex items-center gap-2">
          <label htmlFor={percentId} className="shrink-0">
            {s.percent}
          </label>
          <Input
            id={percentId}
            inputMode="numeric"
            className="w-20"
            value={percentText}
            onChange={(e) => setPercentText(e.target.value)}
          />
          <span className="text-muted-foreground">%</span>
          {percent !== null && (
            <span className="ml-auto tabular-nums">{`= ${formatMoney(shareAmount({ ...expense, share: { personId: personId ?? '', percent } }), expense.currency)}`}</span>
          )}
        </div>
        {failed && (
          <p role="alert" className="text-sm text-destructive">
            {s.saveError}
          </p>
        )}
      </div>
      <DialogFooter>
        {expense.share && (
          <Button type="button" variant="outline" disabled={busy} onClick={remove}>
            {s.remove}
          </Button>
        )}
        <Button type="button" disabled={busy || personId === null || percent === null} onClick={save}>
          {s.save}
        </Button>
      </DialogFooter>
    </>
  )
}

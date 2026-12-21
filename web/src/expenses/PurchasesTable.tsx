import { memo } from 'react'
import { CategoryPicker } from '@/categories/CategoryPicker'
import type { Category } from '@/categories/types'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatDate, formatMoney } from '@/lib/format'
import type { Expense } from '@/lib/expense'
import { counts } from '@/lib/status'
import { ShareButton } from '@/shared/ShareButton'
import type { Sharing } from '@/shared/types'
import { strings } from '@/strings'

type RowProps = {
  // When given, each purchase shows its category tag (click it to change it).
  categories?: Category[]
  onCategoryChange?: (expense: Expense, categoryId: string | null) => void
  // When given, a card column; on a phone the card goes after the date.
  cardOf?: (expense: Expense) => string
  // When given, each approved purchase can be shared with a person.
  sharing?: Sharing
}

// Date / merchant / amount rows. A purchase that does not count (rejected or reversed) is greyed and badged.
export function PurchasesTable({ expenses, categories, onCategoryChange, cardOf, sharing }: RowProps & { expenses: Expense[] }) {
  return (
    <Table className="max-sm:block">
      {/* On a phone each purchase is a small card (merchant and amount, the date under it), so the header goes. */}
      <TableHeader className="max-sm:hidden">
        <TableRow>
          <TableHead>{strings.expenses.columns.date}</TableHead>
          {cardOf && <TableHead>{strings.expenses.columns.card}</TableHead>}
          <TableHead>{strings.expenses.columns.merchant}</TableHead>
          <TableHead className="text-right">{strings.expenses.columns.amount}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody className="max-sm:block">
        {expenses.map((expense) => (
          <PurchaseRow key={expense.id} expense={expense} categories={categories} onCategoryChange={onCategoryChange} cardOf={cardOf} sharing={sharing} />
        ))}
      </TableBody>
    </Table>
  )
}

// Memoized so a long list only renders the rows that are new or changed (keep the props stable).
const PurchaseRow = memo(function PurchaseRow({ expense, categories, onCategoryChange, cardOf, sharing }: RowProps & { expense: Expense }) {
  const rejected = expense.status === 'rejected'
  const reversed = expense.status === 'reversed'
  const sharable = sharing && counts(expense)
  return (
    <TableRow
      className={`max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-center max-sm:gap-x-3 max-sm:py-1 ${!counts(expense) ? 'text-muted-foreground' : ''}`}
    >
      <TableCell className="max-sm:col-start-1 max-sm:row-start-2 max-sm:py-1 max-sm:text-xs max-sm:text-muted-foreground">
        {formatDate(expense.purchaseDate)}
        {cardOf && <span className="sm:hidden"> · {cardOf(expense)}</span>}
      </TableCell>
      {cardOf && <TableCell className="whitespace-nowrap max-sm:hidden">{cardOf(expense)}</TableCell>}
      <TableCell className="max-sm:col-start-1 max-sm:row-start-1 max-sm:py-1">
        {/* The name and its tags share a line; they wrap only when the screen is too narrow. */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>{expense.merchant}</span>
          {expense.installment && <Badge variant="secondary">{strings.gastos.installmentBadge(expense.installment.number, expense.installment.of)}</Badge>}
          {rejected && <Badge variant="destructive">{strings.expenses.rejected}</Badge>}
          {reversed && <Badge variant="destructive">{strings.gastos.reversed}</Badge>}
          {categories && (
            <CategoryPicker
              categories={categories}
              categoryId={expense.categoryId}
              merchant={expense.merchant}
              onChange={(categoryId) => onCategoryChange?.(expense, categoryId)}
            />
          )}
          {sharable && expense.share && (
            <span className="text-xs text-muted-foreground">
              {strings.shared.summary(expense.share.percent, sharing.people.find((p) => p.id === expense.share?.personId)?.name ?? strings.shared.unknownPerson)}
            </span>
          )}
        </div>
      </TableCell>
      <TableCell className="text-right tabular-nums max-sm:col-start-2 max-sm:row-span-2 max-sm:row-start-1 max-sm:text-base max-sm:font-medium">
        <div className="flex items-center justify-end gap-1">
          {formatMoney(expense.amount, expense.currency)}
          {sharable && <ShareButton expense={expense} sharing={sharing} />}
        </div>
      </TableCell>
    </TableRow>
  )
})

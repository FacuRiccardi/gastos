import { ChevronDownIcon } from 'lucide-react'
import { useState } from 'react'
import { Select, SelectContent, SelectItem, SelectTrigger, selectTriggerClassName } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { strings } from '@/strings'
import { CategoryDot, categoryTagStyle } from './CategoryTag'
import type { Category } from './types'

const NONE = 'none'

const tagClassName = (categorized: boolean) =>
  categorized
    ? 'h-5! w-fit gap-1.5 rounded-full px-2 py-0 text-xs max-sm:h-9! max-sm:px-3 max-sm:text-sm max-sm:relative max-sm:before:absolute max-sm:before:-inset-y-1 max-sm:before:inset-x-0 max-sm:before:content-[""]'
    : 'h-5! w-fit gap-1.5 rounded-full border-destructive/30 bg-destructive/10 px-2 py-0 text-xs text-destructive max-sm:h-9! max-sm:px-3 max-sm:text-sm max-sm:relative max-sm:before:absolute max-sm:before:-inset-y-1 max-sm:before:inset-x-0 max-sm:before:content-[""]'

// The tag of a purchase; clicking it opens the list to change it.
export function CategoryPicker({
  categories,
  categoryId,
  merchant,
  allowNone = true,
  ariaLabel,
  onChange,
}: {
  categories: Category[]
  categoryId: string | null | undefined
  merchant: string
  // The dictionary has no "uncategorized" option: a merchant always maps to a category.
  allowNone?: boolean
  ariaLabel?: string
  onChange: (categoryId: string | null) => void
}) {
  // Every mounted Select costs work that grows with how many there are, so the real one mounts on the first click.
  const [active, setActive] = useState(false)
  const current = categories.find((c) => c.id === categoryId) ?? null
  const label = ariaLabel ?? strings.categories.changeAria(merchant)
  const style = current ? categoryTagStyle(current.color) : undefined
  const tag = current ? (
    <>
      <CategoryDot color={current.color} />
      {current.name}
    </>
  ) : (
    strings.categories.uncategorized
  )

  if (!active) {
    return (
      <button
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={false}
        aria-label={label}
        data-slot="select-trigger"
        data-size="default"
        className={cn(selectTriggerClassName, tagClassName(current !== null))}
        style={style}
        onClick={() => setActive(true)}
      >
        {tag}
        <ChevronDownIcon className="pointer-events-none size-4 text-muted-foreground" />
      </button>
    )
  }

  // Archived categories are not offered, but a purchase that already has one keeps showing it.
  const offered = categories.filter((c) => !c.archived || c.id === current?.id)
  const items = [{ value: NONE, label: strings.categories.uncategorized }, ...offered.map((c) => ({ value: c.id, label: c.name }))]
  return (
    <Select items={items} value={current?.id ?? NONE} defaultOpen onValueChange={(v) => onChange(v === NONE || v === null ? null : v)}>
      <SelectTrigger aria-label={label} className={tagClassName(current !== null)} style={style}>
        {tag}
      </SelectTrigger>
      <SelectContent>
        {items.filter((item) => allowNone || item.value !== NONE).map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {/* The dot and the name share one line, centred on each other. */}
            <span className="flex items-center gap-2">
              {item.value !== NONE && <CategoryDot color={categories.find((c) => c.id === item.value)!.color} />}
              {item.label}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

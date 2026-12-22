// Installment amounts and dates shared with the ingestion service. They must stay identical to src/installments.js.

const toCents = (amount: number) => Math.round(amount * 100)

/** Splits `total` in `count` installments in integer cents; the last one absorbs the remainder. */
export function installmentAmounts(total: number, count: number): number[] {
  const totalCents = toCents(total)
  const each = Math.floor(totalCents / count)
  const amounts: number[] = Array(count).fill(each / 100)
  amounts[count - 1] = (totalCents - (count - 1) * each) / 100
  return amounts
}

/** Date of installment `k` (1-based): the purchase day of month, k-1 months later, clamped to the month's last day. */
export function installmentDate(firstDate: string, k: number): string {
  const [year, month, day] = firstDate.split('-').map(Number)
  const monthIndex = month - 1 + (k - 1)
  const y = year + Math.floor(monthIndex / 12)
  const m = (monthIndex % 12) + 1
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const d = Math.min(day, lastDay)
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

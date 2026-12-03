import type { Share } from '../shared/types'

export type Expense = {
  id: string
  // Its month document: the Buenos Aires month of `purchaseDate` ('YYYY-MM').
  month: string
  purchaseDate: Date
  receivedAt: Date
  merchant: string
  amount: number
  currency: string
  cardLast4: string
  cardType: 'credit' | 'debit'
  cardHolder: string
  status?: 'approved' | 'rejected'
  // Id of a document of the `categories` collection; absent when the purchase is uncategorized.
  categoryId?: string | null
  // What part of the purchase is not ours; absent or null when it is not shared.
  share?: Share | null
}

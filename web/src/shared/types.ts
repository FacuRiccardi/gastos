import type { Expense } from '../lib/expense'

export type Person = { id: string; name: string }
// The part of a purchase that is not ours: what `percent` of it belongs to `personId`.
export type Share = { personId: string; percent: number }

export interface SharingApi {
  // Reuses the person with the same name, ignoring case and accents.
  createPerson(name: string): Promise<string>
  // null = not shared
  setShare(expense: Expense, share: Share | null): Promise<void>
}

export type Sharing = { people: Person[]; api: SharingApi }

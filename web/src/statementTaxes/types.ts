// Taxes and tax refunds the bank adds to a statement, loaded by hand. No `@/` imports: the root emulator tests import this file.

export type TaxKind = 'tax' | 'refund'

/** One line of a statement: the sign comes from `kind`, the amount is always positive (pesos). */
export type TaxLine = { id: string; kind: TaxKind; amount: number; note?: string }

export type NewTaxLine = Omit<TaxLine, 'id'>

/** `none`: the statement has no taxes (marked by hand, so it is not pending). Ignored when there are lines. */
export type StatementTaxes = { lines: TaxLine[]; none: boolean }

/** By cycle key (`cycleKey(accountId, closingDate)`). */
export type StatementTaxesMap = Record<string, StatementTaxes>

export interface StatementTaxesApi {
  addLine(cycleId: string, line: NewTaxLine): Promise<string>
  removeLine(cycleId: string, lineId: string): Promise<void>
  setNone(cycleId: string, none: boolean): Promise<void>
}

export const NOTE_MAX = 60

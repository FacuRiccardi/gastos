# Histórico de compras Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A collapsed "Histórico de compras" card in the Gastos tab that lists every purchase newest first, one month document at a time.

**Architecture:** The card's content mounts only when open (`CollapsibleCard` renders children only when open), so closed means no reads. The content keeps a count `n` of months requested from `historyMonths(...)` and reads them with `useMonths`; an empty last month auto-advances `n`. Rows reuse `PurchasesTable` with a new optional card column.

**Tech Stack:** React 19, TypeScript, Vitest + Testing Library, the app's `DataStore`/`useMonths` cache.

**Spec:** `docs/superpowers/specs/2026-12-02-purchase-history-design.md`

## Global Constraints

- All copy in Spanish through `web/src/strings.ts` (`strings.history...` is taken: use `strings.purchaseHistory`).
- Title: "Histórico de compras". Button: "Cargar movimientos del mes anterior". End: "No hay compras anteriores".
- Card label: `····1234` plus ` · <account name>` when the card is assigned to an existing account.
- Code comments per the global rule: default none, never more than two lines.
- Commits without any Claude/AI attribution trailer.

## Review Focus

- The current month has no document yet (start of month): list must advance to the previous month instead of showing nothing.
- Several consecutive empty months: auto-advance chains until purchases appear or the list ends, without user clicks.
- Loading the next month must not blank the already-shown list (`useMonths` returns loading for a new id set).
- Changing a category from the history updates the row in place (cache write) without collapsing the list.
- Months after the current one in `config.months` are never requested.

---

### Task 1: Month list and card label

**Files:**
- Create: `web/src/expenses/purchaseHistory.ts`
- Test: `web/src/expenses/purchaseHistory.test.ts`

**Interfaces:**
- Produces: `historyMonths(months: MonthId[], current: MonthId): MonthId[]` — `current` first, then every month of `months` strictly before it, newest first, no duplicates.
- Produces: `cardLabel(expense: Pick<Expense, 'cardLast4' | 'cardType'>, cards: CardsData): string`

- [ ] **Step 1: Failing tests**
  - `historyMonths(['2026-09','2026-11','2026-12','2027-01'], '2026-12')` → `['2026-12','2026-11','2026-09']`
  - `historyMonths(['2026-10'], '2026-12')` → `['2026-12','2026-10']`
  - `cardLabel` with a card `1234/credit` in account `Visa Galicia` → `'····1234 · Visa Galicia'`; unknown card → `'····1234'`; card whose account was deleted → `'····1234'`; same last4 with the other type does not match.
- [ ] **Step 2:** `npx vitest run src/expenses/purchaseHistory.test.ts` → FAIL (module missing)
- [ ] **Step 3:** Implement (match cards with `cardKey`).
- [ ] **Step 4:** same command → PASS
- [ ] **Step 5:** Commit `feat(web): list the history months and label purchase cards`

### Task 2: Card column in PurchasesTable

**Files:**
- Modify: `web/src/expenses/PurchasesTable.tsx`, `web/src/strings.ts` (`expenses.columns.card: 'Tarjeta'`)
- Test: `web/src/expenses/PurchasesTable.test.tsx`

**Interfaces:**
- Produces: optional prop `cardOf?: (expense: Expense) => string`. When given, a "Tarjeta" column between Fecha and Comercio; on phones the label goes on the date line, after the date.

- [ ] **Step 1: Failing tests:** with `cardOf={() => '····1234 · Visa'}` the row contains `'····1234 · Visa'` and a `Tarjeta` column header exists; without it there is no `Tarjeta` header.
- [ ] **Step 2:** `npx vitest run src/expenses/PurchasesTable.test.tsx` → FAIL
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** → PASS
- [ ] **Step 5:** Commit `feat(web): optional card column in the purchases table`

### Task 3: PurchaseHistory card wired into Gastos

**Files:**
- Create: `web/src/expenses/PurchaseHistory.tsx`
- Modify: `web/src/expenses/ExpensesTab.tsx`, `web/src/strings.ts`
- Test: `web/src/expenses/PurchaseHistory.test.tsx`

**Interfaces:**
- Consumes: `historyMonths`, `cardLabel` (Task 1); `PurchasesTable` `cardOf` (Task 2); `useMonths`, `useConfig`.
- Produces: `PurchaseHistory({ onCategoryChange }: { onCategoryChange: (expense: Expense, categoryId: string | null) => void })`, rendered by `ExpensesTab` below `MonthExpenses` (also when config shows no accounts).
- Strings: `purchaseHistory: { title, loadPrevious, noMore, empty: 'Todavía no hay compras.' }`

Behaviour: `n` starts at 1; ids = `historyMonths(config.months, currentBAmonth).slice(0, n)`. Keep the last ready data in state so a pending read leaves the list visible and only the button shows loading (disabled). When ready and the month `ids[n-1]` has no expenses (or no document) and `n < list.length`, advance `n` in an effect. Button visible while `n < list.length`; otherwise `noMore` (or `empty` when no purchase at all). Expenses `expensesOf(data)`.

- [ ] **Step 1: Failing tests** (render inside `DataProvider` with `new DataStore(createFakeBackend({ config, months }))`, fake timers off, `vi.setSystemTime(new Date('2026-12-15T15:00:00Z'))`):
  - collapsed: no `month:` read in `backend.reads`, no rows.
  - open: shows the 2026-12 purchases only; `backend.reads` has `month:2026-12` and no `month:2026-11`.
  - click "Cargar movimientos del mes anterior": 2026-11 rows appended after 2026-12 rows (DOM order).
  - with months `['2026-09','2026-12']` and 2026-12 absent from seeded docs... seed 2026-12 empty and 2026-10/11 missing: opening shows 2026-09 rows without clicks and then `noMore`.
  - row shows `····1234 · Visa` for a card assigned to account `Visa`.
- [ ] **Step 2:** `npx vitest run src/expenses/PurchaseHistory.test.tsx` → FAIL
- [ ] **Step 3:** Implement and wire into `ExpensesTab`.
- [ ] **Step 4:** → PASS; then `npm test`, `npm run lint`, `npx tsc -b` in `web/` all clean.
- [ ] **Step 5:** Commit `feat(web): purchase history card in the Gastos tab`

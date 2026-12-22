# Impuestos y devoluciones de cada resumen — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the household load, per statement (account + closing), the taxes and tax refunds the bank adds, count their net in Balance only, load them from a new Presupuesto card, and warn in Inicio about closed statements whose taxes are not loaded.

**Architecture:** A new config document `config/statementTaxes` (`items.<cycleId>.lines.<lineId>` + `items.<cycleId>.none`) is read with the rest of the config at startup, so every check runs in memory. Pure logic (net, closed, pending) lives in a new `web/src/statementTaxes/` module; Balance adds a per-account "Impuestos" row; Presupuesto gets a fourth card; Inicio gets one more alert. Inicio and Gastos totals are untouched.

**Tech Stack:** React 19, TypeScript, Vite, Tailwind v4, shadcn/ui, vitest + Testing Library (web); Firestore rules tests with the emulator (root, needs Java).

**Spec:** `docs/superpowers/specs/2026-12-22-statement-taxes-design.md` (Spanish). Read it before any task.

## Global Constraints

- Work on branch `feat/statement-taxes` off `main`. `scripts/convert-installments.js` has an unrelated uncommitted change: never stage it.
- The cycle id is `cycleKey(accountId, closingDate)` from `web/src/cards/types.ts` (`acc1_2026-03-05`).
- Amounts are pesos only, `> 0`, at most 2 decimals, parsed with `parseAmount` (`web/src/money/entries.ts`). The sign comes from `kind`: net = Σ`tax` − Σ`refund`, may be negative.
- A cycle is closed when `closingDate < today` (Buenos Aires day, `buenosAiresDay(new Date())`); the closing day itself is still open.
- A statement is pending when its cycle exists, is closed, has no lines and has no `none`. `none` is ignored when there are lines.
- Taxes never touch `statements.ts` (`buildAccountViews`, `computeTotalToPay`), `homePeriods`, `monthsFor`, `CategoryCharts`, `sharedTotals`, the cap or the categories.
- In Balance taxes are added to `cardsTotal`, never to `cardsShared`, and do not depend on the exchange rate.
- No new reads beyond one more config document in `readConfig` (8 instead of 7).
- User-facing copy is Spanish and lives in `web/src/strings.ts`; code, comments and commit messages in English, conventional commits (`feat(web): …`), ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Files imported by the root emulator tests (`web/src/data/backend.ts`, `monthDoc.ts`, `firestoreBackend.ts`, `web/src/cards/types.ts`, and the new `web/src/statementTaxes/types.ts`) use relative imports, no `@/`.

## Review Focus

1. **A statement that only has refunds** → negative net; Balance shows "− $ x" and `cardsTotal` goes down. Test in Task 3.
2. **Taxes on the first cycle of an account** (no purchase period, no Balance card row that month) → the "Impuestos" row still appears and counts, and History lists that due month. Test in Task 3.
3. **A cycle deleted after loading lines, then reloaded with the same closing date** → lines are not counted while it is gone (Balance, alert) and come back after. Test in Task 3 (Balance ignores lines whose cycle does not exist) and Task 2 (deleteCycle leaves `statementTaxes` alone).
4. **Closing day itself** → still open: not pending, form not shown. Test in Task 1 and Task 4.
5. **`none` set, then a line added, then the line removed** → the statement goes back to "Sin impuestos" (not pending), without the user re-marking it. Test in Task 1.

---

## File Structure

| File | Responsibility |
|---|---|
| `web/src/statementTaxes/types.ts` (new) | `TaxLine`, `StatementTaxes`, `StatementTaxesApi` types |
| `web/src/statementTaxes/logic.ts` (new) | `netOf`, `isClosed`, `pendingStatementTaxes`, `initialTaxesMonth` |
| `web/src/statementTaxes/StatementTaxesScreen.tsx` (new) | The Presupuesto card content |
| `web/src/data/*` | Read the doc with the config; backend writes; DataStore api |
| `firestore.rules`, `test/rules.months.test.js`, `test/rules.backend-firestore.test.ts` | Allow the doc; tests |
| `web/src/balance/balance.ts`, `BalanceScreen.tsx`, `BalanceTab.tsx`, `web/src/history/HistoryScreen.tsx` | Balance rows and History months |
| `web/src/budget/BudgetScreen.tsx`, `BudgetTab.tsx`, `web/src/App.tsx` | Fourth card, navigation with a month |
| `web/src/home/HomeScreen.tsx`, `HomeTab.tsx` | The alert |
| `web/src/cards/CyclesSection.tsx`, `CardsScreen.tsx` | Delete warning |
| `web/src/strings.ts`, `README.md` | Copy, docs |

---

### Task 1: Types and pure logic

**Files:**
- Create: `web/src/statementTaxes/types.ts`, `web/src/statementTaxes/logic.ts`
- Test: `web/src/statementTaxes/logic.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // types.ts (relative imports only)
  export type TaxKind = 'tax' | 'refund'
  export type TaxLine = { id: string; kind: TaxKind; amount: number; note?: string }
  export type NewTaxLine = Omit<TaxLine, 'id'>
  export type StatementTaxes = { lines: TaxLine[]; none: boolean }
  export type StatementTaxesMap = Record<string, StatementTaxes> // key: cycleKey
  export interface StatementTaxesApi {
    addLine(cycleId: string, line: NewTaxLine): Promise<string>
    removeLine(cycleId: string, lineId: string): Promise<void>
    setNone(cycleId: string, none: boolean): Promise<void>
  }
  export const NOTE_MAX = 60
  // logic.ts
  export function netOf(taxes: StatementTaxes | undefined): number // rounded to cents, 0 when undefined
  export function isClosed(cycle: Pick<Cycle, 'closingDate'>, today: string): boolean
  export type PendingStatement = { account: Account; cycle: Cycle }
  export function pendingStatementTaxes(cycles: Cycle[], accounts: Account[], taxes: StatementTaxesMap, today: string): PendingStatement[]
  export function initialTaxesMonth(cycles: Cycle[], today: string): string
  ```

- [ ] **Step 1: Write the failing tests** in `logic.test.ts`:
  - `netOf`: `undefined` → 0; tax 12000 + tax 8300 + refund 3000 → 17300; only refund 500.5 → −500.5; 0.1 + 0.2 tax → 0.3 (cents rounding).
  - `isClosed({closingDate:'2026-11-27'}, '2026-11-27')` → false; `'2026-11-28'` → true; `'2026-11-26'` → false.
  - `pendingStatementTaxes` with accounts `a1 "BBVA Facu"`, `a2 "BBVA Mai"`, today `'2026-12-01'`:
    - closed cycle without entry → pending; open cycle (closing `'2026-12-01'`) → not pending.
    - with one line → not; with `none: true` and no lines → not; `{ lines: [], none: false }` → pending.
    - `none: true` + one line, then lines emptied (`{ lines: [], none: true }`) → not pending.
    - cycle whose `accountId` is not in `accounts` → ignored.
    - result order: by `closingDate` ascending, ties by account name (`es-AR`).
  - `initialTaxesMonth`: the `month` of the closed cycle with the latest `closingDate` (any account); no closed cycle → `currentGroupMonth(cycles by account, today)` from `@/expenses/statements`.
- [ ] **Step 2: Run** `npm --prefix web test -- src/statementTaxes` → FAIL (module missing).
- [ ] **Step 3: Implement** `types.ts` and `logic.ts` with the signatures above.
- [ ] **Step 4: Run** `npm --prefix web test -- src/statementTaxes` → PASS.
- [ ] **Step 5: Commit** `feat(web): statement taxes types and logic`.

---

### Task 2: Data layer and rules

**Files:**
- Modify: `web/src/data/types.ts` (`AppConfig.statementTaxes: StatementTaxesMap`), `web/src/data/monthDoc.ts` (`RawConfig.statementTaxes`, `toStatementTaxes`), `web/src/data/backend.ts`, `web/src/data/firestoreBackend.ts`, `web/src/data/fakeBackend.ts`, `web/src/data/dataStore.ts`
- Modify: `firestore.rules` (`doc in [..., 'statementTaxes']`)
- Test: `web/src/data/monthDoc.test.ts`, `fakeBackend.test.ts`, `dataStore.test.ts`, `test/rules.months.test.js`, `test/rules.backend-firestore.test.ts`

**Interfaces:**
- Consumes: Task 1 types.
- Produces:
  - `Backend.addTaxLine(cycleId: string, line: NewTaxLine): Promise<string>` (generated id, `crypto.randomUUID()`), `Backend.removeTaxLine(cycleId: string, lineId: string): Promise<void>`, `Backend.setNoTaxes(cycleId: string, none: boolean): Promise<void>`.
  - Firestore writes: `merge('statementTaxes', { items: { [cycleId]: { lines: { [id]: { kind, amount, ...(note ? { note } : {}) } } } } })`; remove → `lines: { [lineId]: DELETE }`; `setNoTaxes(…, true)` → `none: true`, `false` → `none: DELETE`.
  - `DataStore.statementTaxesApi: StatementTaxesApi`, which calls the backend then `patchConfig` so the screens update without a reload.
  - `toAppConfig` returns `statementTaxes` with lines sorted by id; tolerates a missing doc, a missing `lines`, an empty map and a missing `note`.

- [ ] **Step 1: Write the failing tests**
  - `monthDoc.test.ts`: `toAppConfig({ statementTaxes: { items: { 'a1_2026-11-27': { lines: { l2: { kind: 'refund', amount: 3000 }, l1: { kind: 'tax', amount: 12000, note: 'Sellos' } }, none: true } } } })` → `{ 'a1_2026-11-27': { lines: [l1 with note, l2 without note], none: true } }`; doc missing → `{}`; entry without `lines` → `{ lines: [], none: false }`.
  - `fakeBackend.test.ts`: add, remove, set/unset none read back through `readConfig`.
  - `dataStore.test.ts`: `statementTaxesApi.addLine` updates `config.data.statementTaxes` without a new read; update the existing expectation `reads.filter(r => r === 'config')` from 7 to 8; `cardsApi.deleteCycle` leaves `statementTaxes` untouched.
  - `rules.months.test.js`: household can write `config/statementTaxes` `items.*`; cannot write an extra key; cannot delete it; signed-out/no-claim cannot read it.
  - `rules.backend-firestore.test.ts`: addTaxLine/removeTaxLine/setNoTaxes round-trip through `readConfig` on the emulator, `deleteField` removes `none`.
- [ ] **Step 2: Run** `npm --prefix web test -- src/data` → FAIL.
- [ ] **Step 3: Implement** the types, `toAppConfig`, backend methods in both backends (`readConfig` reads `statementTaxes` in the same `Promise.all`; the fake pushes 8 `'config'` reads and seeds `config/statementTaxes` from `config.statementTaxes` when given), the DataStore api and the rule.
- [ ] **Step 4: Run** `npm --prefix web test -- src/data` → PASS; `npm run test:rules` → PASS (needs Java; if Java is missing, say so in the task report instead of skipping silently).
- [ ] **Step 5: Commit** `feat(web): store statement taxes in config/statementTaxes`.

---

### Task 3: Balance and History

**Files:**
- Modify: `web/src/balance/balance.ts`, `BalanceScreen.tsx`, `BalanceTab.tsx`, `web/src/history/HistoryScreen.tsx`, `web/src/strings.ts`
- Test: `web/src/balance/balance.test.ts`, `BalanceScreen.test.tsx`

**Interfaces:**
- Consumes: `netOf`, `StatementTaxesMap` (Task 1); `config.data.statementTaxes` (Task 2).
- Produces: `buildBalance({ …, statementTaxes: StatementTaxesMap })`; `Balance.taxes: { account: Account; amount: number }[]` (account order of `views`), `Balance.taxesTotal: number`; `cardsTotal` = previous formula + `taxesTotal`.

- [ ] **Step 1: Write the failing tests** in `balance.test.ts` (month `'2026-12'`, cycle `a1_2026-11-27` due `'2026-12-09'`):
  - tax 12000 + tax 8300 + refund 3000 → `taxes = [{ account: a1, amount: 17300 }]`, `taxesTotal 17300`, `cardsTotal` = purchases + 17300.
  - only refund 3000 → amount −3000, `cardsTotal` lowered by 3000.
  - lines whose net is 0 → the row exists with amount 0.
  - the first cycle of an account (no period) with lines due in the month → counted.
  - cycle due in `'2027-01'` → not counted in `'2026-12'`.
  - lines under a key with no matching cycle → not counted.
  - a shared purchase in the same statement → `cardsShared` unchanged by the taxes.
  - `BalanceScreen.test.tsx`: renders "Impuestos BBVA Facu" with `$ 17.300` after the account's row; a negative net renders with "−"; an account with only taxes (no card row) still shows its row.
- [ ] **Step 2: Run** `npm --prefix web test -- src/balance` → FAIL.
- [ ] **Step 3: Implement** `buildBalance` (iterate `cycles`, not tabs, for taxes; only cycles of accounts in `views`; due month with `dueMonthOf`). In `Cards`, after each account's rows (and for accounts with taxes but no card row, in `views` order) render `<Row label={s.taxesOf(name)}>`; positive → `tone="expense"`, negative → `tone="income"` with `− `. Pass `statementTaxes` from `BalanceTab` to both screens. In `HistoryScreen` add `dueMonthOf(c.closingDate, c.dueDate)` of every cycle with lines to `found`. String: `balance.taxesOf: (account: string) => \`Impuestos ${account}\``.
- [ ] **Step 4: Run** `npm --prefix web test -- src/balance src/history` → PASS.
- [ ] **Step 5: Commit** `feat(web): statement taxes in Balance`.

---

### Task 4: Presupuesto card

**Files:**
- Create: `web/src/statementTaxes/StatementTaxesScreen.tsx`
- Modify: `web/src/budget/BudgetScreen.tsx` (`BudgetSection` adds `'taxes'`, prop `taxes: ReactNode`, fourth `CollapsibleCard` titled `strings.budget.taxes`), `web/src/budget/BudgetTab.tsx` (`TaxesCard`, new prop `initialTaxesMonth?: string | null`), `web/src/strings.ts`
- Test: `web/src/statementTaxes/StatementTaxesScreen.test.tsx`

**Interfaces:**
- Consumes: Task 1 logic, `store.statementTaxesApi` (Task 2).
- Produces:
  ```ts
  export function StatementTaxesScreen(props: {
    month: string; onMonthChange: (m: string) => void
    accounts: Account[]; cycles: Cycle[]; taxes: StatementTaxesMap
    api: StatementTaxesApi; today: string
  }): JSX.Element
  ```
  `TaxesCard` holds the month state, initialised from `initialTaxesMonth ?? initialTaxesMonth(cycles, today)` (the logic function), and reads only `useConfig()`.

- [ ] **Step 1: Write the failing tests** (`today = '2026-12-01'`, accounts BBVA Facu / BBVA Mai sorted by name, month `'2026-11'`):
  - Facu cycle `2026-11-27` (closed): heading shows "cierra 27/11 · vence 09/12" and "Balance de diciembre"; the lines, the net `$ 17.300`; add a tax `12.000,50` "Sellos" calls `api.addLine('a1_2026-11-27', { kind: 'tax', amount: 12000.5, note: 'Sellos' })`; add with kind refund sends `'refund'`.
  - invalid amount (`0`, `abc`, `1,234`) shows the error and does not call the api; a note longer than `NOTE_MAX` is rejected.
  - trash button calls `removeLine` with no confirmation.
  - closed, no lines: "No tiene impuestos" calls `setNone(id, true)`; with `none` it shows "Sin impuestos" and a button that calls `setNone(id, false)`.
  - Mai cycle `2026-12-01` (closing today, open): "El resumen de noviembre cierra el 01/12", no form, no "No tiene impuestos".
  - an account with no cycle of that month: "Sin corte cargado para noviembre 2026", no form.
  - ‹ › call `onMonthChange` with the previous / next month.
- [ ] **Step 2: Run** `npm --prefix web test -- src/statementTaxes` → FAIL.
- [ ] **Step 3: Implement** the screen (style of `FixedScreen` / `CapsScreen`: month header with ‹ ›, one block per account, the form row `[kind select] [amount] [note] [Agregar]`, errors as in `CapsScreen`, toast on save like the other cards) and wire it into `BudgetScreen` / `BudgetTab`. Copy under a new `strings.taxes` section plus `strings.budget.taxes = 'Impuestos de tarjetas'`.
- [ ] **Step 4: Run** `npm --prefix web test -- src/statementTaxes src/budget` → PASS.
- [ ] **Step 5: Commit** `feat(web): load statement taxes from Presupuesto`.

---

### Task 5: Inicio alert and navigation

**Files:**
- Modify: `web/src/home/HomeScreen.tsx`, `web/src/home/HomeTab.tsx`, `web/src/App.tsx`, `web/src/strings.ts`
- Test: `web/src/home/HomeScreen.test.tsx`, `web/src/App.test.tsx`

**Interfaces:**
- Consumes: `pendingStatementTaxes` (Task 1), `config.data.statementTaxes` (Task 2), `BudgetTab initialTaxesMonth` (Task 4).
- Produces: `onNavigate(tab: 'toCategorize' | 'fixed' | 'money' | 'cards' | 'taxes', month?: string)`; `HomeScreen` prop `pendingTaxes: PendingStatement[]` (computed in `HomeTab` with `useMemo`).

- [ ] **Step 1: Write the failing tests**
  - `HomeScreen.test.tsx`: with pending `[Facu oct, Facu nov, Mai nov]` an alert `data-level="medium"` reads "Faltan cargar los impuestos de 3 resúmenes: BBVA Facu (octubre y noviembre 2026), BBVA Mai (noviembre 2026)."; with 4+ statements it reads "Faltan cargar los impuestos de N resúmenes." (no list); with none there is no alert; its button "Cargar impuestos" calls `onNavigate('taxes', '2026-10')` (the oldest pending `cycle.month`).
  - `App.test.tsx`: following the alert opens Presupuesto with "Impuestos de tarjetas" expanded on that month.
- [ ] **Step 2: Run** `npm --prefix web test -- src/home src/App.test.tsx` → FAIL.
- [ ] **Step 3: Implement.** Alert after `categorize`, `id: 'taxes'`, `short: s.shortTaxes(n)` (`impuestos de ${n} resumen(es)`). Copy: `missingTaxes(n: number, list: string | null)`; the list groups by account in pending order, months joined with `y`/`,` via `strings.gastos.monthLabel` lower-cased. In `App.goTo`, `'taxes'` → `setTab('budget')`, `setOpenSection('taxes')`, and a new `openTaxesMonth` state passed to `BudgetTab` (cleared together with `openSection` when the tab is changed by hand).
- [ ] **Step 4: Run** `npm --prefix web test` → PASS (the whole web suite, since `onNavigate`'s type changes).
- [ ] **Step 5: Commit** `feat(web): alert for closed statements without taxes`.

---

### Task 6: Warning when deleting a cycle with taxes

**Files:**
- Modify: `web/src/cards/CyclesSection.tsx` (prop `taxes: StatementTaxesMap`), `web/src/cards/CardsScreen.tsx` (and whatever renders it, passing `config.data.statementTaxes`), `web/src/strings.ts`
- Test: `web/src/cards/CyclesSection.test.tsx`

- [ ] **Step 1: Write the failing test:** selecting cycle `29/10/2026` that has lines and pressing delete shows, inside the existing confirmation, "El corte 29/10/2026 tiene impuestos cargados: dejan de contar en Balance hasta que lo vuelvas a cargar."; a cycle without lines (or only `none`) shows the current text only.
- [ ] **Step 2: Run** `npm --prefix web test -- src/cards` → FAIL.
- [ ] **Step 3: Implement** `cards.deleteCyclesTaxesWarning(closings: string)` (several dates joined with `, `) shown below `deleteCyclesText` when any chosen cycle has lines.
- [ ] **Step 4: Run** `npm --prefix web test -- src/cards` → PASS.
- [ ] **Step 5: Commit** `feat(web): warn before deleting a cycle with taxes`.

---

### Task 7: Docs, seed and full check

**Files:**
- Modify: `README.md` (data model: `config/statementTaxes`; list of what the browser writes; Presupuesto, Balance and Inicio descriptions), `scripts/seed-emulator.js` only if it lists config docs one by one (`scripts/dump-prod.js` dumps whole collections and needs nothing).

- [ ] **Step 1:** Update the README and, if needed, the seed.
- [ ] **Step 2: Run** `npm --prefix web run lint`, `npm --prefix web run build` (tsc + vite) and `npm --prefix web test` → all clean; `npm test` (root) → PASS.
- [ ] **Step 3:** Against the emulator (`npm run dev:emulators`, `npm run dev:seed`, `npm run dev:web`): load a tax and a refund on a closed statement, see the net in Balance of its due month, mark another as "No tiene impuestos", and see the Inicio alert shrink. Report what was and was not checked.
- [ ] **Step 4: Commit** `docs: statement taxes`.

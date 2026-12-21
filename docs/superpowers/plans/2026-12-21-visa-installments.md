# Visa (Payway) ingestion with installments — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the BBVA email ingestion with Payway's Visa notices, turn "en N cuotas" purchases into one purchase per month through a stored plan, and show the installments already committed for future months.

**Architecture:** The ingestion function parses Payway notices, keys every purchase by a hash of its content (so the two copies of a notice collapse), applies reversals, and stores installment plans in `config/installments`. The daily `renewWatch` materializes each installment on its own date as an ordinary purchase in its month document. The web reads the plans with the config, propagates category/share edits across a plan, and projects the pending installments by calendar month.

**Tech Stack:** Node 24 ESM, cheerio, @google-cloud/firestore, vitest (+ Firestore emulator for `test:store` / `test:rules`); web: React 19, TypeScript, Vite, Tailwind v4, shadcn/ui, vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-21-visa-source-installments-design.md` (Spanish). Read it before any task.

## Global Constraints

- Sender `alertas@infomistarjetas.com`, subject `Novedades de tus transacciones`, Gmail label `Gastos Visa`.
- Every Payway card is `cardType: 'credit'`. `cardHolder` = first word of the name after "con la tarjeta de" (the card holder, not the greeting's addressee).
- Purchase ID = content hash; two notices of the same movement must produce the same ID. Installment IDs are `<planId>_<k>`.
- Installment k (1-based): date = purchase day-of-month k−1 months later, clamped to the month's last day; amount = `floor(total / N * 100) / 100`, last one = `total − (N−1) × that`, rounded to cents.
- An installment is created only when its date ≤ today in Buenos Aires (UTC−3, no DST). No purchase is ever written with a future date; no future month document is ever created.
- `status` values: `approved` | `rejected` | `reversed`. Only `approved` counts anywhere (totals, cap, categories, shared, uncategorized).
- `INGEST_FROM` (`YYYY-MM-DD`): Payway notices with an earlier purchase date are ignored (INFO log).
- User-facing copy is Spanish and lives in `web/src/strings.ts`; code, comments and commit messages in English, conventional commits (`feat(web): …`, `feat: …`), ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Tests that use real email samples must replace every personal detail (names → `JUAN P PEREZ` / `MARIA L GOMEZ`, keep merchants, amounts and card numbers can be changed to `1234`/`5678`).

## Review Focus

1. **The two copies of one notice processed in either order, or in one batch** → exactly one purchase, one plan, one installment 1. Test in Task 3 (store) and Task 4 (sync, both in the same `processIds` batch).
2. **A reversal processed twice (reconcile re-runs the last 3 days) while two identical approved purchases exist** → only one becomes `reversed`. Test in Task 3.
3. **Daily job missed several days / months, then runs** → creates every overdue installment once, none in the future, and a second run creates nothing. Test in Task 3.
4. **Purchase on the 31st (or 29/30) in N installments** → February installment dated 28/29 Feb, not March. Test in Task 2.
5. **Categorizing an installment whose earlier installments are in months the web has not loaded** → every created installment and the plan get the category, and none stay in "sin categoría". Test in Task 7.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/payway.js` (new) | Parse a Payway notice HTML into a movement |
| `src/installments.js` (new) | Pure helpers: content ID, installment amounts/dates, which installments are due |
| `src/store.js` | Firestore writes: purchase, plan + installment 1, due installments, reversal |
| `src/sync.js` | Route Payway messages; `renewWatch` also creates due installments |
| `src/parser.js`, BBVA fixtures | Removed |
| `firestore.rules` | `config/installments` |
| `web/src/installments/` (new) | Types, projection logic, "Próximos meses" card |
| `web/src/data/*` | Read plans with the config, write plan edits, propagate category/share |
| `web/src/lib/expense.ts`, `web/src/lib/status.ts` (new) | `reversed` status, `installment` field, `counts(e)` helper |
| `scripts/convert-installments.js`, `scripts/lib/convertInstallments.js` (new) | One-off conversion of BBVA purchases |
| `RUNBOOK.md`, `README.md`, `terraform/*` | Cutover and new env var |

---

### Task 1: Payway parser

**Files:**
- Create: `src/payway.js`, `test/payway.test.js`
- Create fixtures: `test/fixtures/payway-purchase.html`, `payway-installments.html`, `payway-direct-debit.html`, `payway-denied.html`, `payway-reversal.html`

**Interfaces:**
- Consumes: `ParseError` from `src/parser.js` — move it to `src/errors.js` in this task and re-export from `parser.js` until Task 4 deletes it.
- Produces: `parsePayway(html: string): Movement` where
  `Movement = { kind: 'purchase'|'reversal', purchaseDate: 'YYYY-MM-DD', purchaseTime: 'HH:MM', merchant: string, amount: number, currency: 'ARS', installments: number, cardLast4: string, cardType: 'credit', cardHolder: string, status: 'approved'|'rejected' }` (reversals have `status: 'approved'` and `installments: 1`).

- [ ] **Step 1: Build the fixtures from real notices.** With a scratch script (outside the repo) read `C:/Users/ricca/Downloads/takeout-20261218T212811Z-1-001/Takeout/Correo electrónico/Gastos Visa.mbox` with Python `mailbox` (`python -I`), pick one notice of each kind (consumo autorizado plain, consumo autorizado "en 12 cuotas", débito automático, consumo denegado, Reverso), write the raw HTML part bytes unchanged except the names (greeting and card holder) → `JUAN P PEREZ`, last4 → `1234`. Keep the broken accents as they come.
- [ ] **Step 2: Write the failing tests** in `test/payway.test.js`, one per fixture:
  - plain: `{ kind: 'purchase', merchant: <fixture merchant, trimmed>, amount: <n>, installments: 1, cardLast4: '1234', cardType: 'credit', cardHolder: 'JUAN', status: 'approved' }` plus date and time.
  - installments: `amount: 315500, installments: 12`.
  - direct debit: `status: 'approved'`.
  - denied: `status: 'rejected'`.
  - reversal (no space after `$`, two spaces before the date, comma before "con"): `kind: 'reversal'`, `amount: 11640`.
  - `throws ParseError` for: an unknown "Aviso de …" title, an amount with `U$S`, and HTML without the sentence.
  - card holder vs addressee: a fixture copy with greeting `MARIA L GOMEZ` and card `JUAN P PEREZ` → `cardHolder: 'JUAN'`.
- [ ] **Step 3: Run** `npx vitest run test/payway.test.js` → FAIL (module not found).
- [ ] **Step 4: Implement `parsePayway`.** Take the body text with cheerio, collapse whitespace. Match the title `Aviso de (consumo autorizado|d.bito autom.tico autorizado|consumo denegado|Reverso)` case-insensitively and the sentence with one regex tolerant of `$` with or without space, optional `en (\d+) cuotas`, `el d.a\s+`, optional comma before `con`. Use `.` for accented letters. Amount `1.234,56` → `1234.56`.
- [ ] **Step 5: Run** the test → PASS. Run `npm test` → all pass.
- [ ] **Step 6: Commit** `feat: parse Payway Visa notices`.

### Task 2: Installment and ID helpers

**Files:**
- Create: `src/installments.js`, `test/installments.test.js`

**Interfaces:**
- Produces:
  - `movementId(m: Movement): string` — `'pw_' + sha256(kind|cardLast4|amount|merchant|purchaseDate|purchaseTime).hex.slice(0, 20)`.
  - `installmentAmounts(total: number, count: number): number[]`
  - `installmentDate(firstDate: string, k: number): string` (`k` 1-based)
  - `dueInstallments(plan: { firstDate, count, created, status }, today: string): number[]` — the `k`s with `created < k ≤ count`, `installmentDate ≤ today`, and `[]` when `status !== 'active'`.
  - `todayInBuenosAires(now?: Date): string`

- [ ] **Step 1: Failing tests:**
  - `installmentAmounts(315500, 12)` → eleven `26291.66` and last `26291.74`; sum equals 315500 (to cents). `installmentAmounts(73610.92, 3)` → `[24536.97, 24536.97, 24536.98]`.
  - `installmentDate('2026-12-08', 1) === '2026-12-08'`, `(…, 2) === '2027-01-08'`, `(…, 12) === '2027-11-08'`; `installmentDate('2027-01-31', 2) === '2027-02-28'`, `('2027-12-31', 3) === '2028-02-29'`.
  - `dueInstallments({ firstDate: '2026-12-08', count: 12, created: 1, status: 'active' }, '2027-03-07')` → `[2, 3]`; same with `'2027-03-08'` → `[2, 3, 4]`; `created: 4` → `[]`; `status: 'cancelled'` → `[]`.
  - `movementId` equal for two movements that differ only in `cardHolder`; different when `purchaseTime` differs; different for a reversal vs a purchase with the same fields.
  - `todayInBuenosAires(new Date('2027-01-01T02:59:00Z')) === '2026-12-31'`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** with `node:crypto`. Do the cents math in integers.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat: installment amounts, dates and content ids`.

### Task 3: Store — plans, due installments, reversals

**Files:**
- Modify: `src/store.js`
- Test: `test/store.test.js` (emulator: `npm run test:store`)

**Interfaces:**
- Consumes: Task 2 helpers.
- Produces (all on `createStore(db)`):
  - `savePurchase(id, purchase, categoryId, share = null)` — unchanged contract; `purchase` may carry `purchaseTime: 'HH:MM'` and `installment: { plan, number, of }`, both stored as is (reversal matching compares date + `purchaseTime`; a purchase without it counts as `00:00`); `share` (when given) written to `edits[id].share`.
  - `savePlan(planId, movement, receivedAt, categoryId): Promise<boolean>` — one transaction: if `config/installments.plans[planId]` exists → `false`. Else writes the plan `{ merchant, total, currency, count, cardLast4, cardType, cardHolder, firstDate, created: 1, status: 'active' }` and installment 1 (`<planId>_1`) through the same code path as `savePurchase` (extract the month-writing body into a helper that takes the transaction).
  - `createDueInstallments(today: string): Promise<number>` — for each active plan, for each `dueInstallments` k: write `<planId>_k` (date, amount from the helpers; category = `edits[planId].category` ?? merchant dictionary; share = `edits[planId].share` ?? null; only list it in `meta/uncategorized` when it has no category), then set `created`. One transaction per plan. Returns how many were written.
  - `applyReversal(reversalId, movement): Promise<'reversed'|'already'|'not-found'>` — transaction: if any purchase in the candidate months has `reversedBy === reversalId` → `'already'`. Candidates: approved purchases, same card, `merchant`, and `amount` equal to the reversal amount (or a plan whose `total` equals it, matching its installment 1), with date-time before the reversal and within 30 days; pick the most recent. Set `status: 'reversed'`, `reversedBy`; remove it from `meta/uncategorized`. If it is installment 1 of a plan, set the plan `status: 'cancelled'` and mark every created installment `reversed` the same way.

- [ ] **Step 1: Failing tests** (emulator):
  - `savePlan` twice with the same id → `true`, then `false`; one plan, one `<id>_1` in `months/2026-12` with `installment: { plan: id, number: 1, of: 12 }` and amount `26291.66`.
  - `createDueInstallments('2027-03-08')` after a plan from `2026-12-08` → returns `3`, writes `_2` in `2027-01`, `_3` in `2027-02`, `_4` in `2027-03`, `created: 4`; a second call → `0`; `months/2027-04` does not exist.
  - plan with `edits[planId] = { category: 'c1', share: { personId: 'p', percent: 50 } }` → new installments carry both and are not in `meta/uncategorized`.
  - reversal: two identical approved purchases (different ids, 10 min apart) and one reversal applied twice → first call `'reversed'` on the later one, second `'already'`, the earlier stays `approved`.
  - reversal of a plan's total → plan `cancelled`, created installments `reversed`, `createDueInstallments` creates nothing more.
  - reversal with no candidate → `'not-found'`, nothing written.
- [ ] **Step 2: Run** `npm run test:store` → FAIL.
- [ ] **Step 3: Implement.** Reversal candidate months: the reversal's month and the previous one.
- [ ] **Step 4: Run** `npm run test:store` → PASS.
- [ ] **Step 5: Commit** `feat: store installment plans, due installments and reversals`.

### Task 4: Ingestion switches to Payway

**Files:**
- Modify: `src/sync.js`, `src/index.js`, `test/sync.test.js`, `test/fixtures/gmail-message.json`, `scripts/reprocess.js` (default label `Gastos Visa`), `terraform/main.tf`, `terraform/variables.tf`, `terraform/terraform.tfvars.example`
- Delete: `src/parser.js`, `test/parser.test.js`, `test/fixtures/approved-purchase*.html`

**Interfaces:**
- Consumes: `parsePayway`, `movementId`, `todayInBuenosAires`, store methods from Task 3.
- Produces: `config.ingestFrom` (string or null) in the deps; `renewWatch` = startWatch + reconcile + `store.createDueInstallments(todayInBuenosAires())`.

- [ ] **Step 1: Failing tests** in `test/sync.test.js` (extend `fakeStore` with `savePlan`, `createDueInstallments`, `applyReversal` as `vi.fn`):
  - the gmail fixture now carries `payway-purchase.html` with the Payway sender/subject → `savePurchase` called with id `movementId(...)`, not the message id; a BBVA "Compra aprobada" message is ignored.
  - two messages with the same notice (different greeting) in one batch → `saved === 1`.
  - an installments notice → `savePlan` called, `savePurchase` not.
  - a reversal → `applyReversal(movementId(reversal), movement)`; `'not-found'` → `logger.error` not called, a `severity: 'WARNING'` log written.
  - `ingestFrom: '2026-12-10'` and a purchase of `2026-12-09` → nothing saved, INFO log.
  - `renewWatch` calls `createDueInstallments` once with a `YYYY-MM-DD` string.
- [ ] **Step 2: Run** `npm test` → FAIL.
- [ ] **Step 3: Implement.** Add `warn` to the logger in `index.js` (`severity: 'WARNING'`). `INGEST_FROM` env var → `config.ingestFrom`. Terraform: variable `ingest_from` (string, default `""`) passed as `INGEST_FROM` to both functions. Delete the BBVA parser and fixtures; keep `ParseError` in `src/errors.js`.
- [ ] **Step 4: Run** `npm test` → PASS; `npx terraform -chdir=terraform validate` if terraform is installed, else say so in the report.
- [ ] **Step 5: Commit** `feat: ingest purchases from Payway Visa notices`.

### Task 5: Firestore rules for `config/installments`

**Files:**
- Modify: `firestore.rules`
- Test: `test/rules.installments.test.js` (`npm run test:rules`)

- [ ] **Step 1: Failing tests:** household can read; can create/update a doc whose keys are only `plans` and `edits` when `plans` is not touched (create: `plans` absent or empty map); cannot change `plans`; cannot delete; non-household cannot read.
- [ ] **Step 2: Run** `npm run test:rules` → FAIL.
- [ ] **Step 3: Add** `match /config/installments` before `match /config/{doc}`, mirroring `config/cards` with `plans` in place of `seenCards`.
- [ ] **Step 4: Run** → PASS (existing rules tests too).
- [ ] **Step 5: Commit** `feat: firestore rules for installment plans`.

### Task 6: Web types and the `reversed` status

**Files:**
- Modify: `web/src/lib/expense.ts`, `web/src/data/monthDoc.ts`, `web/src/expenses/statements.ts`, `web/src/expenses/categoryBreakdown.ts`, `web/src/shared/sharedTotals.ts`, `web/src/expenses/PurchasesTable.tsx`, `web/src/data/dataStore.ts`, `web/src/strings.ts`
- Create: `web/src/lib/status.ts`
- Test: `monthDoc.test.ts`, `statements.test.ts`, `categoryBreakdown.test.ts`, `sharedTotals.test.ts`, `PurchasesTable.test.tsx`

**Interfaces:**
- Produces:
  - `Expense.status?: 'approved' | 'rejected' | 'reversed'`, `Expense.installment?: { plan: string; number: number; of: number } | null`
  - `counts(e: Pick<Expense, 'status'>): boolean` in `lib/status.ts` — `true` unless `status` is `rejected` or `reversed`. Every former `=== 'rejected'` / `!== 'rejected'` check uses it.
  - `strings.gastos.installmentBadge(n: number, of: number) => \`cuota ${n}/${of}\``, `strings.gastos.reversed = 'Revertida'`.

- [ ] **Step 1: Failing tests:** `toMonthData` reads `installment`; a `reversed` purchase adds nothing to period totals, category breakdown or shared totals; `PurchasesTable` shows "cuota 3/12" for an installment and "Revertida" (styled like rejected) for a reversed one; `setCategory(…, null)` does not list a reversed purchase as uncategorized.
- [ ] **Step 2: Run** `npm test --prefix web` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; `npm run build --prefix web` succeeds.
- [ ] **Step 5: Commit** `feat(web): reversed purchases and installment badge`.

### Task 7: Web — read plans and propagate category/share

**Files:**
- Create: `web/src/installments/types.ts`
- Modify: `web/src/data/types.ts`, `web/src/data/monthDoc.ts`, `web/src/data/backend.ts`, `web/src/data/firestoreBackend.ts`, `web/src/data/fakeBackend.ts`, `web/src/data/dataStore.ts`
- Test: `monthDoc.test.ts`, `dataStore.test.ts`, `firestoreBackend.test.ts`, `fakeBackend.test.ts`

**Interfaces:**
- Produces:
  - `type Plan = { id: string; merchant: string; total: number; currency: string; count: number; cardLast4: string; cardType: 'credit'|'debit'; cardHolder: string; firstDate: string; created: number; status: 'active'|'cancelled'; categoryId: string | null; share: Share | null }` (category/share come from `edits`).
  - `AppConfig.plans: Plan[]` — `readConfig` also reads `config/installments`; `toAppConfig` takes `installments`.
  - `installmentRefs(plan: Plan): PurchaseRef[]` — `<id>_1 … <id>_<created>` with the month of each installment date. Port `installmentDate` and `installmentAmounts` from `src/installments.js` to `web/src/installments/math.ts`, with a twin test like `test/months.twin.test.js` so both stay identical.
  - `Backend.setPlanEdit(planId: string, edit: { category?: string | null; share?: Share | null }, refs: PurchaseRef[]): Promise<void>` — one batch: `config/installments.edits[planId]` field and each ref's `edits[id].category|share` in its month; a category also deletes every ref from `meta/uncategorized`.
  - `dataStore`: when the expense has `installment`, `categorize`, `setCategory` and `sharingApi.setShare` go through `setPlanEdit` with `installmentRefs(plan)` (merchant memory still applies for categories) and patch the loaded months, the uncategorized list and `config.plans`.
  - `plansApi.setEdit(plan: Plan, edit)` for the future-month list (Task 8), same write.

- [ ] **Step 1: Failing tests:** `toAppConfig` maps plans with their edits; categorizing installment 3 of a plan with `created: 3` writes the plan edit and refs `_1`, `_2`, `_3` across three months (two not loaded) and removes all three from the uncategorized list; sharing an installment writes `share` to the plan and the three refs; the firestore backend test asserts the batch writes; fakeBackend supports it.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test --prefix web`, `npm test` (twin test) → PASS.
- [ ] **Step 5: Commit** `feat(web): apply category and sharing to every installment of a plan`.

### Task 8: Web — "Próximos meses"

**Files:**
- Create: `web/src/installments/upcoming.ts`, `upcoming.test.ts`, `UpcomingMonths.tsx`, `UpcomingMonths.test.tsx`
- Modify: `web/src/expenses/ExpensesTab.tsx`, `web/src/strings.ts`

**Interfaces:**
- Consumes: `Plan`, `installmentDate`, `installmentAmounts` (web ports), `PurchasesTable`, `plansApi.setEdit`.
- Produces: `upcomingInstallments(plans: Plan[], today: string): Map<MonthId, Expense[]>` — for each active plan, the installments `k > created` with date > today, as `Expense` objects (`id: <planId>_<k>`, `month`, `installment`, `status: 'approved'`, `categoryId`/`share` from the plan), keyed by calendar month, months ascending. Installments with date ≤ today but not yet created (job not run yet) also go in, under their month.

- [ ] **Step 1: Failing tests:** with the Decathlon plan (`2026-12-08`, 12, created 1) and VEMAYME (`2026-12-17`, 3, created 1) and today `2026-12-21` → January has both (`26291.66` + `24536.97`), February has both (VEMAYME `24536.98`), March only Decathlon, … November 2027 Decathlon `26291.74`; a cancelled plan contributes nothing. Component: shows one row per month with its total; clicking a month shows a `PurchasesTable` with "cuota k/N" rows and the month total; changing a category there calls `plansApi.setEdit`. Nothing renders when there are no upcoming installments.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `UpcomingMonths` as a card below `PurchaseHistory` in `ExpensesTab`, built from the existing card/table components. Strings: title `Próximos meses`, subtitle `Cuotas que ya están comprometidas`, month total label as in the history card.
- [ ] **Step 4: Run** `npm test --prefix web` → PASS; build succeeds.
- [ ] **Step 5: Commit** `feat(web): show the installments committed for the coming months`.

### Task 9: Conversion script for BBVA installment purchases

**Files:**
- Create: `scripts/lib/convertInstallments.js`, `scripts/convert-installments.js`, `test/convertInstallments.test.js`

**Interfaces:**
- Consumes: `parsePayway`, `movementId`, installment helpers, `createStore(db).createDueInstallments`.
- Produces:
  - `findConversions(movements: Movement[], purchasesByMonth: Record<MonthId, Record<id, purchase>>, ingestFrom: string): { convert: Array<{ planId, movement, purchaseId, month }>, review: Array<{ movement, reason: 'none'|'many', candidates: string[] }> }` — only `installments > 1`, `purchaseDate < ingestFrom`, deduped by `movementId`; matches by `cardLast4`, day and `amount` (merchant ignored); skips plans that already exist.
  - CLI: `GCP_PROJECT_ID=<id> GMAIL_USER=<gmail> INGEST_FROM=<date> node scripts/convert-installments.js [--days 120] [--manual <month>/<purchaseId>:<N> ...] [--apply]` — reads the `Gastos Visa` label like `reprocess.js`, prints the table of conversions and reviews; with `--apply`, per conversion one transaction: create the plan (`created: 1`) with `edits[planId]` = the BBVA purchase's category/share, delete the BBVA purchase and its `edits` entry and its `meta/uncategorized` item, write `<planId>_1` in the same month; then `createDueInstallments(today)`. `--manual` builds the movement from the existing purchase (merchant, amount, card, date, `purchaseTime: '00:00'`) with N installments.

- [ ] **Step 1: Failing tests** for `findConversions`: the two real cases (Decathlon 0879 `2026-12-08` 315500 ×12 and VEMAYME 0861 `2026-12-17` 73610.92 ×3) against months with a BBVA purchase of the same card/day/amount (different merchant text) → both in `convert`; two candidates → `review` with `reason: 'many'`; none → `'none'`; a notice after `ingestFrom` → ignored; the two copies of one notice → one entry.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**; the apply path reuses the store helpers from Task 3 (export the month-writing helper if needed) and is exercised in a `test/store.test.js` case: convert a seeded BBVA purchase with category `c1` → BBVA id gone, plan with `edits.category: 'c1'`, `_1` present.
- [ ] **Step 4: Run** `npm test` and `npm run test:store` → PASS.
- [ ] **Step 5: Commit** `feat(scripts): convert BBVA installment purchases into plans`.

### Task 10: Docs, seed and cutover runbook

**Files:**
- Modify: `RUNBOOK.md`, `README.md`, `scripts/seed-emulator.js`, `scripts/dump-prod.js` / `scripts/lib/dumpFormat.js` (include `config/installments`), `docs/future-features.md`, mark `docs/superpowers/specs/2026-11-04-installments-design.md` as superseded (one line at the top).

- [ ] **Step 1:** Seed: one plan with two created installments and pending ones, one reversed purchase. Dump/seed round-trip test (existing `dumpFormat` tests) covers `config/installments`.
- [ ] **Step 2:** README: source is Payway, data model adds `installment`, `reversedBy`, `status: reversed`, `config/installments`; "Idempotent writes" now explains the content ID.
- [ ] **Step 3:** RUNBOOK "Switching to Visa notices", in order: Gmail filter for `Gastos Visa`; `node scripts/get-label-id.js "Gastos Visa"`; deploy with `gmail_label_id`, `gmail_label_name = "Gastos Visa"`, `ingest_from = <cutover day>`; run the Scheduler job once; `convert-installments.js` dry run, review, `--apply`; check the cutover day's purchases by hand; remove the BBVA filter.
- [ ] **Step 4:** `npm test`, `npm test --prefix web`, `npm run test:store`, `npm run test:rules` → all PASS.
- [ ] **Step 5: Commit** `docs: Visa ingestion, installments and cutover runbook`.

# Compras compartidas Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Marcar compras como compartidas (una persona + porcentaje), mostrar cuánto debe cada persona por período y restarlo en Balance; antes, que Balance cuente los dólares de las tarjetas al TC del mes.

**Architecture:** Lo compartido es un ajuste por compra en el documento del mes (`edits.{id}.share`), al lado de la categoría; las personas viven en `config/people`. Un módulo puro (`web/src/shared/sharedTotals.ts`) calcula montos compartidos; lo usan `PeriodCard` y `buildBalance`. La UI de la fila es un ícono que monta un diálogo al tocarlo; el objeto `Sharing` (personas + acciones) baja por props igual que `categories`/`onCategoryChange`.

**Tech Stack:** React 19, TypeScript, Vite, Tailwind, base-ui (shadcn `components/ui`), Firestore, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-03-shared-purchases-design.md`

## Global Constraints

- Sin comentarios salvo un "por qué" no obvio, de 1–2 líneas (regla del usuario).
- Commits sin trailers ni líneas de atribución a Claude/IA.
- Todo texto visible va en `web/src/strings.ts`, en castellano rioplatense.
- `percent` es entero de 1 a 100; arranca en 50 para una compra nueva.
- La web nunca escribe `purchases` (datos del banco).
- Montos: `r2 = (n) => Math.round(n * 100) / 100` por compra antes de sumar.
- Total a pagar, barra del tope y "Más datos" por categoría no cambian.
- Las filas de `PurchasesTable` siguen memoizadas; el diálogo se monta solo al tocar el ícono.
- Tests web: `npm --prefix web test -- <archivo>` desde la raíz del repo. Tests de reglas/backend con emulador: `npm run test:rules`.

## Review Focus

- Compra en dólares compartida en un período sin TC: no suma en ningún lado (ni período ni Balance), no rompe. → test en Task 3.
- Persona borrada o desconocida (`personId` que no está en config): se muestra "Persona desconocida" y su monto se agrupa ahí. → test en Task 3.
- Devolución compartida que deja a una persona en neto ≤ 0: esa persona no aparece y, si no queda nadie, la línea no aparece. → test en Task 3.
- Doble guardado / error al guardar en el diálogo: el botón se deshabilita mientras guarda y un error se muestra en el diálogo sin cerrarlo. → test en Task 4.
- Balance con dólares de tarjeta pero sin ingresos en dólares: el campo de TC tiene que aparecer igual para poder cargarlo. → test en Task 1.

---

### Task 1: Balance cuenta los dólares de las tarjetas al TC del mes

**Files:**
- Modify: `web/src/balance/balance.ts`
- Modify: `web/src/balance/BalanceScreen.tsx` (bloques `Incomes` y `Cards`)
- Modify: `web/src/strings.ts` (`strings.balance`: reemplazar `cardsForeign`, agregar textos)
- Test: `web/src/balance/balance.test.ts`, `web/src/balance/BalanceScreen.test.tsx`

**Interfaces:**
- Produces: `Balance['cards']` pasa a `{ account: Account; closing: string; amount: number; usd: number }[]`; nuevos campos `cardsUsd: number` (suma de `usd`), `missingCardsRate: boolean` (`cardsUsd > 0 && !rate`); `cardsForeign` queda solo para monedas que no son ARS ni USD; `cardsTotal = r2(sum(amount) + (rate ? cardsUsd * rate : 0))`. Task 6 agrega a este cálculo.

- [ ] **Step 1: Tests de `buildBalance`** en `balance.test.ts`:
  - `it('adds the card dollars at the month rate')`: resumen que vence en 2026-11 con una compra ARS 1000 y una USD 10, `rates: { '2026-11': 1500 }` → `cards[0]` `{ amount: 1000, usd: 10 }`, `cardsUsd: 10`, `cardsTotal: 16000`, `missingCardsRate: false`, `cardsForeign: false`.
  - `it('leaves the card dollars out without a rate')`: mismo caso sin rate → `cardsTotal: 1000`, `missingCardsRate: true`.
  - `it('still flags other currencies as foreign')`: compra en `EUR` → `cardsForeign: true`, no suma.
- [ ] **Step 2:** Correr `npm --prefix web test -- src/balance/balance.test.ts` → FAIL.
- [ ] **Step 3:** Implementar en `buildBalance`; `usd = tab.totals.USD ?? 0`.
- [ ] **Step 4:** Tests de pantalla en `BalanceScreen.test.tsx`:
  - Con dólares de tarjeta y rate: se ve la fila de la cuenta en `US$ 10,00`, la fila `strings.balance.cardsEquivalentArs(formatMoney(10,'USD'))` = `"Equivalente ARS (US$ 10,00)"` con `$ 15.000,00`, y el total `$ 16.000,00`.
  - Sin rate y sin ingresos en dólares: aparece el campo de TC (label `strings.balance.rateLabel`) y el aviso `strings.balance.missingCardsRate` = `"Cargá el TC de este mes para sumar los dólares de las tarjetas al total."`.
- [ ] **Step 5:** Implementar en `BalanceScreen`: por cada `c` con `usd > 0`, una fila extra con el nombre de la cuenta y `formatMoney(c.usd, 'USD')`; si `cardsUsd > 0` y hay rate, la fila "Equivalente ARS (…)"; si no hay rate, el aviso. `RateField` se muestra en `Incomes` cuando `usdIncome > 0 || cardsUsd > 0`. La nota del bloque (`tip`) usa `strings.balance.cardsForeign = 'No incluye los gastos en otras monedas.'` y solo si `cardsForeign`. El label del total pasa a `'TOTAL TARJETAS (ARS)'`.
- [ ] **Step 6:** `npm --prefix web test -- src/balance` → PASS. Correr también `npm --prefix web test` completo (el Histórico de balance usa `buildBalance`).
- [ ] **Step 7: Commit** `feat(web): count the card dollars in the balance at the month rate`

### Task 2: Datos de personas y compras compartidas

**Files:**
- Create: `web/src/shared/types.ts`
- Modify: `web/src/lib/expense.ts`, `web/src/data/types.ts`, `web/src/data/monthDoc.ts`, `web/src/data/backend.ts`, `web/src/data/firestoreBackend.ts`, `web/src/data/fakeBackend.ts`, `web/src/data/dataStore.ts`, `firestore.rules`
- Test: `web/src/data/monthDoc.test.ts`, `web/src/data/dataStore.test.ts`, `web/src/data/fakeBackend.test.ts`, `test/rules.backend-firestore.test.ts`

**Interfaces:**
- Produces:
  - `web/src/shared/types.ts`: `export type Person = { id: string; name: string }`, `export type Share = { personId: string; percent: number }`.
  - `Expense.share?: Share | null`; `AppConfig.people: Person[]` (ordenado por nombre con `byName`).
  - `Backend.createPerson(name: string): Promise<string>`; `Backend.setExpenseShare(ref: PurchaseRef, share: Share | null): Promise<void>`.
  - `DataStore.sharingApi: SharingApi` con `export interface SharingApi { createPerson(name: string): Promise<string>; setShare(expense: Expense, share: Share | null): Promise<void> }` (en `web/src/shared/types.ts`). `createPerson` reutiliza una persona existente si el nombre recortado coincide ignorando mayúsculas (`localeCompare(..., 'es-AR', { sensitivity: 'base' }) === 0`) y devuelve su id sin escribir; rechaza un nombre vacío.

- [ ] **Step 1: Tests** de `toMonthData`: `edits: { p1: { share: { personId: 'x', percent: 50 } } }` → `expenses[0].share` igual; sin edit → `share: null`. De `toAppConfig`: `people: { items: { b: { name: 'Zoe' }, a: { name: 'Ana' } } }` → `people` `[{id:'a',name:'Ana'},{id:'b',name:'Zoe'}]`; sin doc → `[]`.
- [ ] **Step 2: Tests** de `dataStore.test.ts` (sobre `fakeBackend`): `setShare` actualiza la compra en el mes cargado y deja la categoría; `setShare(e, null)` vuelve a `share: null`; `createPerson('  ana ')` con `Ana` existente devuelve su id y no agrega; `createPerson('Cuñada')` agrega y queda ordenada; `createPerson('   ')` rechaza.
- [ ] **Step 3:** Correr esos tests → FAIL.
- [ ] **Step 4:** Implementar: parseo en `monthDoc.ts` (`edits[id]?.share`, aceptado solo si `personId` es string y `percent` número); `readConfig` de Firestore lee también `config/people`; `createPerson` hace `merge('people', { items: { [id]: { name } } })`; `setExpenseShare` hace `updateDoc(monthRef(month), new FieldPath('edits', id, 'share'), share ?? deleteField())`. En `fakeBackend`: `configDocs` emite `'config/people'`, `edits` de cada compra junta `category` y `share`, y los dos métodos nuevos. `sharingApi` en `DataStore` con `patchConfig`/`patchMonth` como `categoriesApi`.
- [ ] **Step 5:** Reglas: en `firestore.rules`, `doc in ['categories', 'fixedTypes', 'merchants', 'people']`. Tests en `test/rules.backend-firestore.test.ts`: `createPerson` escribe `config/people` y `readConfig` la devuelve; `setExpenseShare` escribe y borra `edits.p1.share` sin tocar `purchases` ni `edits.p1.category`.
- [ ] **Step 6:** `npm --prefix web test -- src/data` → PASS; `npm run test:rules` → PASS; `npm --prefix web run build` → sin errores de tipos.
- [ ] **Step 7: Commit** `feat(web): store the people and the shared part of each purchase`

### Task 3: Cálculo de lo compartido

**Files:**
- Create: `web/src/shared/sharedTotals.ts`
- Modify: `web/src/strings.ts` (nueva sección `strings.shared`, con `unknownPerson: 'Persona desconocida'`)
- Test: `web/src/shared/sharedTotals.test.ts`

**Interfaces:**
- Consumes: `Expense.share`, `Person` (Task 2).
- Produces:
  - `shareAmount(e: Expense): number` → `r2(e.amount * percent / 100)`; `0` si no hay `share` o `status === 'rejected'`.
  - `sharedByPerson(expenses: Expense[], people: Person[], rate: number | null): { total: number; people: { personId: string; name: string; amount: number }[] }` → pesos + dólares × `rate` (sin rate, los dólares no cuentan); otras monedas no cuentan; neto por persona; se descartan las de neto ≤ 0; orden descendente por monto; `total = r2(suma de las listadas)`.

- [ ] **Step 1: Tests:**
  - `shareAmount`: ARS 30000 al 50% → 15000; 33,33% de 100 → `r2`; rechazada → 0; sin share → 0.
  - `sharedByPerson`: dos personas, orden descendente; dólares con rate 1500 (US$ 10 al 50% → 7500); dólares sin rate → no cuentan; `EUR` no cuenta; devolución de -20000 al 50% contra 15000 → esa persona sale; `personId` desconocido → `name: 'Persona desconocida'`; nada compartido → `{ total: 0, people: [] }`.
- [ ] **Step 2:** `npm --prefix web test -- src/shared/sharedTotals.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Correr → PASS.
- [ ] **Step 5: Commit** `feat(web): add up the shared part of purchases per person`

### Task 4: Ícono y diálogo para compartir una compra

**Files:**
- Create: `web/src/shared/ShareButton.tsx`, `web/src/shared/useSharing.ts`
- Modify: `web/src/expenses/PurchasesTable.tsx`, `web/src/expenses/CardsAccordion.tsx`, `web/src/home/PeriodCard.tsx` (solo pasar la prop), `web/src/home/HomeTab.tsx`, `web/src/home/HomeScreen.tsx`, `web/src/expenses/ExpensesTab.tsx`, `web/src/expenses/MonthExpenses.tsx`, `web/src/expenses/PurchaseHistory.tsx`, `web/src/strings.ts`
- Test: `web/src/shared/ShareButton.test.tsx`, `web/src/expenses/PurchasesTable.test.tsx`

**Interfaces:**
- Consumes: `SharingApi`, `Person`, `Share` (Task 2), `shareAmount` (Task 3).
- Produces:
  - `export type Sharing = { people: Person[]; api: SharingApi }` (en `web/src/shared/types.ts`).
  - `useSharing(): Sharing | undefined` → `undefined` mientras la config no está lista; memoizado sobre `config.data.people` y el store.
  - Prop opcional `sharing?: Sharing` en `PurchasesTable`, `CardsAccordion` y `PeriodCard` (Task 5 la usa para las personas). `ToCategorize` no la pasa.
  - `ShareButton({ expense, sharing }: { expense: Expense; sharing: Sharing })`.

- [ ] **Step 1: Tests de `ShareButton`** (con un `SharingApi` falso de `vi.fn()`):
  - Compra no compartida: botón con `aria-label` `strings.shared.shareAria(merchant)` = `` `Compartir ${merchant}` ``; al tocarlo abre un diálogo titulado `'Compra compartida'` con el porcentaje en `50` y el monto `= $ 15.000,00` para ARS 30000; sin botón "Quitar".
  - Elegir persona y "Guardar" → `api.setShare(expense, { personId, percent: 50 })` y el diálogo se cierra.
  - "Agregar persona" + escribir `Cuñada` + confirmar → `api.createPerson('Cuñada')` y la persona queda elegida.
  - Porcentaje `0`, `101`, `12,5` o vacío → "Guardar" deshabilitado; sin persona elegida → deshabilitado.
  - Compra ya compartida al 30% → abre en `30`, muestra "Quitar"; "Quitar" → `api.setShare(expense, null)`.
  - `setShare` rechaza → el diálogo sigue abierto con `strings.shared.saveError` = `'No se pudo guardar. Probá de nuevo.'`; mientras guarda, "Guardar" está deshabilitado.
  - Sin personas cargadas: el selector no está y se muestra directo el campo de nueva persona.
- [ ] **Step 2: Tests de `PurchasesTable`:** con `sharing`, una compra compartida muestra `50% · Cuñada` y su botón con `aria-pressed="true"`; una no compartida `aria-pressed="false"` sin texto; una rechazada no tiene botón; sin `sharing` no hay botón. El test de memo existente sigue pasando.
- [ ] **Step 3:** Correr `npm --prefix web test -- src/shared src/expenses/PurchasesTable` → FAIL.
- [ ] **Step 4:** Implementar `ShareButton`: ícono `UsersIcon` de lucide, botón `ghost` chico; el `Dialog` (`components/ui/dialog`) se monta solo después del primer toque. Persona con `Select` (`components/ui/select`), porcentaje con `Input inputMode="numeric"`, monto con `formatMoney(r2(amount * percent / 100), expense.currency)`. Textos en `strings.shared`: `title`, `person`, `addPerson: 'Agregar persona'`, `newPersonPlaceholder`, `percent: 'No es mío'`, `save: 'Guardar'`, `remove: 'Quitar'`, `shareAria`, `saveError`, `summary: (percent, name) => \`${percent}% · ${name}\``.
- [ ] **Step 5:** En `PurchaseRow`: el resumen `50% · Cuñada` (texto `text-xs text-muted-foreground`) junto a las etiquetas y el `ShareButton` a la derecha del monto, solo si hay `sharing` y la compra no es rechazada. El nombre sale de `sharing.people` (si no está, `strings.shared.unknownPerson`).
- [ ] **Step 6:** Conectar: `HomeTab`, `ExpensesTab` y `PurchaseHistory` llaman `useSharing()` y lo pasan hacia abajo (`HomeScreen`/`MonthExpenses` → `PeriodCard` → `CardsAccordion` → `PurchasesTable`).
- [ ] **Step 7:** `npm --prefix web test` → PASS; `npm --prefix web run build` → OK.
- [ ] **Step 8: Commit** `feat(web): mark a purchase as shared from its row`

### Task 5: "Incluye $X de gastos compartidos" en la tarjeta del período

**Files:**
- Modify: `web/src/home/PeriodCard.tsx`, `web/src/strings.ts`
- Test: `web/src/home/PeriodCard.test.tsx`

**Interfaces:**
- Consumes: `sharedByPerson` (Task 3), prop `sharing` (Task 4).

- [ ] **Step 1: Tests:**
  - Período con una compra ARS 30000 compartida al 50% con `Cuñada` → texto `strings.home.includesShared('$ 15.000,00')` = `'Incluye $ 15.000,00 de gastos compartidos'` como botón con `aria-expanded="false"`; al tocarlo, `aria-expanded="true"` y se ve `Cuñada` con `$ 15.000,00`.
  - Sin compras compartidas → el texto no está.
  - El total a pagar (`data-testid="home-total"`) no cambia.
  - Compra en USD compartida con el rate del grupo → suma convertida con `group.rate.rate`.
- [ ] **Step 2:** `npm --prefix web test -- src/home/PeriodCard.test.tsx` → FAIL.
- [ ] **Step 3:** Implementar: `sharedByPerson(group.expenses, sharing?.people ?? [], group.rate?.rate ?? null)`; debajo de la línea de `includesUsd`, si `total > 0`, un botón de texto `text-xs text-muted-foreground` con chevron que expande una lista persona → monto (mismo estilo de filas que la lista por categoría de "Más datos").
- [ ] **Step 4:** Correr → PASS.
- [ ] **Step 5: Commit** `feat(web): show what each person owes in the period card`

### Task 6: "Compras compartidas" en Balance

**Files:**
- Modify: `web/src/balance/balance.ts`, `web/src/balance/BalanceScreen.tsx`, `web/src/strings.ts`
- Test: `web/src/balance/balance.test.ts`, `web/src/balance/BalanceScreen.test.tsx`

**Interfaces:**
- Consumes: `Balance` de Task 1, `sharedByPerson` (Task 3).
- Produces: `Balance.cardsShared: number` = `sharedByPerson(<compras de los resúmenes que vencen en el mes>, [], rate).total`; `cardsTotal` resta `cardsShared`.

- [ ] **Step 1: Tests de `buildBalance`:** resumen que vence en 2026-11 con ARS 30000 al 50% y USD 10 al 50%, rate 1500 → `cardsShared: 22500`, `cardsTotal: 30000 + 15000 - 22500 = 22500`; sin rate → `cardsShared: 15000`; una compra compartida de un resumen que vence en otro mes no cuenta; sin compartidas → `cardsShared: 0`. El `balance` del mes usa el total restado.
- [ ] **Step 2: Test de pantalla:** con `cardsShared > 0` se ve `strings.balance.sharedPurchases` = `'Compras compartidas'` con `− $ 22.500,00` en verde (`tone="income"`) antes del total; con 0 no aparece.
- [ ] **Step 3:** `npm --prefix web test -- src/balance` → FAIL.
- [ ] **Step 4:** Implementar; las compras salen de `tab.cards.flatMap((c) => c.expenses)` de los mismos tabs que forman `cards`.
- [ ] **Step 5:** `npm --prefix web test` → PASS; `npm --prefix web run build` → OK.
- [ ] **Step 6: Commit** `feat(web): subtract the shared purchases from the cards in the balance`

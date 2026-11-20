# Mes de cada corte — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cada corte guarda su mes de resumen (`month`), la app agrupa los períodos por ese mes, Tarjetas lo propone y lo deja corregir antes de guardar, y un script asigna los meses a los cortes existentes.

**Architecture:** `Cycle` suma `month`. Los períodos (`Period`) lo heredan de su corte de cierre, y todo lo que hoy compara `period.end.startsWith(M)` pasa a comparar `period.month === M`. La lógica de propuesta y validación del mes va en un módulo puro de la web (`cards/cycleMonths.ts`). La regla de migración va en `scripts/lib/cycleMonths.js`, que usan el script nuevo, la migración vieja y el test de paridad.

**Tech Stack:** React + TypeScript + Vitest (web/), Node ESM + firebase-admin (scripts/), Vitest en la raíz para scripts y paridad.

**Spec:** `docs/superpowers/specs/2026-11-20-cycle-month-design.md`

## Global Constraints

- Formato del mes: `'YYYY-MM'`.
- La clave del corte no cambia: `cycleKey(accountId, closingDate)` = `cuenta_fecha`.
- Validación por cuenta: ordenando por `closingDate`, los `month` son **estrictamente crecientes**. Se permiten meses salteados.
- Propuesta: el mes siguiente al `month` del corte anterior por fecha de la cuenta (contando guardados y los ya propuestos); si no hay ninguno, el mes de su fecha de cierre.
- Selector de la vista previa: el mes propuesto, el anterior y el siguiente.
- Para un corte guardado sin `month`, `toAppConfig` usa `closingDate.slice(0, 7)` y hace `console.warn`. Es el único lugar donde se deduce el mes de la fecha, aparte del primer corte de una cuenta en la propuesta.
- Regla de migración: el mes de la fecha, salvo dos cortes en el mismo mes de fecha, donde el más temprano toma el mes anterior si está libre. Si algo queda ambiguo, no se escribe nada.
- Textos de la UI en español rioplatense, en `web/src/strings.ts`.
- Comandos: `cd web; npx vitest run`, `cd web; npx tsc -b`, `cd web; npx oxlint src`, en la raíz `npx vitest run test/<archivo>`.

## Review Focus

1. **Corte viejo cargado antes del primer guardado** (completar historia hacia atrás): la propuesta es su mes de fecha, y si choca con el corte siguiente la fila muestra el error. Test en la Task 3.
2. **Líneas pegadas fuera de orden de fecha:** las propuestas se calculan en orden de fecha, no de línea. Test en la Task 3.
3. **Cambio de mes en la vista previa que choca con otra fila de la vista previa:** las dos filas marcan error y "Guardar" queda deshabilitado; al corregirlo se habilita. Test en la Task 4.
4. **Cambio de año:** el corte posterior a uno de `2026-12` propone `2027-01`, y el selector ofrece `2026-12 / 2027-01 / 2027-02`. Test en la Task 3.
5. **Corregir un mes borrando y volviendo a cargar:** después de borrar el corte, la nueva carga propone de nuevo y guarda el mes elegido. Test en la Task 4.

---

### Task 1: `month` en el tipo `Cycle`, en la lectura de config y en las escrituras

**Files:**
- Modify: `web/src/cards/types.ts` (`Cycle`, `NewCycle`)
- Modify: `web/src/data/monthDoc.ts` (`toAppConfig`, sección `cycles`)
- Modify: `web/src/data/firestoreBackend.ts` (`addCycles`), `web/src/data/fakeBackend.ts` (`addCycles`), `web/src/data/dataStore.ts` (`addCycles`, el objeto `added`)
- Modify (fixtures, agregar `month`): `web/src/App.test.tsx`, `balance/balance.test.ts`, `cards/CyclesSection.test.tsx`, `data/dataStore.test.ts`, `data/fakeBackend.test.ts`, `data/monthDoc.test.ts`, `expenses/MonthExpenses.test.tsx`, `expenses/statements.test.ts`, `home/homePeriods.test.ts`, `home/HomeScreen.test.tsx`, `home/PeriodCard.test.tsx`, `data/monthsFor.test.ts` (helper `cardsWith`)
- Test: `web/src/data/monthDoc.test.ts`, `web/src/data/fakeBackend.test.ts`

**Interfaces:**
- Produces:
  - `type Cycle = { accountId: string; closingDate: string; dueDate: string | null; month: string }`
  - `type NewCycle = { closingDate: string; dueDate: string | null; month: string }`
  - `type ParsedCycle = Omit<NewCycle, 'month'>` (en `types.ts`; lo devuelve `parseCyclesText` desde la Task 3)

- [ ] **Step 1: Escribir los tests que fallan**
  - En `monthDoc.test.ts`, `toAppConfig reads the month of each cycle`: la config cruda con `cycles: { 'a_2026-10-01': { accountId: 'a', closingDate: '2026-10-01', dueDate: null, month: '2026-09' } }` da `cycles[0].month === '2026-09'`.
  - `toAppConfig falls back to the closing month and warns for a cycle without month`: sin `month`, da `'2026-10'` y llama a `console.warn` una vez (`vi.spyOn(console, 'warn')`).
  - En `fakeBackend.test.ts`, `addCycles stores the month`: después de `addCycles('a', [{ closingDate: '2026-10-01', dueDate: null, month: '2026-09' }])`, el config leído tiene ese `month`.
- [ ] **Step 2:** `cd web; npx vitest run src/data/monthDoc.test.ts src/data/fakeBackend.test.ts`. Esperado: FAIL en los tres.
- [ ] **Step 3:** Agregar `month` a los tipos y a `toAppConfig` (con el resguardo), y escribir `month` en las tres funciones `addCycles`. `parseCyclesText` pasa a devolver `ParsedCycle[]`; `CyclesSection` le agrega temporalmente `month: closingDate.slice(0, 7)` antes de `addCycles` (lo reemplaza la Task 4).
- [ ] **Step 4:** Agregar `month` a todos los fixtures de la lista, con su mes de fecha (`closingDate.slice(0, 7)`), salvo que el test necesite otro. En `monthsFor.test.ts`, `cardsWith` lo deriva igual.
- [ ] **Step 5:** `cd web; npx vitest run; npx tsc -b`. Esperado: todo PASS, sin errores de tipos.
- [ ] **Step 6: Commit** — `feat(web): store the month of each card closing`

### Task 2: Los períodos usan el mes del corte

**Files:**
- Modify: `web/src/expenses/statements.ts` (`Period`, `buildPeriods`, `buildAccountViews`, `computeTotalToPay`, `currentGroupMonth`)
- Modify: `web/src/home/homePeriods.ts` (`itemForMonth`, el chequeo del "open" en `buildHomePeriods`)
- Modify: `web/src/data/monthsFor.ts` (`accountsOf`, `currentGroup`, `periodsClosingIn`, el mes cerrado de `homeMonths`, `offeredMonths`)
- Modify: `test/parity.months.test.ts` (la llamada a `buildPeriods`, línea ~138; pasarle los cortes)
- Test: `web/src/expenses/statements.test.ts`, `web/src/home/homePeriods.test.ts`, `web/src/data/monthsFor.test.ts`

**Interfaces:**
- Consumes: `Cycle` con `month` (Task 1).
- Produces:
  - `type CycleDates = { closingDate: string; month: string }` (exportado de `statements.ts`)
  - `type Period = { start: string; end: string; month: string }`
  - `buildPeriods(cycles: CycleDates[]): Period[]`: newest first; el período i va del cierre anterior + 1 al cierre i, con `month` del corte i; los duplicados por `closingDate` se ignoran.
  - `currentGroupMonth(cyclesByAccount: CycleDates[][], today: string): string`: por cuenta, el `month` del primer corte con `closingDate >= today`; el menor entre cuentas. Si no hay ninguno, el mes siguiente al mayor `month`. Sin cortes, `today.slice(0, 7)`.

- [ ] **Step 1: Escribir los tests que fallan**
  - `statements.test.ts`: `buildPeriods takes the month from the closing cycle`: `buildPeriods([{ closingDate: '2026-08-27', month: '2026-08' }, { closingDate: '2026-10-01', month: '2026-09' }, { closingDate: '2026-10-29', month: '2026-10' }])` es `[{ start: '2026-10-02', end: '2026-10-29', month: '2026-10' }, { start: '2026-08-28', end: '2026-10-01', month: '2026-09' }]`. Adaptar los tests existentes de `buildPeriods` a la firma nueva.
  - `statements.test.ts`: `computeTotalToPay picks the period by its month` (corte 01/10 con mes 2026-09 cuenta para `'2026-09'`).
  - `homePeriods.test.ts`: `an early closing assigned to the previous month belongs to that month`: cuenta con cortes 27/08 (`2026-08`), 01/10 (`2026-09`), 29/10 (`2026-10`) y compras el 15/09 y el 15/10. `groupForMonth(..., '2026-09', ...)` tiene el período 28/08–01/10 con la compra del 15/09, y `'2026-10'` tiene 02/10–29/10 con la del 15/10.
  - `homePeriods.test.ts`, `currentGroupMonth`: adaptar los tres tests existentes a `CycleDates[][]` y sumar `uses the stored month, not the closing date`: `currentGroupMonth([[{ closingDate: '2026-08-27', month: '2026-08' }, { closingDate: '2026-10-01', month: '2026-09' }]], '2026-09-20')` es `'2026-09'`.
  - `monthsFor.test.ts`: `groupMonths reads the periods by their stored month`: con la misma cuenta, `groupMonths(cards, '2026-09', existing)` incluye `'2026-08'`, `'2026-09'` y `'2026-10'` (el período 28/08–01/10 toca los tres meses calendario) y `offeredMonths` incluye `'2026-09'`.
- [ ] **Step 2:** `cd web; npx vitest run src/expenses src/home src/data/monthsFor.test.ts`. Esperado: FAIL en los nuevos (y errores de tipos por la firma).
- [ ] **Step 3:** Implementar las firmas de arriba. `tabIdFor` no cambia (va por fechas). En `buildHomePeriods` y `currentGroup`, el "open" entra cuando el `month` del último corte por fecha es menor que el mes actual. Reemplazar todo `end.startsWith(month)` y `monthOfDay(period.end)` por `period.month`.
- [ ] **Step 4:** `cd web; npx vitest run; npx tsc -b`, y en la raíz `npx vitest run test/parity.months.test.ts`. Esperado: todo PASS.
- [ ] **Step 5: Commit** — `feat(web): group the periods by the stored month of their closing`

### Task 3: Propuesta y validación del mes

**Files:**
- Create: `web/src/cards/cycleMonths.ts`
- Test: `web/src/cards/cycleMonths.test.ts`

**Interfaces:**
- Consumes: `Cycle`, `NewCycle`, `ParsedCycle` (Task 1); `addMonths` de `@/fixed/fixedApi`.
- Produces:
  - `proposeCycleMonths(stored: Cycle[], parsed: ParsedCycle[]): NewCycle[]`: `stored` son los cortes de una cuenta. Devuelve los `parsed` en orden de fecha, cada uno con su propuesta.
  - `type CycleMonthError = 'duplicateMonth' | 'monthOrder'`
  - `cycleMonthErrors(stored: Cycle[], pending: NewCycle[]): Record<string, CycleMonthError>`: clave `closingDate` de un corte de `pending`. `duplicateMonth` si otro corte (guardado o pendiente) tiene el mismo mes; si no, `monthOrder` si rompe el orden estrictamente creciente con su vecino anterior o siguiente por fecha.
  - `monthChoices(proposed: string): string[]`: `[addMonths(p, -1), p, addMonths(p, 1)]`.

- [ ] **Step 1: Escribir los tests que fallan** (`cycleMonths.test.ts`)
  - `proposes the month after the previous closing`: guardado 27/08 `2026-08`; parsed 01/10 y 29/10 → meses `'2026-09'` y `'2026-10'`.
  - `proposes the closing month for the first closing of an account`: sin guardados, 05/03/2026 → `'2026-03'`.
  - `proposes in date order whatever the line order`: parsed `[29/10, 01/10]` con guardado 27/08 → `[{ closingDate: '2026-10-01', month: '2026-09' }, { closingDate: '2026-10-29', month: '2026-10' }]`.
  - `crosses the year`: guardado 20/12/2026 `2026-12`; parsed 20/01/2027 → `'2027-01'`; `monthChoices('2027-01')` es `['2026-12', '2027-01', '2027-02']`.
  - `a closing older than every stored one gets its own month and is flagged when it clashes`: guardado 22/10 `2026-10`; parsed 30/09 → `'2026-09'`, sin error. Si se le pone `'2026-10'`, `cycleMonthErrors` da `{ '2026-09-30': 'duplicateMonth' }`.
  - `flags a month equal to a stored one, and the order`: guardados 27/08 `2026-08` y 29/10 `2026-10`; pending 01/10 con `'2026-10'` → `duplicateMonth`; con `'2026-11'` → `monthOrder`; con `'2026-09'` → `{}`.
  - `flags two pending closings with the same month`: los dos quedan con `duplicateMonth`.
  - `allows skipped months`: guardado `2026-06` y pending `2026-08` → `{}`.
- [ ] **Step 2:** `cd web; npx vitest run src/cards/cycleMonths.test.ts`. Esperado: FAIL (no existe el módulo).
- [ ] **Step 3:** Implementar las tres funciones en `web/src/cards/cycleMonths.ts`.
- [ ] **Step 4:** Mismo comando. Esperado: PASS.
- [ ] **Step 5: Commit** — `feat(web): propose and validate the month of new card closings`

### Task 4: Tarjetas, vista previa con el mes antes de guardar

**Files:**
- Modify: `web/src/cards/CyclesSection.tsx`
- Modify: `web/src/strings.ts` (sección `cards`)
- Test: `web/src/cards/CyclesSection.test.tsx`

**Interfaces:**
- Consumes: `parseCyclesText` → `ParsedCycle[]` (Task 1), `proposeCycleMonths`, `cycleMonthErrors`, `monthChoices` (Task 3), `strings.gastos.monthLabel` para mostrar meses.
- Produces: strings nuevas en `strings.cards`: `monthColumn: 'Mes'`, `previewHeading: (account: string) => \`Cortes a agregar — ${account}\``, `save: 'Guardar'`, `monthAria: (closing: string) => \`Mes del corte ${closing}\``, `cycleMonthErrors: { duplicateMonth: (month: string) => \`ya hay un corte de ${month}.\`, monthOrder: 'el mes no sigue el orden de las fechas.' }`. `cancel` ya existe.

- [ ] **Step 1: Escribir los tests que fallan** (`CyclesSection.test.tsx`)
  - `shows a preview with the proposed month instead of saving right away`: guardado acc1 05/03 `2026-03`; se pegan `05/04/2026 15/04/2026` y se toca "Cargar fechas". `api.addCycles` no se llamó, y el selector `Mes del corte 05/04/2026` tiene elegido abril 2026.
  - `saves the cycles with the chosen month`: se cambia el selector a mayo 2026 y se toca "Guardar". `addCycles` se llama con `('acc1', [{ closingDate: '2026-04-05', dueDate: '2026-04-15', month: '2026-05' }])`, la vista previa se cierra y el texto queda vacío.
  - `cancel closes the preview without saving and keeps the text`.
  - `two rows with the same month show the error and disable save` (Review Focus 3): se pegan dos líneas y a la segunda se le pone el mes de la primera. Las dos filas muestran el texto de `duplicateMonth`, "Guardar" está deshabilitado, y al corregir se habilita.
  - `after deleting a closing, loading it again proposes and saves the new month` (Review Focus 5): con `rerender` sin el corte borrado, la nueva carga propone de nuevo y guarda el mes elegido.
  - `the list shows the month of each stored closing`: columna "Mes" con `strings.gastos.monthLabel(c.month)`.
- [ ] **Step 2:** `cd web; npx vitest run src/cards/CyclesSection.test.tsx`. Esperado: FAIL en los nuevos.
- [ ] **Step 3:** En `CyclesSection`:
  - El submit, si el texto es válido, guarda la vista previa con `proposeCycleMonths(own, parsed)` en estado (`preview: NewCycle[] | null`).
  - La vista previa muestra una fila por corte (cierre, vencimiento, `<select>` con `monthChoices` del mes **propuesto**, que no cambia al elegir otro), el error de `cycleMonthErrors(own, preview)` en la fila, y los botones Cancelar y Guardar. Guardar está deshabilitado con errores o mientras guarda.
  - Guardar llama a `api.addCycles(account.id, preview)` con `guardedBulk`; si sale bien, limpia la vista previa y el texto.
  - Sacar el `month` temporal de la Task 1.
  - Agregar la columna "Mes" a la tabla de guardados.
- [ ] **Step 4:** `cd web; npx vitest run; npx tsc -b; npx oxlint src`. Esperado: PASS y sin warnings nuevos.
- [ ] **Step 5: Commit** — `feat(web): preview and choose the month when loading card closings`

### Task 5: Migración de los cortes existentes

**Files:**
- Create: `scripts/lib/cycleMonths.js`
- Create: `scripts/assign-cycle-months.js`
- Modify: `scripts/lib/migration.js:105` (los cortes migrados llevan `month`, con `assignCycleMonths`)
- Modify: `test/parity.months.test.ts` (`loadOld` y `loadNew`: asignar meses con `assignCycleMonths` a los cortes que no tienen)
- Modify: `test/migration.test.js:166` (el corte esperado lleva `month: '2026-10'`)
- Modify: `package.json` (script `"cycles:months": "node scripts/assign-cycle-months.js"`)
- Modify: `RUNBOOK.md` (sección nueva "Mes de los cortes")
- Test: `test/cycleMonths.test.js`

**Interfaces:**
- Produces:
  - `assignCycleMonths(cycles: { accountId, closingDate, month? }[]): { months: Record<string, string>, conflicts: string[] }`: `months` usa como clave `cycleKey` (`cuenta_fecha`) y trae solo los cortes **sin** `month`. Respeta los `month` guardados. `conflicts` son mensajes legibles (cuenta, fechas). Si hay conflictos, `months` igual se calcula, pero el script no escribe.

- [ ] **Step 1: Escribir los tests que fallan** (`test/cycleMonths.test.js`)
  - `assigns the previous month to the early one of two closings in the same month`: los 15 cortes de Facu del dump (`2025-10-02 2025-10-30 2025-11-27 2025-12-31 2026-01-29 2026-02-26 2026-03-26 2026-04-30 2026-05-28 2026-07-02 2026-07-30 2026-08-27 2026-10-01 2026-10-29 2026-11-26`) dan, en ese orden, `2025-09 2025-10 2025-11 2025-12 2026-01 2026-02 2026-03 2026-04 2026-05 2026-06 2026-07 2026-08 2026-09 2026-10 2026-11`, sin conflictos.
  - `leaves an account without double months on its closing months`: los de Mai (`2025-09-25 2025-10-23 2025-11-20 2025-12-24 2026-01-22 2026-02-19 2026-03-19 2026-04-23 2026-05-21 2026-06-25 2026-07-23 2026-08-20 2026-09-24 2026-10-22 2026-11-19`) dan el mes de su fecha.
  - `reports a conflict when the previous month is taken too`: cortes 25/09, 01/10 y 29/10 → conflicto que nombra la cuenta y `2026-10-01`.
  - `keeps stored months and only assigns the missing ones` (re-ejecución): un corte ya con `month` no aparece en `months`; un nuevo sin `month` que rompería el orden respecto de los guardados es un conflicto.
- [ ] **Step 2:** `npx vitest run test/cycleMonths.test.js`. Esperado: FAIL.
- [ ] **Step 3:** Implementar `assignCycleMonths` en `scripts/lib/cycleMonths.js`.
- [ ] **Step 4:** Implementar `scripts/assign-cycle-months.js`:
  - Mismo esquema de destino que `migrate-to-months.js` (emulador o producción, nunca los dos).
  - Lee `config/cards` e imprime por cuenta `fecha → mes`, marcando con `*` los que difieren del mes de su fecha.
  - Con conflictos: los lista y sale con código 1.
  - Con `--write` y sin conflictos: un `set(..., { merge: true })` con `{ cycles: { [key]: { month } } }` solo para los que faltan, y después imprime cuántos escribió.
- [ ] **Step 5:** Actualizar `migration.js`, la paridad y `migration.test.js`. Correr `npx vitest run test/cycleMonths.test.js test/migration.test.js test/parity.months.test.ts`. Esperado: PASS.
- [ ] **Step 6:** Ensayo con el emulador:
  - `npm run dev:emulators` y `npm run dev:seed`, siguiendo el RUNBOOK.
  - `FIRESTORE_EMULATOR_HOST=localhost:8080 npm run cycles:months` muestra los tres cambios de Facu y ningún conflicto.
  - Con `--write`, una segunda corrida dice que escribió 0.
- [ ] **Step 7:** En el RUNBOOK, la sección "Mes de los cortes", en PowerShell:
  1. Ensayo en el emulador (paso 6).
  2. `$env:GCP_PROJECT_ID='<id>'; npm run cycles:months`: revisar la salida.
  3. Lo mismo con `-- --write`.
  4. Desplegar la web con `npm run web:deploy`.
  5. Recargar la app y verificar que Gastos → septiembre 2026 muestra el período 28/08–01/10 de BBVA Facu.
- [ ] **Step 8: Commit** — `feat(scripts): assign the month of the existing card closings`

---

## Después del plan

La migración en producción y el despliegue los corre el usuario, o el asistente con su OK explícito, siguiendo el RUNBOOK. No forman parte de ninguna tarea.

# Mes de cada corte: guardado, no calculado

Fecha: 2026-11-20

## Intención

Inicio y Gastos agrupan los períodos de las tarjetas **por mes**: "noviembre" es, para cada cuenta, el período que termina en su corte de noviembre. Hoy ese mes se deduce del mes de la fecha de cierre (`closingDate.slice(0, 7)`). Eso falla cuando un banco cierra a principio de mes: el corte del 01/10 en realidad es el resumen de septiembre.

En los datos de producción (dump del 19/11) BBVA Facu tiene tres casos, siempre con la misma forma (un mes sin corte y el siguiente con dos):

| Mes | Cortes con la regla actual |
|---|---|
| 2025-10 | 02/10/2025 y 30/10/2025 |
| 2026-06 | ninguno |
| 2026-07 | 02/07/2026 y 30/07/2026 |
| 2026-09 | ninguno |
| 2026-10 | 01/10/2026 y 29/10/2026 |

Con la regla actual el período del corte temprano no aparece en ningún mes, ni en Gastos ni en Inicio (por ejemplo, 28/08–01/10/2026), y el mes sin corte queda vacío para esa cuenta. BBVA Mai no tiene casos.

El usuario quiere que **el mes de cada corte se cargue y se guarde**, así la app no depende de calcularlo.

## Objetivos

- Cada corte guarda el mes de resumen al que pertenece (`month`, `YYYY-MM`).
- Todo lo que hoy busca "el corte de la cuenta que cierra en el mes M" pasa a buscar "el corte de la cuenta cuyo `month` es M".
- Al cargar cortes, la app **propone** el mes de cada uno y el usuario lo ve, y puede corregirlo, antes de guardar (enfoque B, elegido por el usuario).
- Los datos existentes se migran una vez, y después de migrar los tres casos de Facu quedan bien sin intervención manual.

## No objetivos

- No cambia cómo se arma un período: sigue siendo (corte anterior, este corte], por fechas.
- No cambia Balance ni Historial: agrupan por **mes de vencimiento** (`dueMonthOf`), no por mes de corte.
- No cambia la clave de los cortes (`cuenta_fechaDeCierre`) ni el resto de `config/cards`.
- No se agrega editar el mes de un corte ya guardado (ver "Decisiones").

## Anti-objetivos

- Que una cuenta pueda tener dos cortes con el mismo mes, o que un corte más nuevo tenga un mes anterior o igual al de uno más viejo.
- Que algún total de un mes que hoy está bien cambie después de migrar. Solo deben cambiar los meses de Facu de la tabla de arriba (y sus vecinos, que ganan o pierden el período mal asignado).
- Que la app vuelva a deducir el mes de la fecha en algún lugar nuevo.
- Que la migración pise un `month` que ya fue cargado.

## Enfoques considerados

- **A. Mes obligatorio en cada línea de texto** (`09/2026 01/10/2026 09/10/2026`). Es lo más explícito, pero hay que tipear más y se puede errar el mes sin que nada lo marque.
- **B. Mes propuesto automáticamente y visible antes de guardar** (elegido). Cada corte nuevo toma el mes siguiente al del corte anterior de esa cuenta. El usuario ve la propuesta y puede cambiarla. En el caso normal no se tipea nada extra, y con los datos de Facu acierta los tres casos.
- **C. Por defecto el mes de la fecha de cierre, editable después en la lista.** Es lo más parecido a hoy, pero los cortes de principio de mes habría que corregirlos siempre a mano.

## Diseño

### Datos

- `config/cards.cycles[cuenta_fecha]` suma `month: 'YYYY-MM'`. El resto queda igual: `accountId`, `closingDate`, `dueDate`.
- `Cycle` y `NewCycle` (`web/src/cards/types.ts`) suman `month: string`.
- `toAppConfig` (`web/src/data/monthDoc.ts`) lee `month`. Si un corte no lo tiene (solo puede pasar antes de migrar), usa el mes de la fecha de cierre y lo avisa en la consola. Es un resguardo para el despliegue, no una regla. *(Decisión del builder: puede ser un error duro si se garantiza migrar antes de desplegar.)*
- Las reglas de Firestore no validan el contenido de `cycles`, así que no cambian.
- También tienen que escribir y leer `month`: `firestoreBackend.addCycles`, `fakeBackend` (y su semilla), `dataStore.addCycles`, `scripts/lib/migration.js` (la migración vieja a documentos por mes, que copia los cortes con `pick`) y `scripts/seed-emulator.js`, si arma cortes.

### Regla de validación (una sola, compartida)

Por cuenta, ordenando los cortes por `closingDate`, los `month` tienen que ser **estrictamente crecientes**. Implica que no hay dos cortes con el mismo mes. Se permiten meses salteados: si falta cargar un corte, ese mes queda vacío para la cuenta, igual que hoy.

### Propuesta de mes al cargar (enfoque B)

`parseCyclesText` (`web/src/cards/cardLogic.ts`) sigue leyendo las líneas `dd/mm/aaaa [dd/mm/aaaa]`. Después, para cada corte nuevo en orden de fecha:

- Si la cuenta (sumando los guardados y los nuevos ya propuestos) tiene un corte anterior por fecha, se propone **el mes siguiente al `month` de ese corte**.
- Si no tiene ninguno, se propone el mes de su fecha de cierre.

Ejemplo, Facu con el 27/08/2026 guardado como `2026-08`: si se carga `01/10/2026`, se propone `2026-09`, y si después se carga `29/10/2026`, se propone `2026-10`.

Cargar un corte viejo entre dos guardados puede proponer un mes que choca con el corte siguiente. La validación lo marca y el usuario lo corrige en la vista previa.

### Tarjetas: vista previa antes de guardar

Hoy "Agregar" valida el texto y guarda directamente. Con este cambio, "Agregar" valida el texto y muestra una **vista previa**: una fila por corte nuevo con la fecha de cierre, el vencimiento y un selector de mes con el propuesto ya elegido. Los botones son "Guardar" y "Cancelar".

```
Cortes a agregar — BBVA Facu
  Cierre       Vence        Mes
  01/10/2026   09/10/2026   [ septiembre 2026 ▾ ]
  29/10/2026   11/11/2026   [ octubre 2026    ▾ ]
                                [Cancelar] [Guardar]
```

- **El selector de mes:** muestra el mes propuesto, el anterior y el siguiente, para que elegir uno lejano no sea fácil por accidente. *(Decisión del builder: puede ofrecer más meses.)*
- **Al cambiar un mes:** se vuelve a validar todo, contra los cortes guardados y contra los otros de la vista previa. Los errores se muestran en la fila (por ejemplo, "BBVA Facu ya tiene un corte de octubre 2026"), y "Guardar" queda deshabilitado mientras haya errores. Las propuestas de las filas siguientes no se recalculan solas: lo que el usuario eligió no se pisa.
- **La lista de cortes guardados:** muestra el mes de cada uno, como columna o como etiqueta.

### Cálculos

Hay que reemplazar "el período que termina en M" por "el período cuyo corte tiene `month` M". Lugares conocidos:

- `web/src/expenses/statements.ts`: `buildPeriods` recibe los cortes (o fecha + mes) y cada `Period` suma `month`. `computeTotalToPay` deja de usar `period.end.startsWith(month)`. `currentGroupMonth` pasa a trabajar con los meses de los cortes:
  - Mes actual: el `month` del primer corte de hoy en adelante de cada cuenta, y el menor entre cuentas.
  - Si no hay ningún corte futuro: el mes siguiente al último `month`.
- `web/src/home/homePeriods.ts`: `itemForMonth` usa `tab.period.month`. El "open" se agrega cuando el último corte de la cuenta tiene `month` menor que M (hoy compara el mes de la fecha).
- `web/src/data/monthsFor.ts`: `periodsClosingIn`, `currentGroup` y `offeredMonths` (`monthOfDay(period.end)` pasa a ser `period.month`).
- Hay que buscar cualquier otro `period.end.startsWith(` o `end.slice(0, 7)` que represente "mes del período". `PeriodCard` muestra fechas, no meses, así que no cambia.

`defaultMonth` y `HistoryScreen` no dependen del mes de corte y quedan igual. Balance usa el mes de vencimiento y queda igual.

### Migración de los datos existentes

Un script nuevo, `scripts/assign-cycle-months.js`, con el mismo patrón que `migrate-to-months.js`: apunta al emulador o a producción según las variables de entorno, y nunca a las dos.

- **Por defecto solo muestra.** Imprime, por cuenta, cada corte con el mes que le asignaría, y marca los que difieren de su mes de fecha.
- **Con `--write`** escribe solo el campo `month` de los cortes que no lo tienen, en una sola escritura a `config/cards` (merge). Vuelve a correrse sin efecto.
- **Regla de la migración:** cada corte toma el mes de su fecha de cierre, salvo cuando la cuenta tiene **dos cortes en el mismo mes de fecha**. En ese caso, el más temprano toma el mes anterior, si ese mes no tiene corte. Con los datos actuales:
  - 02/10/2025 → 2025-09
  - 02/07/2026 → 2026-06
  - 01/10/2026 → 2026-09
  - El resto queda con su mes de fecha.
- **Ambigüedades:** si queda alguna, el script no escribe y lista los conflictos para resolverlos a mano. Son dos cortes en un mes con el anterior también ocupado, o un resultado que rompe la validación.
- **Por qué no la regla secuencial de la carga:** el primer corte de Facu (02/10/2025) es temprano. Si se empezara desde el mes de su fecha, corrían un mes todos los siguientes.

La lógica pura (asignar meses a una lista de cortes) va en `scripts/lib/` con tests. El orden de operación va en el RUNBOOK:

1. Ensayo contra el emulador cargado con el dump.
2. Correr en producción con `--write`.
3. Desplegar la web.

Antes del despliegue la web vieja ignora el campo extra, porque `toAppConfig` elige los campos uno por uno.

## Decisiones (del asistente, para revisar)

- **Editar el mes de un corte guardado no entra.** Para corregirlo se borra el corte y se vuelve a cargar. Mantiene el alcance chico; se puede agregar después.
- **Se permiten meses salteados**, por si falta un corte. La validación solo exige meses crecientes.
- **Resguardo en `toAppConfig`:** para un corte sin `month` usa el mes de la fecha y lo avisa en la consola, solo para el despliegue.
- **El selector de la vista previa** ofrece el mes propuesto ±1.
- **Test de paridad:** `test/parity.months.test.ts` arma el lado viejo desde las colecciones viejas, que no tienen `month`. A los dos lados se les asignan los meses con la misma función de `scripts/lib`.
- **Re-ejecución con datos mezclados:** si una cuenta tiene cortes con y sin `month` (por ejemplo, una pestaña con la versión vieja que agregó un corte después del despliegue), el script asigna los que faltan respetando los meses guardados y reporta como conflicto cualquier ruptura de la validación.

## Pruebas esperadas

- La regla de validación: meses crecientes, duplicado contra guardados y dentro de la vista previa, meses salteados permitidos.
- La propuesta de mes: con y sin cortes previos, varios cortes en una carga, y los tres casos de Facu.
- La migración: los tres casos de Facu, una cuenta sin conflictos que queda igual, la detección de ambigüedad, y que sea re-ejecutable.
- `homePeriods` / `groupForMonth` / `monthsFor`: un corte del 01/10 con `month` 2026-09 aparece en septiembre y no en octubre.
- El test de paridad contra el dump sigue pasando.
- Tarjetas: la vista previa muestra el mes propuesto, permite cambiarlo y bloquea "Guardar" con errores.

## Queda para el builder

- Cómo se ve exactamente la vista previa en el teléfono (tabla o tarjetas), siguiendo el estilo de `CyclesSection`.
- Los textos nuevos en `strings`.
- Si `buildPeriods` recibe `Cycle[]` o pares fecha/mes.

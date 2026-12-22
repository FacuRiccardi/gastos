# Impuestos y devoluciones de cada resumen

Fecha: 2026-12-22

## Intención

Cuando el banco arma el resumen de una cuenta, además de las compras cobra impuestos (sellos, IVA de comisiones, percepciones, etc.). Algunos de esos impuestos los devuelve después, como un crédito en un resumen. Ninguna de las dos cosas llega por los avisos de Payway, así que hoy la app no las conoce y el **Balance** del mes no coincide con lo que realmente se paga.

El usuario quiere cargar a mano, en un resumen puntual, los impuestos y las devoluciones que trae, para que el Balance del mes en que vence ese resumen refleje lo pagado.

## Objetivos

- Cargar, para un resumen (cuenta + corte), una lista de líneas. Cada línea es un **impuesto** o una **devolución**, con un monto en pesos y una descripción opcional.
- Ver, agregar y borrar esas líneas desde **Presupuesto**, en una tarjeta nueva, eligiendo el mes del resumen. Solo se cargan en resúmenes ya cerrados.
- En **Inicio**, avisar cuando un resumen cerrado no tiene sus impuestos cargados, revisando todo el histórico y sin agregar lecturas a la base.
- En **Balance**, bloque Tarjetas, mostrar una fila por cuenta, "Impuestos {cuenta}". La fila muestra el **neto** de los resúmenes de esa cuenta que vencen en el mes: impuestos menos devoluciones. Ese neto se suma al "Total tarjetas" y, por lo tanto, al balance. El historial de Balance lo incluye, porque usa la misma cuenta (`buildBalance`).

## No objetivos

- No cambia nada de las compras: ni el gasto del mes, ni el total a pagar, ni el tope, ni las categorías, ni lo compartido. **Inicio y Gastos quedan iguales.**
- No hay impuestos en dólares (ver "Decisiones").
- No se editan líneas ya cargadas: para corregir una, se borra y se vuelve a cargar.
- No se detallan las líneas en Balance: ahí solo aparece el neto.

## Anti-objetivos

- Que un impuesto o una devolución cambie algún número de Inicio o de Gastos.
- Que un impuesto se reparta como compra compartida ("otros pagan"): lo paga entero la casa.
- Que borrar un corte para corregir su mes (el flujo que define `2026-11-20-cycle-month-design.md`) haga perder las líneas cargadas en él sin aviso.
- Que el bloque Tarjetas de Balance se llene de filas en cero para las cuentas sin impuestos.

## Enfoques considerados

- **A. Dos totales por corte** ("impuestos" y "devoluciones") guardados en el corte. Es lo más simple, pero obliga a sumar a mano las varias líneas del PDF y no deja rastro de qué se cargó.
- **B. Una lista de líneas por resumen** (elegido por el usuario). Se carga cada línea tal como figura en el resumen, y Balance muestra solo el neto. Cuesta un poco más de pantalla y de reglas. Se propuso cargarlas en Tarjetas, junto a cada corte, pero el usuario prefirió una tarjeta nueva en **Presupuesto**, donde ya se carga a mano todo lo de cada mes.
- **C. Como B, pero cargadas desde Balance.** Queda junto al resultado, pero Balance hoy es de solo lectura. Además, los cortes que definen el resumen se administran en Tarjetas, y un resumen sin impuestos no tiene fila para tocar.

## Diseño

### Datos

Hay un documento nuevo, `config/statementTaxes`, con la misma forma que los demás documentos `config/*` de la web: un único campo `items`.

```
config/statementTaxes
  items:
    "<accountId>_<closingDate>":        // la misma clave que los cortes en config/cards.cycles
      lines:
        "<lineId>":                     // generado
          kind: "tax" | "refund"
          amount: number                // pesos, > 0, a lo sumo 2 decimales
          note: string                  // opcional, puede faltar
      none: true                        // opcional: "este resumen no tiene impuestos"
```

- La clave del resumen es la misma que la del corte. No hace falta que el corte exista para guardarla, y se lee aunque el corte no esté (ver "Borrar un corte").
- **El signo lo da `kind`, no el monto.** El neto de un resumen es la suma de los `tax` menos la suma de los `refund`, y puede ser negativo.
- Agregar una línea es un merge de `items.<resumen>.lines.<lineId>`. Borrarla es un `deleteField` de esa misma ruta. Si un resumen se queda sin líneas, su mapa vacío puede quedar: se trata igual que si no existiera.
- `none: true` marca un resumen que no trae impuestos, para que deje de figurar como pendiente (ver "Aviso en Inicio"). Se pone y se saca desde Presupuesto; sacarlo es un `deleteField`. Si el resumen tiene líneas, `none` se ignora.
- `AppConfig` (`web/src/data/types.ts`) suma `statementTaxes: Record<cycleId, { lines: TaxLine[]; none: boolean }>`, y `toAppConfig` (`monthDoc.ts`) lo lee. `readConfig` suma `statementTaxes` a los documentos de config que ya lee en paralelo. El `Backend` suma `addTaxLine(cycleId, line)`, `removeTaxLine(cycleId, lineId)` y `setNoTaxes(cycleId, none)`, implementados en `firestoreBackend`, `fakeBackend` y `dataStore`, igual que las demás escrituras de config.

### Reglas de Firestore

Se agrega `'statementTaxes'` a la lista de `match /config/{doc}` (`doc in ['categories', 'fixedTypes', 'merchants', 'people', 'statementTaxes']`). Ese bloque ya exige `isHousehold()` y que el documento solo tenga `items`. Hay que sumar los tests correspondientes en `test/rules.*`: un miembro del hogar puede escribirlo, alguien sin el claim no, y no se aceptan claves fuera de `items`.

*(Decisión del asistente: la forma de cada línea, es decir kind, monto y nota, se valida en la app, como con las demás colecciones de config. Las reglas solo cuidan quién escribe y la forma del documento: "Values are validated by the app".)*

### Presupuesto: cargar las líneas

**Presupuesto** suma una cuarta tarjeta plegable, "Impuestos de tarjetas", después de las de fijos, ingresos y ahorros, y tope (`BudgetScreen`, `BudgetTab`, y `BudgetSection` suma `'taxes'`). Igual que las tarjetas de fijos y de tope, tiene un selector de mes con ‹ ›.

**El mes es el del resumen**, el `month` guardado en el corte: es como Inicio y Gastos llaman a los resúmenes ("resumen de noviembre"). Para ese mes, la tarjeta muestra un bloque por cuenta con el corte de ese `month`, con sus fechas de cierre y de vencimiento. Así queda claro en qué Balance va a contar: el del mes de vencimiento. *(Decisión del asistente.)*

```
Impuestos de tarjetas          ‹ noviembre 2026 ›

BBVA Facu · cierra 27/11 · vence 09/12 (cuenta en Balance de diciembre)
  Impuesto      Sellos                   $ 12.000    [🗑]
  Impuesto      IVA comisión              $ 8.300    [🗑]
  Devolución    Percepción septiembre    − $ 3.000   [🗑]
  Neto                                   $ 17.300
  [ Impuesto ▾ ]  [ Monto ]  [ Descripción (opcional) ]  [Agregar]

BBVA Mai · cierra 30/11 · vence 12/12 (cuenta en Balance de diciembre)
  Sin impuestos cargados.
  [ Impuesto ▾ ]  [ Monto ]  [ Descripción (opcional) ]  [Agregar]
```

- Las cuentas se muestran en el mismo orden que en el resto de la app (por nombre). Una cuenta sin corte para ese mes muestra "Sin corte cargado para noviembre" y no permite cargar. Los cortes se cargan en Tarjetas.
- **Solo se carga en resúmenes cerrados.** Un corte está cerrado desde el día siguiente a su fecha de cierre (Buenos Aires): `closingDate < hoy`, porque el día de cierre todavía pertenece al período. Un corte abierto muestra "El resumen de noviembre cierra el 27/11" y no tiene formulario ni botón "Sin impuestos". Esta regla es una sola función (`isClosed(cycle, today)`), compartida por la tarjeta y el aviso de Inicio.
- **"Sin impuestos".** Un resumen cerrado y sin líneas muestra un botón "No tiene impuestos" que pone `none`. Con la marca puesta, muestra "Sin impuestos" y un botón para desmarcarlo. Cargar una línea no necesita sacar la marca: con líneas, se ignora.
- El mes inicial es el del resumen cerrado más reciente (el corte cerrado con la fecha de cierre más nueva, de cualquier cuenta); sin cortes cerrados, el del resumen actual (`currentGroupMonth`). El resumen actual siempre está abierto, así que abrir ahí no serviría para cargar. Cuando se llega desde el aviso de Inicio, el mes es el del resumen pendiente más viejo.
- Se puede cargar en cualquier corte guardado, incluso el primero de la cuenta, que no tiene período de compras.
- Validación al agregar: el monto es un número mayor que 0 con a lo sumo 2 decimales, leído con `parseAmount` como los demás montos de Presupuesto, y la descripción tiene un largo razonable. Los errores se muestran como en las otras tarjetas de Presupuesto.
- Borrar una línea no pide confirmación: se puede volver a cargar. *(Decisión del asistente.)*
- La tarjeta solo lee `config` (cortes, cuentas y `statementTaxes`), no documentos de mes.

### Aviso en Inicio

Inicio suma una alerta, en la misma lista que "falta categorizar" y "faltan gastos fijos" (`HomeScreen`), de nivel `medium` (naranja, como la de categorizar):

```
⚠ Faltan cargar los impuestos de 3 resúmenes: BBVA Facu (octubre y noviembre), BBVA Mai (noviembre).   [Cargar impuestos]
```

- **Un resumen está pendiente** si su corte existe, está cerrado (`isClosed`), no tiene líneas y no tiene `none`.
- **Revisa todo el histórico**, todos los cortes de todas las cuentas, a pedido del usuario.
- **No agrega lecturas a la base.** Los cortes (`config/cards`) y los impuestos (`config/statementTaxes`) llegan con la configuración que la app ya lee una vez al abrir. El chequeo es un recorrido en memoria sobre esos datos. El único costo nuevo es leer un documento más de config al abrir la app, en paralelo con los que ya se leen.
- La lógica va en una función pura (`pendingStatementTaxes(cycles, accounts, statementTaxes, today)`), que devuelve los resúmenes pendientes ordenados del más viejo al más nuevo. Con muchos pendientes, el texto se acorta (por ejemplo, "Faltan cargar los impuestos de 14 resúmenes"); el formato exacto queda para el builder.
- El botón abre Presupuesto con la tarjeta de impuestos desplegada (`initialOpen: 'taxes'`) en el mes del **resumen pendiente más viejo**. Hace falta que `BudgetTab` reciba también el mes inicial de esa tarjeta.
- **Al desplegar**, todos los resúmenes cerrados del histórico van a figurar como pendientes. El usuario los resuelve cargando sus impuestos o marcándolos "Sin impuestos". Es lo esperado: pidió revisar el histórico entero.

### Borrar un corte

Las líneas **no se borran** con el corte. Si se vuelve a cargar un corte con la misma fecha de cierre (el flujo para corregir su mes), las líneas reaparecen. Si el corte que se borra tiene líneas, el diálogo de confirmación lo avisa, por ejemplo: "El corte 29/10/2026 tiene impuestos cargados: dejan de contar en Balance hasta que lo vuelvas a cargar". Un resumen cuyo corte no existe no cuenta en ningún lado.

### Balance

`buildBalance` (`web/src/balance/balance.ts`) recibe las líneas (`statementTaxes`) y:

- Toma los **cortes** (no los períodos con compras) cuyo mes de vencimiento (`dueMonthOf(closingDate, dueDate)`) es el mes del balance y que tienen líneas. Así cuenta también un corte sin período, como el primero de una cuenta.
- Para cada cuenta, suma el neto de esos resúmenes, que normalmente es uno solo.
- Agrega a `Balance` una lista `taxes: { account, amount }[]` con las cuentas que tienen al menos una línea en esos resúmenes, aunque el neto dé 0, y un total `taxesTotal`.
- `cardsTotal` pasa a ser: lo de antes + `taxesTotal`. No entra en `cardsShared` ni depende del tipo de cambio.

`BalanceScreen`, bloque `Cards`, muestra debajo de la fila de cada cuenta la fila "Impuestos {cuenta}" con el neto (con "−" si es negativo). Si la cuenta tiene impuestos pero no tiene fila de compras ese mes, la fila de impuestos aparece igual, en el orden de las cuentas. `HistoryScreen` usa `cardsTotal`, así que lo incluye. Hoy solo lista los meses que tienen ingresos, ahorros, fijos o un período de tarjeta: hay que sumar también los meses en que vence un corte con líneas, para que un mes con solo impuestos tenga su fila. *(Decisión del asistente.)* Si una columna o un desglose del historial muestra el detalle de tarjetas, queda a criterio del builder sumar los impuestos ahí también.

### Lo que no se toca

`statements.ts` (`buildAccountViews`, `computeTotalToPay`), `homePeriods`, `monthsFor`, `CategoryCharts` y `sharedTotals` no cambian.

## Decisiones (del asistente, para revisar)

- **Solo pesos.** Los impuestos del resumen vienen en ARS. Si aparece uno en USD, se agrega después con `currency`.
- **Documento propio en vez de campos en el corte.** Así no se mezcla con `config/cards`, y borrar y volver a cargar un corte conserva las líneas.
- **Sin edición de líneas.** Se borra y se carga de nuevo.
- **Fila por cuenta, no por resumen.** Si una cuenta tuviera dos resúmenes que vencen en el mismo mes, sus netos se suman en una sola fila, como pidió el usuario ("Impuestos BBVA …" por cuenta).
- **La fila aparece si hay líneas**, aunque el neto dé 0. Una cuenta sin líneas no tiene fila.
- **Marca "Sin impuestos"** para que un resumen sin impuestos no quede pendiente para siempre.
- **Cerrado = el día siguiente al cierre**, porque el día de cierre todavía pertenece al período.
- **Alerta naranja y única**, que nombra todos los resúmenes pendientes y lleva al más viejo.

## Pruebas esperadas

- `buildBalance`: impuesto solo, devolución sola (neto negativo resta), varias líneas, corte sin período (el primero de la cuenta) que igual cuenta, resumen que vence en otro mes que no cuenta, cuenta sin líneas sin fila, impuestos que no entran en lo compartido.
- `toAppConfig`: lee `config/statementTaxes` y tolera el documento ausente, mapas vacíos y la nota faltante.
- Backend (`fakeBackend`, `dataStore` y, contra el emulador, `firestoreBackend`): agregar y borrar líneas.
- Reglas: escritura permitida para el hogar, denegada sin claim y con claves fuera de `items`.
- Presupuesto: el mes inicial, cambiar de mes, una cuenta sin corte en el mes, agregar una línea de cada tipo, validación del monto, borrar, el neto mostrado y el mes de Balance indicado.
- `isClosed` y `pendingStatementTaxes`: corte abierto (no pendiente), el día de cierre (todavía abierto), el día siguiente (pendiente), con líneas (no pendiente), con `none` (no pendiente), `none` más líneas, varias cuentas, orden del más viejo al más nuevo.
- Presupuesto: un corte abierto no deja cargar; marcar y desmarcar "Sin impuestos".
- Inicio: la alerta aparece con pendientes, no aparece sin ellos, y su botón abre la tarjeta en el mes del más viejo.
- Tarjetas: el aviso al borrar un corte con líneas.
- Que Inicio y Gastos no cambien: algún test de `computeTotalToPay` o de `PeriodCard` con líneas cargadas da el mismo total.

## Queda para el builder

- Cómo se ve la tarjeta de Presupuesto en el teléfono (filas apiladas o tabla), siguiendo el estilo de `FixedScreen` y `CapsScreen`.
- Los textos nuevos en `strings.ts`.
- Si `scripts/dump-prod.js` y `scripts/seed-emulator.js` listan los documentos de config uno por uno, hay que sumar `config/statementTaxes`. También se puede sumar una línea de ejemplo al `--demo` si es fácil.
- Actualizar el README: modelo de datos, la lista de lo que escribe el navegador y la descripción de Presupuesto y Balance.

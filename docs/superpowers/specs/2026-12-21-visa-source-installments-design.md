# Gastos desde los avisos de Visa (Payway), con cuotas

Fecha: 2026-12-21

Reemplaza a `2026-11-04-installments-design.md` (convertir a mano una compra en cuotas), que nunca se implementó.

## Intención

Hoy los gastos entran desde los mails de BBVA ("Compra aprobada", de `avisos-bbva-ar@bbva.com`), que no dicen si una compra es en cuotas. Una compra de $315.500 en 12 cuotas se carga como un gasto de $315.500 en un solo mes, y los meses siguientes no reflejan lo que de verdad hay que pagar.

Los avisos de Visa que manda Payway (`alertas@infomistarjetas.com`, asunto "Novedades de tus transacciones") sí lo dicen: "autorización de consumo de $ 315.500,00 en 12 cuotas". El usuario quiere:

1. Que los gastos entren desde esos avisos, **en lugar** de los de BBVA.
2. Que una compra en N cuotas se convierta en N gastos de `total / N`, uno por mes, empezando el mes de la compra. Cada cuota cuenta exactamente igual que un gasto común: en el total del período, el tope de gasto, las categorías, lo compartido y el balance.
3. Ver lo que ya está comprometido en los meses que vienen: una proyección mes a mes y, para un mes futuro (por ejemplo marzo de 2027), la lista de cuotas de ese mes, como la lista de compras que ya existe.

El por qué: previsibilidad. Saber qué parte de los meses siguientes ya está gastada.

## Objetivos

- Ingesta desde los avisos de Payway; la de BBVA deja de usarse.
- Las compras que llegan dos veces (los avisos de la tarjeta titular llegan a los dos titulares, al mismo buzón) se guardan una sola vez.
- Los avisos de reverso anulan la compra que revierten.
- Las compras en cuotas generan sus cuotas, una por mes, como gastos comunes.
- Una vista de proyección de los meses futuros y una lista de las cuotas de un mes futuro.
- Categorizar o marcar como compartida una cuota aplica a todas las cuotas de esa compra, las ya creadas y las futuras.

## No objetivos

- No se detectan solos los planes viejos sin aviso de Payway: se cargan a mano con el script de conversión.
- No se proyectan gastos que no sean cuotas (fijos, suscripciones, promedios).
- No se editan ni se borran planes de cuotas a mano (cantidad de cuotas, montos).
- No cambia cómo se arman los períodos ni el balance: una cuota es una compra más.

## Anti-objetivos (sería un fracaso aunque "funcione")

- Que una misma compra quede guardada dos veces, sea por los dos avisos de Payway o por el cruce BBVA → Payway.
- Que aparezcan meses futuros en Gastos, Balance o Historial, o que se congele el tope o el tipo de cambio de un mes que todavía no empezó.
- Que una cuota futura (de un mes que no llegó) sume en el total, el tope o el balance de hoy.
- Que haya que categorizar 12 veces la misma compra.
- Que un mail que no se puede leer se pierda en silencio.

## Formato de los avisos de Payway (datos reales, noviembre–diciembre 2026)

339 mails en 43 días, unos 8 por día. Todos con el mismo asunto. El HTML trae el texto así (los nombres son ejemplos):

```
Hola
<NOMBRE DESTINATARIO>
Aviso de <tipo>
Queremos informarte que registramos una autorización de consumo de $ 315.500,00 en 12 cuotas en el establecimiento DECATHLON                , el día 08/12/2026 a las 16:22hs con la tarjeta de <NOMBRE TITULAR> finalizada en 0879
```

Tipos vistos:

| Tipo ("Aviso de …") | Cantidad | Qué es | Cómo se guarda |
|---|---|---|---|
| consumo autorizado | 321 | compra (con o sin "en N cuotas") | compra aprobada |
| débito automático autorizado | 9 | débito automático en la tarjeta (Netflix, Spotify…) | compra aprobada |
| consumo denegado | 2 | compra rechazada | compra rechazada (como hoy) |
| Reverso | 7 | anula una autorización anterior | anula la compra (ver Reversos) |

Detalles:

- El reverso tiene otra redacción: "registramos un reverso por la autorización del consumo de $11.640,00 en el establecimiento …, el día  04/12/2026 a las 20:35hs, con la tarjeta de … finalizada en 0861." (sin espacio después de `$`, dos espacios antes de la fecha, coma antes de "con").
- La fecha y hora del reverso son las del reverso, **no** las de la compra original (el original fue a las 20:29).
- El monto con cuotas es el **total** de la compra (confirmado por el usuario).
- El comercio viene con espacios de relleno al final.
- No dice si la tarjeta es de crédito o débito. Todas las tarjetas vistas son de crédito.
- El cuerpo declara mal su codificación: los acentos llegan rotos si se decodifica con el charset declarado. El parser no debe depender de los acentos (usar `.` o clases como en `d.a`).
- Las compras en dólares vienen con `U$S` en lugar de `$` (5 en la muestra: Despegar, Google Cloud, una posada, una tienda online) y se guardan con `currency: 'USD'`, como ya hacía BBVA. Cualquier otro formato de moneda falla como `ParseError` (alerta) y no se pierde: el mail queda con la etiqueta y `scripts/reprocess.js` lo carga cuando se agregue ese formato.
- Tarjetas vistas: 0861 (titular Facundo, avisa a los dos), 0879 (Mailen), 9189 (Facundo), 8583 (Mailen).

Las fixtures de tests deben salir de mails reales con los datos personales reemplazados, como las de BBVA.

## Enfoques considerados

Para crear las cuotas:

- **A. Crear las N cuotas apenas llega el mail**, cada una en su documento de mes. Lo más simple en la ingesta y las cuotas futuras quedan guardadas, pero crea hoy documentos de meses futuros, que la app trata como meses reales: aparecen en Gastos y Balance, heredan y congelan el tope y el tipo de cambio de hoy, y pasan a ser "el mes más nuevo" que usa el tipo de cambio. Habría que enseñarle a varias pantallas a ignorarlos.
- **B. Guardar un plan y crear cada cuota cuando llega su mes** (elegido por el usuario). La cuota 1 se crea con el mail; las demás las crea la tarea diaria al empezar su mes. Las vistas futuras se calculan a partir de los planes, con una sola lectura. No crea meses futuros y las pantallas actuales casi no cambian.
- **C. Guardar una sola compra y que la web calcule las cuotas al mostrar.** Descartado: para mostrar un período habría que leer los 11 meses anteriores y cambiar todos los cálculos (total, tope, categorías, balance, historial).

El usuario eligió A primero porque quería ver los meses futuros; al ver que B también lo permite (con una lectura y sin meses falsos), eligió **B**.

Para la ingesta de Payway hay un solo camino razonable: parser nuevo, ID armado a partir del contenido, reversos y una fecha de corte para el cambio de fuente.

## Diseño

### 1. Ingesta desde Payway

**Filtro.** Un filtro de Gmail pone la etiqueta `Gastos Visa` a `from:alertas@infomistarjetas.com subject:"Novedades de tus transacciones"` (la etiqueta ya existe en el buzón). El servicio pasa a vigilar esa etiqueta (`GMAIL_LABEL_ID` / `GMAIL_LABEL_NAME`) y `sync.js` acepta ese remitente y asunto en lugar de los de BBVA. El código de BBVA (parser, fixtures, constantes) se quita.

**Parser** (`src/parser.js`, nueva función para Payway). Devuelve:

| Campo | Valor |
|---|---|
| `kind` | `purchase` \| `reversal` |
| `purchaseDate` | `YYYY-MM-DD` |
| `purchaseTime` | `HH:MM` |
| `merchant` | sin los espacios de relleno |
| `amount`, `currency` | total de la compra; `ARS` para `$`, `USD` para `U$S` |
| `installments` | N si dice "en N cuotas", si no 1 |
| `cardLast4` | |
| `cardType` | siempre `credit` |
| `cardHolder` | primer nombre del titular de la tarjeta ("con la tarjeta de JUAN P PEREZ" → `JUAN`), no del destinatario |
| `status` | `approved` (consumo / débito automático) \| `rejected` (consumo denegado) |

Cualquier otro "Aviso de …" o un texto que no coincide es `ParseError` (alerta), como hoy.

**ID por contenido.** El ID de la compra deja de ser el ID del mail. Se arma con un hash de: tipo de aviso, tarjeta, monto, moneda, comercio, fecha, hora y estado (un intento rechazado y su reintento aprobado en el mismo minuto son movimientos distintos). Los dos avisos de una misma compra dan el mismo ID y `savePurchase` ya ignora un ID que existe en el documento del mes: no hace falta ninguna lectura extra. Riesgo aceptado: dos compras idénticas (misma tarjeta, comercio, monto y estado) en el mismo minuto se guardarían como una.

**Fecha de corte.** Una variable de configuración (`INGEST_FROM`, `YYYY-MM-DD`): los avisos de Payway con fecha de compra anterior se ignoran (INFO). Evita volver a cargar las compras que ya entraron por BBVA, por ejemplo si se corre `reprocess.js` con una ventana grande. El RUNBOOK describe el cambio: el día del corte, dejar de vigilar `Gastos BBVA`, vigilar `Gastos Visa` con `INGEST_FROM` = ese día, y revisar a mano las compras de ese día.

### 2. Reversos

Un reverso busca la compra aprobada de la misma tarjeta, mismo comercio y mismo monto, con fecha y hora anteriores al reverso y dentro de los 30 días, que no esté ya revertida; si hay varias, la más reciente. La marca con `status: 'reversed'`.

- La web trata `reversed` como hoy trata `rejected`: se lista, no suma en nada (total, tope, categorías, compartidos, sin categoría). Hoy esos chequeos están en `statements.ts`, `categoryBreakdown.ts`, `sharedTotals.ts`, `PurchasesTable.tsx`, `dataStore.ts` y `lib/expense.ts`.
- Si la compra revertida es la cuota 1 de un plan (el monto del reverso es el total del plan), el plan se cancela: las cuotas ya creadas pasan a `reversed` y no se crean más.
- Un reverso que no encuentra su compra se registra con `severity: 'WARNING'` y no se guarda nada.
- Los dos avisos de un mismo reverso dan el mismo ID; el segundo no hace nada. La compra revertida guarda ese ID (`reversedBy`), y un reverso cuyo ID ya figura en alguna compra no se vuelve a aplicar. Así el `reconcile` diario, que reprocesa los últimos 3 días, no revierte una segunda compra idéntica. *(Decisión mía.)*

### 3. Cuotas

**Plan.** Una compra con `installments > 1` crea un plan en el documento nuevo `config/installments`, siguiendo el patrón de `months` (datos del banco que solo escribe la ingesta, y ediciones de la web aparte):

```
config/installments
  plans: { <planId>: { merchant, total, currency, count, cardLast4, cardType, cardHolder,
                       firstDate: 'YYYY-MM-DD', created: <cuántas cuotas ya se crearon>,
                       status: 'active' | 'cancelled' } }      // solo la ingesta
  edits: { <planId>: { category?, share? } }                    // la web
```

`planId` es el ID por contenido de la compra.

**Cuotas como compras.** La cuota k (1…N) es una compra común en el documento del mes de su fecha, con:

- ID `<planId>_<k>`.
- Fecha: el mismo día de la compra, k−1 meses después; si ese mes no tiene ese día, el último día del mes (31/01 → 28/02).
- Monto: `total / N` redondeado hacia abajo a centavos; la última cuota lleva la diferencia para que la suma dé el total exacto.
- Comercio, moneda, tarjeta, titular y estado de la compra original.
- Campo nuevo `installment: { plan: <planId>, number: k, of: N }`, que la lista muestra como "cuota 3/12".
- Categoría y compartido: los de `edits[planId]` si existen; si no, la categoría del diccionario de comercios, como cualquier compra.

**Cuándo se crean.**

- La cuota 1, al procesar el mail, en la misma transacción que crea el plan.
- Las siguientes, en `renewWatch` (la tarea diaria): para cada plan activo, crea las cuotas cuya **fecha ya llegó** (`fecha ≤ hoy en Buenos Aires`) y actualiza `created`. Si la tarea falla unos días, al volver crea todas las que falten. Es idempotente: una cuota que ya existe no se vuelve a crear.

Así una cuota aparece el día que le toca, como si fuera una compra hecha ese día: ninguna compra tiene fecha futura, no se crean documentos de meses futuros y una cuota nunca cae en un período que todavía no empezó. *(Decisión mía: crearlas el primer día del mes haría que una cuota del 28/01 cuente desde el 01/01, y si el corte de enero es antes del 28 caería en un período que no empezó.)*

**Categoría y compartido.** Cuando en la web se categoriza o se marca como compartida una compra que tiene `installment`, el cambio se escribe en `edits[planId]` de `config/installments` y en las ediciones de todas las cuotas del plan ya creadas (en sus documentos de mes). La lista de "sin categoría" no debe mostrar 12 veces el mismo plan: al categorizar una cuota se sacan todas las del plan.

### 4. Vistas de meses futuros

Leen `config/installments` (una lectura) y calculan, para cada plan activo, las cuotas que todavía no se crearon y su mes de calendario. Las cuotas futuras se agrupan por **mes del calendario** (los meses futuros no tienen cortes cargados). Cuando llega el mes, la cuota se vuelve una compra y cae en su período real.

- **Proyección:** los próximos meses (hasta el último con cuotas), con el total comprometido de cada uno.
- **Lista de un mes futuro:** las cuotas de ese mes con la misma tabla de compras (fecha, comercio, "cuota k/N", monto, categoría, tarjeta), y el total. Desde ahí se puede cambiar la categoría o marcar como compartida, con el mismo efecto que arriba.

Ubicación (decisión mía, a validar): una tarjeta "Próximos meses" en la pestaña Gastos, debajo del historial, con la proyección; al tocar un mes se abre su lista.

### Reglas de Firestore

`config/installments`: lectura para el hogar; la web puede escribir solo `edits` (nunca `plans`), igual que `purchases` en `months`. La ingesta escribe con el Admin SDK.

### 5. Convertir las compras en cuotas que ya cargó BBVA

Decisión del usuario: las compras en cuotas que BBVA cargó por el total se convierten a planes. Hoy, en los avisos de Payway, son dos: DECATHLON del 08/12/2026 (tarjeta 0879, $315.500 en 12) y MERPAGO*VEMAYME del 17/12/2026 (0861, $73.610,92 en 3).

Un script de una vez (`scripts/convert-installments.js`, con Admin SDK):

1. Lee los avisos de Payway de la etiqueta con fecha anterior a `INGEST_FROM` y se queda con los que dicen "en N cuotas" (los de los dos destinatarios se unen por el ID de contenido).
2. Para cada uno busca la compra de BBVA de la misma tarjeta, la misma fecha y el mismo monto total. El comercio no se compara: BBVA y Payway lo escriben distinto.
3. Si hay exactamente una, la convierte: crea el plan con el ID de Payway, borra la compra de BBVA de su documento de mes, crea las cuotas cuya fecha ya llegó (la 1 en el lugar de la compra borrada) y pasa la categoría y lo compartido de la compra borrada a `edits[planId]` y a esas cuotas. La saca de `meta/uncategorized` si estaba.
4. Si no hay ninguna o hay más de una, no toca nada y la lista para revisarla a mano.

Corre primero en modo prueba (muestra qué haría) y solo con `--apply` escribe. Es idempotente: un plan que ya existe no se vuelve a convertir.

Para planes viejos que siguen corriendo pero no tienen aviso de Payway (compras anteriores a noviembre), el mismo script acepta a mano el ID de la compra de BBVA y la cantidad de cuotas, y la convierte igual. Las cuotas de meses ya pasados de esos planes se crean con su fecha. *(Decisión mía.)*

Las tarjetas de los avisos de Payway son las mismas que ya están cargadas en Tarjetas (confirmado por el usuario). No se esperan avisos de tarjetas de débito: se desarrolla asumiendo que todas son de crédito.

## Decisiones tomadas por mí (a validar)

- `cardType` siempre `credit`. Las compras con tarjeta de débito dejan de registrarse (hoy ya no suman en ningún total).
- El ID por contenido (con el riesgo de las dos compras idénticas en el mismo minuto).
- La ventana de 30 días y la regla de la más reciente para los reversos.
- `reversed` como estado nuevo, en lugar de reutilizar `rejected`.
- El redondeo de las cuotas.
- La ubicación de las vistas futuras.

## Lo que queda a criterio de quien construya

- Nombres exactos de funciones, del hash y de las claves.
- Cómo se ve la insignia "cuota k/N" y la tarjeta "Próximos meses", siguiendo los componentes existentes.
- Textos, en `web/src/strings.ts`.
- Cambios en `fakeBackend`, `seed-emulator.js`, `dump-prod.js` y la paridad de tests para los campos nuevos.
- Estrategia de tests: parser con fixtures reales anonimizadas, deduplicación, reversos, creación diaria de cuotas, reglas de Firestore y vistas.
- Pasos del RUNBOOK para el cambio de etiqueta, `INGEST_FROM` y Terraform.

# Compras compartidas — diseño

## Para qué

A veces se paga con nuestra tarjeta algo que en parte es de otra persona (las empanadas de una cena con la cuñada y el novio). El resumen de la tarjeta viene completo, pero una parte no es gasto nuestro. Queremos marcar esa parte, ver cuánto nos debe cada persona en cada período, y que el balance refleje lo que gastamos de verdad.

## Objetivos

- Marcar una compra como compartida: **una persona** y **qué porcentaje no es nuestro**.
- Elegir a la persona de las que ya usamos antes o agregar una nueva desde el mismo lugar.
- En la tarjeta del período (Inicio y Gastos), una línea "Incluye $X de gastos compartidos" que se expande al detalle por persona.
- En Balance, dentro de Tarjetas, una línea verde "Compras compartidas" que resta del total de tarjetas.

## No-objetivos

- Llevar la cuenta de lo que nos devuelven (pagos, deudas que se arrastran de un mes a otro, saldar). Es solo informativo, por período.
- Repartir una compra entre varias personas.
- Una pantalla para renombrar o archivar personas (se puede sumar después).
- Cambiar el total a pagar, la barra del tope o "Más datos" por categoría: siguen mostrando el monto completo, porque el resumen de la tarjeta viene completo.

## Anti-objetivos

- Que la tabla de compras se vuelva más pesada o lenta: compartir es raro, así que no puede ocupar lugar ni costar render en cada fila.
- Tocar los datos que llegan del banco (`purchases`): lo compartido es un ajuste nuestro, como la categoría.

## Enfoques

- **Ícono en la fila que abre un diálogo (elegido).** Cada fila tiene un ícono chico; tocarlo abre un diálogo con persona, porcentaje y monto resultante. Las compras compartidas muestran el ícono resaltado y "50% · Cuñada" en chico. No ocupa lugar en las filas que no se comparten y el porcentaje se escribe cómodo.
- Segunda etiqueta en la fila al lado de la categoría: descartado; suma una etiqueta a cada una de ~80 filas cuando casi ninguna es compartida, y el porcentaje no entra bien en un desplegable.

## Datos

- **Personas:** un documento nuevo de config, `config/people`, con `items: { [id]: { name } }`, igual que las categorías (sin color ni archivado por ahora). Se crea desde el diálogo. Se carga con el resto de la config en `AppConfig.people`, ordenado por nombre.
- **Compra compartida:** en el documento del mes, al lado de la categoría: `edits.{purchaseId}.share = { personId, percent }`. `percent` es un entero de 1 a 100. Quitar el compartido borra el campo. `toMonthData` lo expone en `Expense.share?: { personId: string; percent: number } | null`.
- Las reglas de Firestore permiten escribir `config/people` como `categories`, `fixedTypes` y `merchants`. `edits` ya es escribible.

## Cómo se ve

### Fila de compra

En `PurchasesTable`, cuando se le pasan personas y un `onShareChange` (las mismas pantallas que permiten cambiar la categoría):

```
Empanadas Don Juan  [Comida ▾]  50% · Cuñada        $ 30.000  [👥]
```

- El ícono es gris si la compra no es compartida y resaltado si lo es. "50% · Cuñada" aparece solo en las compartidas, en texto chico junto a las etiquetas.
- El diálogo se monta solo al tocar el ícono (mismo criterio de rendimiento que el `CategoryPicker`), y las filas siguen memoizadas.

### Diálogo

```
┌──────────────────────────────┐
│ Compra compartida            │
│ Empanadas Don Juan · $30.000 │
│ Persona: [Cuñada        ▾]   │
│          + Agregar persona   │
│ No es mío: [ 50 ] %          │
│ = $ 15.000                   │
│ [Quitar]          [Guardar]  │
└──────────────────────────────┘
```

- El porcentaje arranca en 50 para una compra nueva y en el valor guardado si ya era compartida.
- "Agregar persona" abre un campo de texto; al confirmar crea la persona y la deja elegida.
- "Guardar" pide persona y porcentaje válido (1 a 100). "Quitar" aparece solo si ya era compartida.
- El monto muestra la moneda de la compra.

### Tarjeta del período (`PeriodCard`)

Debajo de "Incluye US$ …" (o en su lugar si no hay dólares):

```
Incluye $ 15.000,00 de gastos compartidos  ˅
   Cuñada                          $ 15.000,00
   Juan                             $ 4.200,00
```

- Sale solo si el período tiene compras compartidas. Al tocarla se expande el detalle por persona, de mayor a menor monto, como la lista por categoría de "Más datos".
- Monto compartido de una compra = `amount × percent / 100`. Las compras en dólares se pasan a pesos con el mismo tipo de cambio que usa el total del período; sin tipo de cambio quedan afuera, igual que en el total. Las rechazadas no cuentan.

### Balance

**Primer paso: los dólares de las tarjetas.** Hoy Balance suma solo los pesos de cada resumen (`tab.totals.ARS`) y avisa "No incluye los gastos en dólares". Los dólares de la tarjeta se pagan con dólares, pero se quieren restar contra los ingresos convertidos a pesos. Así que el bloque Tarjetas los muestra en dólares y los convierte como hace hoy el bloque de ingresos:

```
Tarjetas · consumos de Noviembre 2026
BBVA Facu                          $ 23.374,70
BBVA Mai                        $ 1.841.130,82
BBVA Mai                              US$ 0,08
Equivalente ARS (US$ 0,08)              $ 132,80
Compras compartidas              − $ 15.000,00   (verde)
TOTAL TARJETAS (ARS)            $ 1.849.638,32
```

- Cada cuenta con gastos en dólares en un resumen que vence en el mes suma una fila en US$.
- "Equivalente ARS" convierte el total en dólares de las tarjetas con el **TC del mes de Balance** (el mismo que usan los ingresos en dólares).
- Sin TC cargado, los dólares quedan fuera del total y se muestra un aviso como el de ingresos ("Cargá el TC de este mes…"), en lugar de la nota "No incluye los gastos en dólares". Otras monedas siguen fuera, con su nota.
- Cambia el balance de los meses con gastos en dólares, también en el Histórico de balance. Es buscado.

**Segundo paso: compras compartidas.** En el bloque Tarjetas, antes del total, la línea verde "Compras compartidas":

- Suma lo compartido de las compras de los resúmenes que vencen en ese mes (los mismos que forman las filas de cada cuenta).
- La parte en dólares se convierte con el mismo TC del mes de Balance; sin TC queda afuera, igual que los dólares del resumen. Es un único monto en pesos.
- El total de tarjetas, los gastos y el balance del mes usan el total ya restado.
- La línea aparece solo cuando hay algo compartido.

## Decisiones del constructor

- Nombre de la persona: se recorta y no puede quedar vacío. Si ya existe una con el mismo nombre (ignorando mayúsculas), se usa esa en vez de crear otra.
- Si una compra apunta a una persona que no está en la config, se muestra como "Persona desconocida" y su monto se agrupa bajo ese nombre.
- El ícono va en las tablas de Inicio y Gastos (`CardsAccordion`) y en el Histórico de compras (`PurchaseHistory`). **No** va en "Por categorizar" (`ToCategorize`): esas filas salen de `meta/uncategorized`, que no lleva los ajustes del mes, y esa pantalla es para categorizar.
- Las compras rechazadas no tienen ícono para compartir.
- Devoluciones (montos negativos): se pueden compartir y restan de lo que debe esa persona, así lo que debe queda neto. Una persona con total neto de cero o menos no aparece en el detalle, y las líneas "Incluye $X de gastos compartidos" y "Compras compartidas" se muestran solo si el total neto es mayor que cero.
- Cada monto compartido se redondea con `r2` antes de sumarlo.
- Si todavía no hay personas cargadas, el selector del diálogo queda vacío y se ofrece directo "Agregar persona".
- Textos nuevos en `strings.ts`.
- El backend de prueba (`fakeBackend`) y el emulador soportan personas y compartidos igual que categorías.

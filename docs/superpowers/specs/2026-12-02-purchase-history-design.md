# Histórico de compras — diseño corto

## Para qué

Repasar en qué se fue la plata: una lista única de todas las compras, sin agrupar por cuenta ni por período, de la más nueva a la más vieja.

## Qué se construye

- Una tarjeta colapsable "Histórico de compras" en la pestaña Gastos, debajo de la vista del mes. Cerrada por defecto.
- Cerrada no lee nada. Al abrirla lee el documento del mes actual (mes de Buenos Aires).
- Al final de la lista, "Cargar movimientos del mes anterior" lee el mes anterior **que tenga compras**: los meses vacíos se saltean leyéndolos (la lista de meses de la config no dice cuáles tienen compras). Cuando no quedan meses en `config.months` anteriores a los cargados, el botón se reemplaza por "No hay compras anteriores".
- Lecturas a través de `useMonths`, así la caché compartida evita releer meses ya cargados.
- Columnas: Fecha · Tarjeta (`····1234` y el nombre de la cuenta si la tarjeta tiene una) · Comercio con su etiqueta de categoría (editable con el `CategoryPicker`) · Monto en su moneda. Rechazadas en gris con su badge.
- Orden: `newestFirst` sobre todas las compras cargadas.

## Enfoques

- **Paginar por mes (elegido):** cada mes es un documento, así que cada "cargar más" es una lectura y el fin del historial sale de `config.months`.
- Paginar por N compras: descartado, igual hay que leer el documento entero del mes; no ahorra lecturas y suma lógica.

## No-objetivos

Búsqueda, filtros, totales, compras compartidas (proyecto aparte).

## Decisiones del constructor

- El mes actual se lee siempre aunque no esté en `config.months` (puede no existir todavía).
- Cuando un mes cargado resulta vacío, se encadena automáticamente la lectura del siguiente anterior hasta encontrar compras o agotar la lista.

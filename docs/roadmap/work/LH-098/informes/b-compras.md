# b-compras · compras, pagos y GST (25-12-2026)

Copia `/root/LedgerHarbour-ronda-b/compras`, rama `b-compras`, punta `66ab60e8`, sin subir. Código de la app sin cambios desde `8355798`: en esta sesión solo se añadieron dos commits de pruebas. Datos inventados.

**[demostrado]** = ejecutado por las rutas reales de la app. **[leído]** = solo del código.

## Veredicto

**Lista para unirse a la ronda.** Pasa todo lo que el relevo daba por sin terminar o sin lanzar, sin ningún fallo.

Los seis primeros arreglos (1, 3, 2, 9, 8 y 10) son los de `urgente-cuentas`, con su propio informe: `informes/urgente-cuentas.md`. Aquí van los otros seis.

## Lo que añade la rama a los seis urgentes

| Fallo | Antes | Ahora |
|---|---|---|
| Extra, listas del cierre (`ab5c831`) | Una factura de diciembre pagada en enero desaparecía de lo que se debía el 31 | Sigue en la lista por lo que se debía ese día, en el cierre y en las notas del contable. Una de £90 con £40 pagadas en diciembre sale por £50 |
| 5 (`fefc51e`) | Se aprobaba una factura con fecha de un mes cerrado y no entraba en los libros | Se rechaza y dice que hay que reabrir el periodo. La que ya estaba en los libros sí se puede pagar en un mes abierto |
| 7 (`c84d78f`) | Un corte entre guardar y anotar perdía el apunte | Entra solo al abrir Inicio o la revisión mensual, una sola vez, y nunca en un periodo cerrado |
| 16 (`364ec5c`) | Dos personas a la vez casaban dos pagos de £100 con la misma factura de £100 | Entra uno y el otro se rechaza. Igual con dos notas de crédito |
| 15 (`5c63eed`), solo criterio de caja | Venta de £1.050 con abono de £525 y £525 cobradas: GST £0. Compra pagada al aprobar: no se reclamaba nunca | GST £25. La compra se reclama en el trimestre en que se pagó |
| 20 (`8355798`) | Factura de €100 pagada con £86,50: gasto de £100 y £13,50 debidos para siempre | Gasto de £86,50 y nada debido |

Los ejemplos de «ahora» son los de `tests/acceptance/purchase-books.test.ts` [demostrado]; los de «antes», del informe de la crítica y de los commits.

## Qué cambia al publicar en un negocio con datos

Además de lo que dice el informe de `urgente-cuentas`:

- **7: pueden cambiar el banco y el beneficio que enseña Inicio**, en cualquier sentido, si había apuntes perdidos. Hasta 200 por apertura [leído].
- **15:** cambia el GST de quien use criterio de caja, también al mirar trimestres ya presentados. La hoja presentada no se toca.
- **Listas del cierre:** aparecen facturas que se pagaron después del último día. Una lista ya confirmada puede pedir que se confirme otra vez.
- **5, 16 y 20:** no cambian nada de lo ya anotado. Las facturas que quedaron fuera por el 5 entran solas, gracias al 7, cuando se reabre su periodo y se abre Inicio o la revisión mensual.
- **20, facturas ya anotadas:** se arreglan con «Cambiar el pago» y guardando lo mismo: de £100 y £13,50 debidos a £86,50 y nada debido [demostrado]. El relevo no lo decía.

## Pruebas pasadas en esta sesión, con la rama completa

| Qué | Resultado |
|---|---|
| Tipos y lint | código 0 los dos |
| Unidades (3 trozos) | 2.243 pasadas, 0 falladas |
| Integración (5 trozos) | 868 pasadas, 0 falladas, 8 omitidas (7 piden un servidor PostgreSQL real; 1, una imagen HEIC) |
| Aceptación, sin la de al azar | 172 pasadas (20 de `purchase-books`) |
| Seguridad | 249 pasadas |
| Rendimiento | 5 pasadas, 1 omitida (la medición larga, que solo se corre si se pide) |
| Al azar, en memoria | semillas 1-60 × 100 pasos y 100-220 × 150: 181 pasadas, 0 falladas |
| Al azar, en PostgreSQL de pruebas (PGlite) | semillas 1-8 × 80 pasos: 8 pasadas |
| `purchase-books` en PGlite, con los casos de 15 y 20 | 20 pasadas (las 20 del archivo) |
| Navegador: invoices y gst | 19 pasadas |
| Navegador: experience y capture | 51 pasadas |
| Navegador: money-in-out | 157 pasadas |
| Navegador: reader, sola | 15 pasadas |

Ninguna prueba falló. La de al azar corre ya sin ninguna excepción: en esta rama la lista `KNOWN` no existe.

## Lo que se hizo aquí

- **Botón «Quitar el pago del banco» en el navegador** (`d61b79c8`, y el mismo cambio en `urgente-cuentas` como `84f561c1`). Con el banco pagando una parte y pagándolo todo: no se ofrece ningún otro pago, no desborda a 390 ni a 1280 px, pide confirmación, la factura queda sin pagar y la línea vuelve a «Por revisar». Pasa. No se vio fallar antes porque el botón ya funcionaba: es una comprobación que faltaba, no un arreglo.
- **`home-functions.spec.ts:202`** (`66ab60e8`): el comentario decía que ninguna página ponía los libros al día. Ya no es verdad desde el fallo 7, así que se quitó la excepción entera y la prueba pasa sin ella.

## Al unir

Comprobado con una unión de prueba, sin tocar ninguna rama, contra las puntas de esta noche:

| Con | Choques |
|---|---|
| `urgente-cuentas` | ninguno |
| `b-deshacer` (`0bdc3c54`) | `ReviewClient.tsx`, `bank/allocations.ts`, `gst/return.ts`, `invoice-payment-service.ts` (5 trozos), `invoice-service.ts`, `random-year.ts` y `random-year.test.ts` |
| `b-libros` (`d575f077`) | `sales/takings.ts` |
| `b-pantallas` (`ecd5009b`) | `invoice-review-service.ts` |
| `b-lector` (`7cc8d73b`) | ninguno |

- El delicado es `b-deshacer`: allí, decir cómo se pagó puede casar la factura con un pago que ya estaba en los libros. Aquí, una factura casada rechaza cualquier otro pago (`PAID_BY_BANK_LINE`). Hay que quedarse con las dos cosas y conservar el turno `settling` alrededor de ambas.
- Orden de bloqueos: dinero, facturas y, dentro, `settling`.
- En `random-year.ts`, quedarse con la versión de aquí, sin `KNOWN`, salvo lo que otra rama deje a la espera de una decisión.

## Qué no se comprobó

- **El turno del 16 con dos conexiones reales.** PGlite solo tiene una, así que no se puede probar aquí. En memoria sí pasa.
- Los apuntes perdidos (7) con un corte de verdad: el corte es simulado.
- Con datos reales, cuántos apuntes y trimestres cambian. Las consultas de `relevo/b-compras-consultas.sql` no se ejecutaron.
- Las demás carpetas del navegador (movements, sales, year, yearend, etc.). Van con la unión. La rama toca ventas y cierres, así que ahí hacen falta.

## Decisiones del dueño

Ninguna nueva. Siguen abiertas las del relevo:

- Con qué fecha entra una factura de un periodo cerrado (B).
- Factura en otra moneda sin pagar, o casada con una línea del banco: hoy €100 cuentan como £100. Casada con £86,50, sigue debiendo £13,50 [demostrado].
- Factura en libras pagada por otro importe: el resto queda debido.
- En qué casilla va una compra inglesa.

Hallazgos sin tocar, del relevo: el proveedor aprendido sin GST, al que el lector no le reclama aunque el papel lo lleve; y el resto de una factura pagada en parte por el banco, que no se puede anotar en efectivo.

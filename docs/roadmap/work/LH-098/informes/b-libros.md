# Libros: arreglos de la crítica de las cuentas (rama `b-libros`)

Copia `D:\LedgerHarbour-trabajo\banco`, desde `faafe9c`. Un commit por fallo, sin migraciones, nada subido ni publicado.
**[demostrado]** = ejecutado; **[leído]** = solo visto en el código.

## Resumen

Hechos: 11, 12, 13, 4, 6, 17, 21, 22, 23, 19, 24, 26, 25 (solo anular) y los dos del 27. No tocados, como se pidió: 14 y 18.
Las decisiones A–G siguen siendo del dueño; ningún arreglo toma una.

Cada fallo tiene su prueba en `tests/acceptance/books-guards.test.ts`, que pasa por las rutas reales. Todas se vieron fallar sin el arreglo y pasar con él [demostrado], salvo la del activo con el año ya aprobado (25), que solo se vio pasar.

## Fallo por fallo

| Nº | Causa | Arreglo | Commit |
|---|---|---|---|
| 11 | La importación aplicaba la regla sin mirar lo pendiente. | Si la línea puede pagar algo abierto en su mismo sentido, la regla no la clasifica: espera en «Por revisar». | `43f9b5a` (el «mismo sentido» entró con `4e59000`) |
| 12 | Un movimiento ya anotado podía responder a cualquier línea igual de los 5 días. | Responde a una sola, y lo recuerda. La siguiente igual entra como nueva. | `fabce6d` |
| 13 | Las partidas se emparejaban por posición. | Primero por nombre y grupo. Si una con apuntes ya no aparece, se pregunta una vez, con la respuesta propuesta. | `d9dad23` |
| 4 | No había dónde poner el pago del GST ni el dinero de un préstamo. | «Pago o devolución de GST» (solo si está registrado, o lo estuvo hace menos de 6 meses) y «Préstamo recibido», solo dentro de la lista. Si el texto es claro, salen propuestos; el lector también puede proponerlos. No crean gasto ni ingreso. | `4e59000` |
| 6 | Nada comparaba lo presentado con los libros. | Aviso en «Por revisar» y en la página del GST, con la diferencia y un botón que la lleva a la declaración actual (o la deja por comunicar si pasa el límite). El trimestre no se cierra: decisión A. | `47155e4` |
| 17 | Repetir el envío devolvía la caja sin terminar de unirla a su movimiento. | Repetir la termina. | `3f0f1dd` |
| 21 | Lo anotado antes de decir «registrado desde…» se quedaba sin GST, en silencio. | Aviso con cuántas ventas y compras son, lista en su trimestre y nota al preparar la declaración. | `c127624` |
| 22 | Se podía anular una nómina o una caja ya pagada por el banco. | Se rechaza y dice qué deshacer antes. En la nómina cuentan también el impuesto y las cotizaciones del mes. | `4b4eab2` |
| 23 | El resumen corregido se sumaba al primero; un informe de cobros sin referencia se duplicaba. | Nómina: pregunta una vez si sustituye a la anterior; al sustituirla, conserva sus pagos casados. Cobros: se reconocen por día e importes, y una fila con cifras distintas se señala en vez de sumarse. | `c61fa1d` |
| 19 | Las devoluciones con tarjeta bajaban ventas, no GST. | Se separa el GST. | `d1504a5` |
| 24 | Corregir el cierre no rehacía la apertura siguiente. | La rehace. Si el año siguiente está aprobado, lo rechaza antes de escribir. | `720cc11` |
| 26 | Una línea casada en parte se daba por terminada. | Vuelve a «Por revisar» por lo que falta, con «falta este resto de £75.00». Solo admite una categoría u otra factura, y no guarda regla. | `2a03414` |
| 25 | Anular la factura no tocaba el registro de activos. | El activo sale del registro con su amortización y sin deducción. No se borra: hay que guardar los registros diez años. Si su año ya está aprobado, la deducción se devuelve en el año abierto. | `808afbd` |
| 27 | Movimiento, traspaso y ajuste no llevaban clave de envío. | La llevan: repetir no duplica, y si se cambió algo tras perder la respuesta, avisa de lo ya guardado. | `da38ba5` |
| 27 | El mismo extracto entraba en otra cuenta sin avisar. | Avisa, con el botón para cambiar a la cuenta correcta. Desde CSV se puede importar igualmente; desde PDF, no. | `cd45916` |

## Los apuntes que ya existen

Ninguno se corrige solo. Al publicar:

**Aparecerán cosas nuevas en «Por revisar»**
- **26:** las líneas casadas en parte y sin categoría, también las antiguas. Hasta resolverlas, la revisión del mes y el cierre del año las cuentan como pendientes.
- **6:** trimestres presentados con apuntes posteriores a preparar la declaración (se miran los 8 últimos). Si esa diferencia ya se comunicó fuera de la app, hay que anotarla como corrección para que el aviso se vaya.
- **21:** ventas y compras sin GST de quien contestó tarde.

**Cómo encontrar lo que ya esté mal**

| Nº | Dónde mirar |
|---|---|
| 11 | Facturas que siguen pendientes y tienen, por la misma fecha, una línea igual clasificada por una regla (lista «por regla» de «Por revisar»). «Deshacer» la línea y casarla. |
| 12 | Extractos que no cuadran por el importe exacto de un pago escrito a mano. Los pagos que ya respondieron a una línea antes de publicar no llevan marca: una línea igual que llegue en los 5 días siguientes aún puede quedar tapada una vez. |
| 13 | Si se subió un segundo libro con las partidas en otro orden, las categorías ya están cambiadas. Comparar el resumen de antes y de después de esa fecha. |
| 4 | Líneas con «GST», «Revenue Jersey» o «loan» que estén en gastos o ingresos. «Cambiar categoría» las devuelve a «Por revisar». Sus reglas antiguas dejan de aplicarse a los textos claros. |
| 17 | Saldo en «cobros con tarjeta por liquidar» igual a una caja en efectivo, y ventas repetidas ese día. |
| 19 | Abonos con devoluciones de un negocio registrado. Se puede anular el abono y anotarlo otra vez. Si su trimestre está presentado, saldrá el aviso del 6. |
| 22 | Nóminas o cajas anuladas que conservan un pago casado: saldo raro en sueldos por pagar o en cobros. |
| 23 | Meses con dos nóminas importadas; abonos iguales el mismo día sin referencia. |
| 24 | Guardar otra vez el recuento del año anterior rehace la apertura. |
| 25 | Activos cuya factura está anulada: siguen en el registro. |
| 27 | Movimientos a mano, traspasos y ajustes iguales el mismo día; dos cuentas con las mismas líneas. |

## Decisiones y avisos para el dueño

- **A–G:** sin tomar.
- **19, criterio mío:** el informe no dice qué se devolvió. Se reparte según lo cobrado con tarjeta en los tres meses anteriores: si todo lleva GST, todo lo devuelto lo lleva. Conviene que lo confirme el contable.
- **21:** la app señala lo que falta, pero no le pone GST sola. Hay que anular y volver a emitir, o anotar una corrección.
- **26:** el resto de lo que un cliente paga de más no tiene un sitio propio («anticipo de cliente»). Espera hasta casarlo con otra factura o darle categoría.
- **4:** si el banco ingresa el préstamo con la comisión ya descontada, no coincide con el préstamo anotado y se ofrece como uno nuevo. El nombre de quien presta no se puede cambiar después.

## Comprobado y sin comprobar

- **[demostrado]** Tipos y lint limpios. `tests/unit` entero: 2.243 en verde.
- **[demostrado]** E2E: movements y gst en verde; payroll, money-in-out, sales, filings, yearend y settings, 198 en verde.
- **[demostrado]** Durante el trabajo, por partes: integración de accounting, bank, ledger, sales, payroll, yearend y filings; año al azar.
- **Sin terminar:** la pasada final de `tests/acceptance`, `tests/security` y `tests/integration` se cortó al pedir parar.
- **Sin comprobar:** `books-guards` contra PostgreSQL (solo corrió en memoria); el aviso de extracto repetido por el camino del PDF; cuántos avisos nuevos saldrán con los datos reales.


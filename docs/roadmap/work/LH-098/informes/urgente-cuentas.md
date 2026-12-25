# urgente-cuentas · los seis arreglos que se publican solos (25-12-2026)

Copia `/root/LedgerHarbour-ronda-b/urgente`, rama `urgente-cuentas`. El código es exactamente `c05948c`; encima solo hay `84f561c1`, una prueba de navegador. Sin subir nada. Datos inventados.

**[demostrado]** = ejecutado por las rutas reales de la app. **[leído]** = solo del código.

## Veredicto

**Lista para publicarse.** Todas las pruebas pedidas pasan paradas en ese código, sin ningún fallo. Antes de publicar conviene avisar al dueño de las cifras que cambian (abajo).

- No hay migraciones, ni cambios de configuración, dependencias o variables: `git diff --stat fe93624..HEAD` solo toca `src/app`, `src/modules`, `src/i18n` y `tests` [demostrado].
- Al publicar no se reescribe ningún apunte. Lo que cambia es lo que la app calcula al mirar.

## Los seis arreglos, antes y después

La misma prueba, corrida contra `fe93624` y contra `c05948c` [demostrado]:

| Fallo | Ejemplo | Antes (`fe93624`) | Después |
|---|---|---|---|
| 1. Factura pagada en parte por el banco (`225c944`) | Factura de £1.000 con £600 pagadas | Dice que se deben **£1.600**; el cierre no cuadra; deja casarle £1.600 más | Se deben **£400**; cuadra; rechaza las £1.600 |
| 3. Se reclama solo el GST del papel (`19e14bd`) | £210 con GST £0,00 | Reclama **£10,00** | **£0** |
| | £210 y el papel no dice nada, entra sola | **£10,00** | **£0** |
| | £240 con £40 de VAT inglés | **£11,43** | **£0** |
| | £210 con GST £2,00 (parte sin GST) | **£10,00** | **£2,00** |
| | £210 con un impuesto de £20 que nada explica | Entra sola y reclama **£10,00** | Espera a una persona |
| | £210 con GST £10,00 (lo normal) | £10,00 | £10,00, igual |
| 2. GST devuelto a los seis meses (`3505d44`) | Dos compras de julio, £315, ya pagadas al aprobarlas; casilla 7 del primer trimestre de 2027 | **−£15,00** | **£0** |
| | Además, otra de £42 que sí sigue sin pagar | −£17,00 | −£2,00 (solo esa) |
| 9. Anular una factura que pagó el banco (`d7dbd80`) | £100 | Desaparece el gasto y el proveedor queda debiendo £100; nadie pregunta | La línea vuelve a «Por revisar» |
| 8. Decir otra vez cómo se pagó (`992da2c`) | £100 ya pagada por el banco, y se dice «desde el banco» | Banco **−£200** | Se rechaza; banco −£100 |
| | … «con mi dinero» | £100 de capital inventado | Se rechaza |
| | … «sin pagar» | Dice que se deben **£200** | Se deben £100 y la línea vuelve a «Por revisar» |
| 10. Pago con fecha anterior a la factura (`c05948c`) | Factura del 20 pagada el 10; luego «sin pagar» | El pago sigue en los libros: banco **−£100** | Banco £0; se deben £100 |

En pantalla hay algo nuevo por el 8: si el banco pagó la factura, en vez de «Cambiar el pago» sale **«Quitar el pago del banco»**. Probado en el navegador con el banco pagando una parte y pagándolo todo [demostrado].

## Qué cifras cambiarán a un negocio que ya tiene datos

**1. Lo que se debe a proveedores: baja, hasta lo real.**
- Solo cambia con facturas pagadas **en parte** con líneas del banco. En el ejemplo, de £1.600 a £400.
- Cambia en la lista de deudas del **cierre del año**, en `unpaid-suppliers.csv` del paquete para el contable y en lo que «Por revisar» deja casar con esa factura.
- **No** cambia en el balance ni en Informes, que salen de los libros y ya decían £400 [leído].
- Un cierre atascado en «las listas no cuadran» por esto se desatasca, y pedirá confirmar la lista [leído].
- El **anexo** del contable seguirá poniendo el total de la factura (£1.000), no lo que falta. Se arregla en `b-compras` (`ab5c831`).

**2. Casilla 7 del GST: sube, así que se paga menos (o se devuelve más).**
- Afecta al trimestre en que cae el día de los seis meses de cada compra con GST aprobada como «pagada desde una cuenta» o «con mi dinero». Sube el GST de esa compra: 5/105, unas £4,76 por cada £100.
- Si se pagó pasados los seis meses, se sigue quitando en un trimestre, pero ahora vuelve en el del pago.
- Vale para los criterios de factura y anual. **El de caja no cambia aquí**: su arreglo es el 15, en `b-compras`.
- **Trimestres ya presentados:** la hoja guardada con sus casillas no se toca [leído], pero la pantalla de GST y el paquete del contable recalculan y enseñarán la cifra nueva. Si uno se presentó con la cifra baja, se pagó de más y toca corregirlo con Revenue Jersey. La app no avisa de esa diferencia.

**Los otros cuatro no cambian ninguna cifra al publicar**; solo lo que se haga desde entonces.

**Papeles leídos antes y aún sin aprobar.** Si su GST calculado no cuadra con el impreso, la ficha completa puede responder al aprobar «El impuesto del papel no es el GST de Jersey…». Se arregla pulsando «Guardar» y aprobando otra vez: reclama lo del papel [demostrado]. La pantalla sencilla ya guarda antes de aprobar [leído].

## Apuntes ya hechos que NO se corrigen solos

| Fallo | Qué queda | ¿Se puede arreglar desde la app? |
|---|---|---|
| 1 | Una factura a la que se casó más dinero del que valía | No lo comprobé. Deja de salir como deuda, pero los libros siguen sin cuadrar |
| 3 | Compras aprobadas con GST de más: siguen reclamándolo, aunque se cambie su pago [demostrado] | Anularla y subirla otra vez, o una corrección de GST [leído] |
| 8 | Facturas pagadas dos veces | **Sí:** «Quitar el pago del banco» y casar la línea otra vez; los libros quedan bien [demostrado]. El relevo no lo decía |
| 9 | Facturas ya anuladas con su línea casada | **No** desde la pantalla: anular otra vez no hace nada [demostrado]. Soltar la línea funciona por la ruta del banco [demostrado], pero no encontré botón |
| 10 | Pagos quitados que siguen en los libros | **Sí** si la factura no está anulada: marcarla «sin pagar» otra vez [demostrado]. Si está anulada, no [leído] |

`relevo/b-compras-consultas.sql` encuentra esos casos (solo lectura). No la he ejecutado: ni aquí ni en producción.

## Pruebas pasadas

| Qué | Resultado |
|---|---|
| Tipos y lint | código 0 en `c05948c`; repetidos con la prueba nueva: código 0 los dos |
| Unidades (3 trozos) | 2.243 pasadas, 0 falladas |
| Integración (5 trozos) | 868 pasadas, 0 falladas, 8 omitidas (7 piden un servidor PostgreSQL real; 1, una imagen HEIC) |
| Aceptación, sin la de al azar | 161 pasadas |
| Seguridad | 249 pasadas |
| Rendimiento | 5 pasadas, 1 omitida (la medición larga, que solo se corre si se pide) |
| Al azar, en memoria | semillas 1-30 × 100 pasos, 100-140 × 150 y 200-300 × 150: 172 pasadas, 0 falladas |
| Al azar, en PostgreSQL de pruebas (PGlite) | semillas 1-12 × 60 pasos: 12 pasadas |
| `purchase-books` en PGlite | 9 pasadas (las 9 del archivo) |
| Navegador: invoices y gst | 18 pasadas |
| Navegador: money-in-out | 157 pasadas |
| Navegador: capture | 8 pasadas |
| Navegador: reader, sola | 15 pasadas |
| Navegador: prueba nueva del botón (con la de pagos) | 2 pasadas |

Ninguna falló, así que no hubo que separar fallos del cambio, de antes o de carga. En la prueba al azar queda un solo interruptor encendido, el del fallo 5 (factura con fecha de un mes cerrado), que se arregla en `b-compras`.

## Qué no se comprobó

- PostgreSQL de verdad. Las pruebas usan PGlite, que tiene una sola conexión; las que piden un servidor real se omiten.
- Dos personas a la vez sobre la misma factura: es el fallo 16, que va en `b-compras`.
- Con datos reales, cuántas facturas y trimestres cambian. Haría falta la consulta en producción, con permiso del dueño.
- La pantalla en español del botón nuevo: los textos están, pero la prueba lo pulsa en inglés.
- Las otras carpetas del navegador: el encargo pedía estas cinco.

## Efectos que conviene saber

- Al quitar un pago del banco o anular una factura pagada por él, ese dinero queda «sin categoría» hasta que se conteste en «Por revisar». Mientras, no deja aprobar ese trimestre de GST. Es lo que se busca: antes nadie avisaba.
- Si la línea del banco está en un mes cerrado, anular o quitar el pago se rechaza sin cambiar nada [demostrado en `purchase-books`].
- Un proveedor con GST cuyo tique no imprime el impuesto deja de reclamarse cuando entra solo. Quien lo quiera reclamar tiene que revisarlo a mano.

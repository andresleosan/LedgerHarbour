# LH-081 · Traspaso sobre una línea importada

Es la pieza que quedó fuera del primer lote de LH-081 ([plan.md](plan.md)). No lleva migración: puede publicarse sola.

## Qué ve el dueño

- En «Por revisar», una línea como «TRANSFER TO SAVINGS −500,00» se puede marcar como «Traspaso con otra cuenta mía»: elige la cuenta y confirma. La IA, si está encendida, puede proponerlo (una opción por cuenta).
- La línea queda colocada como un lado del traspaso. El otro lado es:
  - la línea del extracto de la otra cuenta, si ya está importada, espera y es del mismo día, con el importe contrario;
  - si no, un movimiento nuevo en la otra cuenta, con la misma fecha y el importe contrario. Solo si esa cuenta no tiene ningún movimiento de ese importe a menos de 5 días ni su extracto de ese día; si lo tiene, se rechaza y el dueño ordena las líneas a mano.
- En Movimientos, ese traspaso muestra «Deshacer el traspaso»: la línea del extracto vuelve a «Por revisar» y el movimiento nuevo, si lo hubo, se borra. Si el extracto de la otra cuenta ya cubre ese día, no se deshace: su importación tomó el movimiento nuevo por la línea del banco.

Ajustado tras la revisión independiente del 18-dic: el libro mayor asienta un traspaso en una sola fecha, por eso solo se emparejan líneas del mismo día; enlazar una línea es atómico en la base de datos (dos peticiones no pueden tomar la misma); un lado de traspaso no enseña categorías a las sugerencias.

## Por qué así (comprobado en el código)

- Un traspaso hoy son dos movimientos con el mismo `transfer_group_id`. El libro mayor lo asienta solo cuando sus dos lados están vivos en el mismo ejercicio (`reconcileTransfer`): el banco que recibe al debe y el que envía al haber, sin categoría de resultados. El IVA y los informes salen del libro mayor.
- Una línea importada que espera ya tiene su propio asiento: el banco contra la cuenta de lo no clasificado (`CONTROL.suspense`). Al enlazarla hay que anular ese asiento; si no, el banco contaría dos veces.
- Si la otra cuenta importa su extracto después, la importación ya reconoce el movimiento nuevo como «ya anotado» (mismo importe, 5 días) y no lo duplica.

## Piezas, en orden

1. **Libro mayor, con la prueba que falla primero** (memoria y PGlite).
   - Un movimiento que es lado de un traspaso no conserva asiento propio: `reconcileMovement` lo anula antes de asentar el traspaso.
   - Al deshacer, el asiento del traspaso se anula aunque ningún movimiento conserve ya su grupo (evento nuevo con el `transferGroupId`).
   - La prueba mira los saldos de los dos bancos y que no quede nada en la cuenta de lo no clasificado, antes y después de deshacer.
2. **Servicio** (`src/modules/bank/`): enlazar y deshacer.
   - Comprobaciones: la línea espera (`linesToCode`); la otra cuenta es del negocio, está activa y es distinta; ejercicio abierto y periodo sin bloquear en los dos lados.
   - Todo en una transacción, con la auditoría `transfer_created` y `transfer_deleted` de hoy.
3. **Guardas.** Un lado de traspaso que viene del extracto:
   - no se vuelve a ordenar, ni se marca como dinero del dueño, préstamo o pago de una factura;
   - no se edita como traspaso manual: `updateTransfer` lo rechaza;
   - `deleteTransfer` lo deshace en vez de borrarlo, porque una línea del banco no se borra.
4. **Categoría de los dos lados.** La del último traspaso (`suggestTransferHeading`) o la que elija el dueño. El libro mayor no la usa en un traspaso; solo la usa la descarga del libro del contador.
5. **Pantalla.** En «Por revisar», la opción con la cuenta y la categoría. En Movimientos, «Deshacer el traspaso» en lugar de editar.
6. **Comprobación.** Pruebas focales, navegador a 390 y 1280 px, verificación del lote y una revisión independiente del diff (dinero).

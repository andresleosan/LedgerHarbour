# Revisión independiente de las cuentas (unión de las cinco ramas de la ronda B, 25-12-2026)

> **Estado, 25-12-2026:** arreglado todo salvo el 14, el 17 y parte del 11 (ver `union.md`). Lo de abajo describe la unión tal como estaba en `2b3a636b`.

Copia `/root/LedgerHarbour-ronda-b/revisa-cuentas`, rama `revisa-cuentas`, punta `2b3a636b`. «Antes» es la versión publicada, `fe93624`.

- **[demostrado]**: ejecutado por las rutas reales de la app, comparando los libros con la cuenta hecha a mano.
- **[leído]**: solo del código.
- «Nuevo» o «anterior» se decidió leyendo `fe93624`; las sondas no se corrieron allí.
- Las sondas están en `/root/LedgerHarbour-ronda-b/revisa-cuentas/tests/acceptance/sonda-*.test.ts`, sin commit. Afirman lo que **debería** pasar: la que falla demuestra el fallo.
- En los importes, un gasto o un cobro es positivo y lo que sale del banco o se debe es negativo.

## Resumen

La unión arregla la mayoría de los 27 casos. Quedan **6 fallos de gravedad alta**, 10 medios y 2 bajos. Casi todos salen de tres sitios:

1. **La marca de «ya respondido»** que un pago lleva cuando el extracto lo da por suyo: la aprobación de facturas no la entiende, y se pierde al editar o corregir (1, 2, 8, 14).
2. **Soltar una línea del banco** la devuelve entera a la categoría que tuviera, aunque esa categoría fuera solo del resto (4), y solo se recuerda cuando era una única línea (4, 5).
3. **Lo guardado y los libros se escriben por separado**, y la reparación nueva solo ve lo que falta, no lo que sobra o quedó viejo (11).

**Por dónde empezaría:** 1 (una condición; es una regresión del lector), 7 (error 500), 4 y 5 juntos, 2, 3, 6.

## Fallos de gravedad alta

### 1. Un pago a mano que ya respondió al extracto es invisible para su factura — nuevo [demostrado] (`sonda-respondidas`, R1, R2, R2b; memoria y PGlite)
- **Pasos.** Pago de £100 anotado a mano. Llega el extracto y lo da por suyo. Después llega la factura de £100.
- **Qué pasa.**
  - Aprobada «pagada desde el banco»: banco −£200 y gasto £200. Debería ser −£100 y £100.
  - Aprobada «sin pagar»: no pregunta; gasto £200 y £100 debidos.
  - Leída por el lector, de un proveedor conocido: entra sola y su gasto cuenta £200.
- **Quién lo ve.** Nadie en el momento. Sin extracto de por medio (R1b) funciona bien.
- **Causa.** `src/modules/bank/payment-lines.ts:34` descarta todo movimiento a mano con `sourceRef`. Era para las cajas del día (`takings:`), pero b-libros guarda ahí también `answered:…`.
- **Nuevo o anterior.** Cruce de b-libros con b-dinero. Para el lector es **peor que lo publicado**: en `fe93624`, `paymentAlreadyFiled` no miraba `sourceRef` y la factura se quedaba esperando. Aprobar a mano ya duplicaba antes.
- **Arreglo mínimo.** Descartar solo los `sourceRef` que empiezan por `takings:`.

### 2. La marca se pierde al editar o corregir, y vuelve el caso 12 — arreglo incompleto [demostrado] (`sonda-facturas`, F7, F7b, F8; memoria y PGlite)
- **Pasos.** Alquiler de £500 del 30 de marzo, respondido por la línea del 31. Se cambia la categoría del movimiento, se corrige y aprueba otra vez la factura, o se guarda otra vez su pago. Llega el alquiler de abril, del día 3.
- **Qué pasa.** Abril se da por «ya anotado»: banco −£500 en vez de −£1.000, gasto £500 en vez de £1.000 y nada en «Por revisar».
- **Causa.** `src/modules/accounting/money-service.ts:411` pone `sourceRef: row.sourceRef ?? null` y la edición (`:533`) lo escribe encima. `replaceInvoiceMovements` crea movimientos nuevos sin la marca.
- **Nuevo o anterior.** Es el caso 12, que ya existía; la ronda lo arregla solo mientras nadie toque el pago.
- **Arreglo mínimo.** Conservar `current.sourceRef` al editar y pasar la marca al movimiento que sustituye a otro de igual cuenta e importe.

### 3. Corregir el importe de un pago a mano que ya paga una factura duplica el gasto — nuevo [demostrado] (`sonda-facturas`, F5; memoria y PGlite)
- **Pasos.** Pago a mano de £100 unido a su factura de £100. En Movimientos se corrige a £90.
- **Qué pasa.** Gasto £190 y £100 debidos al proveedor. Debería ser gasto £100 y £10 debidos.
- **Quién lo ve.** La factura vuelve a salir como sin pagar; el gasto doble, nadie.
- **Causa.** `src/modules/bank/allocations.ts:236`: si el nuevo importe no cubre la parte, `syncMovementAllocations` suelta todo y el movimiento vuelve a contar en su categoría.
- **Nuevo o anterior.** Nuevo: la unión factura–movimiento a mano nace en esta ronda.
- **Arreglo mínimo.** Rechazar el cambio de importe de un movimiento que paga algo y ofrecer soltarlo antes. La alternativa es recortar la parte.

### 4. Soltar una línea devuelve a su categoría también lo que pagaba la factura — nuevo por cruce [demostrado] (`sonda-facturas`, F3, F4, F12; `sonda-cruces`, C11; memoria, y las F también en PGlite)
- **Pasos y cifras.**

| Caso | Debería | Queda |
|---|---|---|
| F3. Línea de £157,50: £105 pagan una factura y £52,50 van a Phone. Se anula la factura | Phone £50 y £105 en «Por revisar» | Phone £150, GST £7,50 reclamado, nada espera |
| F4. Lo mismo sin GST (£150, £100 y £50) con «Soltar la línea y corregir» | Phone £50 y £100 esperando | Phone £150, nada espera |
| F12. Factura pagada por dos líneas (£60 y £40) que ya eran gasto. Se corrige y se aprueba «sin pagar» | Coste £100 | Coste £200 y £100 debidos, sin preguntar |
| C11. Venta de £105 cobrada con £157,50, el resto en Ventas. Se suelta el cobro | Ventas £150 y £105 esperando | Ventas £250, GST £12,50, cliente debe £105, nada espera |

- **Causa.** El movimiento tiene una sola categoría para el todo y para el resto. Al soltar (`allocations.ts:212`, `invoice-payment-service.ts:173-176`) la hereda entera. La pregunta al aprobar otra vez solo existe si una línea pagó todo (`linePayingAll`, `invoice-payment-service.ts:69-73`).
- **Nuevo o anterior.** Nuevo: b-libros (caso 26) deja dar categoría al resto; b-dinero y b-deshacer sueltan líneas. X5 confirma que «sin pagar» sí vacía la categoría y la línea espera entera.
- **Arreglo mínimo.** Al soltar, hacer lo mismo que «sin pagar»: vaciar la categoría de las líneas del extracto cuando la línea pagaba solo en parte o eran varias.

### 5. Anular y «Revisar de nuevo» una factura pagada por dos líneas inventa un pago — nuevo [demostrado] (`sonda-facturas-2`, X2; memoria y PGlite)
- **Pasos.** Factura de £100 pagada con £60 y £40 del banco. Se anula, se pulsa «Revisarla de nuevo» y se aprueba con el pago que propone la pantalla.
- **Qué pasa.** Banco −£200 (el real, −£100), £100 sin categoría y las dos líneas esperando.
- **Causa.** `linePayingAll` solo recuerda una línea; `correct-invoice.ts:77` guarda «pagada» en `correctedFrom` y `CaptureFlow.tsx:203` la propone.
- **Ojo.** El modelo de `random-year.ts` da esto por bueno. Corregir **sin** anular antes (F2) sale bien.
- **Arreglo mínimo.** Si la pagaron líneas del banco y no hay una única `leftLine`, proponer «sin pagar».

### 6. Editar el importe del efectivo de una caja cuenta las ventas dos veces — anterior [demostrado] (`sonda-cruces`, C2; memoria)
- **Pasos.** Caja de £126 en efectivo. En Movimientos se cambia a £105.
- **Qué pasa.** Ventas £220 y GST £11, con £126 pendientes de tarjeta. La caja decía £120 y £6; con £105 serían £100 y £5.
- **Causa.** `money-service.ts:471` solo mira que sea «a mano»; la parte se suelta y cada lado se anota por su cuenta. La pantalla lo ofrece (`MovementsClient.tsx:302`) [leído].
- **Arreglo mínimo.** Rechazar editar un movimiento `takings:` y mandar a la caja del día, como ya hace la anulación.

## Fallos de gravedad media

### 7. «Quitar el pago del banco» da error 500 si el pago era un movimiento a mano — nuevo [demostrado] (F1 y X4; memoria y PGlite)
Banco o caja, igual. No cambia nada, pero la única salida que ofrece la app no funciona. `invoice-payment-service.ts:153` vacía la categoría, y la base lo prohíbe en los que no son del extracto (`src/db/migrations/0010_money_movements.sql:78`). Entra con la unión `7f2d7b1e`. **Arreglo:** vaciarla solo si `origin === "statement"`; para el de a mano, preguntar, porque su categoría volvería a contar.

### 8. Guardar otra vez un pago se queda con la línea de otro proveedor — nuevo [demostrado] (R3; memoria y PGlite)
La factura tiene su propio pago, ya respondido por el extracto, y espera otra línea igual de otro proveedor. Al guardar de nuevo el pago, se borra el suyo y se une a la línea ajena: banco −£100 en vez de −£200 y nada espera. **Arreglo:** si el pago no cambia, no buscar otro (`payInvoice`, `invoice-service.ts:1067`).

### 9. «Pagada desde el banco» se queda sin preguntar con un gasto de otro proveedor — nuevo [demostrado] (X1; memoria y PGlite)
Línea «GULL MARKET» de £50 ya anotada como gasto y factura de Pier Supplies de £50. Al aprobarla «pagada», las une: £50 de gasto donde hay dos. Antes escribía los dos. Si después llega la línea verdadera, queda esperando y se ve [leído]. **Arreglo:** preguntar cuando la línea ya tiene categoría y no nombra al proveedor.

### 10. Factura con dos categorías, pagada al aprobar: el extracto la repite — anterior [demostrado] (F6; memoria y PGlite)
Factura de £100 (£60 y £40). Su pago son dos movimientos y la línea de £100 no casa con ninguno: banco −£200 y £100 sin categoría. La línea queda en «Por revisar», y darle categoría duplica el gasto. `statement-import-service.ts:302` compara de uno en uno. **Arreglo:** comparar también la suma de los movimientos de una misma factura.

### 11. Un corte entre guardar y anotar deja apuntes viejos para siempre — caso 7, arreglado a medias [demostrado] (C3, C4, C5; memoria)

| Corte al… | Queda en los libros | ¿Lo dice algo? |
|---|---|---|
| anular una factura pagada | gasto £100 y banco −£100 | solo el cierre: «la cuenta tiene £0 y los libros −£100» |
| quitar el pago | banco −£100 en vez de £100 debidos | solo el cierre |
| deshacer o corregir | gasto £100 y £100 debidos | el cierre da los libros por cuadrados |
| casar una línea | £100 sin categoría y £100 debidos; nada en «Por revisar» | el cierre pide una categoría que no hay dónde dar |
| cambiar un movimiento de £100 a £10 | £100 | solo el cierre: la cuenta no da lo que los libros [leído] |

Inicio enseña esas cifras y no las repara. `ledgerGaps` (`ledger-posting.ts:286`) busca solo lo que no tiene asiento. **Arreglo:** buscar también asientos vivos cuya factura o movimiento ya no vale, y los anteriores al `updatedAt` de su origen.

### 12. Nómina importada ya pagada y corregida a la baja — caso 23, otra forma [demostrado] (C1; memoria)
Se pagaron £850 y el resumen corregido dice £750. Los £100 de más quedan en «sueldos por pagar» al revés, sin línea esperando ni aviso. `payroll/service.ts:565` anota sin volver a mirar lo casado. **Arreglo:** recortar la parte casada al nuevo neto, para que el resto salga en «Por revisar».

### 13. Dos personas a la vez: tres carreras abiertas — caso 16, queda una parte [demostrado] (`sonda-postgres`, P2, P3, P5; PostgreSQL 17 real)
En las tres, las dos personas reciben 200. Salen en los primeros diez intentos.

| Cruce | Qué queda guardado | En los libros | Desde |
|---|---|---|---|
| P2. Una marca la línea como dinero del dueño; otra la casa con una factura de £100,01 | Las dos cosas: `owner_out` y la parte de la factura | La factura figura pagada y se siguen debiendo £100,01 | Anterior |
| P3. Una anula la nómina; otra casa su pago | La parte sigue en una nómina anulada | £1.368 en «sueldos por pagar» al revés; la línea vuelve a «Por revisar» | Forma nueva del caso 22 |
| P5. Una dice «con mi dinero» y otra «sin pagar», misma factura de £200,08 | «Sin pagar» | Pagada por el dueño | Anterior |

- **Causa de P2 y P3.** `setMovementKind` (`bank/owner-money.ts`) y `voidPayRun` (`payroll/service.ts`) no usan `settling`. Tampoco `settleWhole` (`bank/control-lines.ts`) ni `postRun` [leído]; no los forcé en PostgreSQL.
- **Causa de P5.** `reconcileInvoice` y `reconcileMovement` (`ledger/ledger-posting.ts`) leen y anotan después de guardar, sin turno: el que leyó antes puede escribir el último.
- **Arreglo.** Pasar los cuatro por `bank.settling`, y leer y anotar dentro de un turno por negocio.

### 14. Quitar un pago que ya respondió al extracto hace desaparecer dinero — anterior [demostrado] (R4, R5; memoria y PGlite)
Al anular la factura o borrar el movimiento a mano, el banco queda en £0. El dinero salió (−£100) y la línea no vuelve. Toca la decisión 3 de b-deshacer. **Arreglo:** con la marca nueva se sabe qué línea era; devolverla a «Por revisar».

### 15. Un bien no vuelve al registro si su factura se anula y se aprueba otra vez — nuevo por cruce [demostrado] (F10; memoria y PGlite)
Horno de £5.000: los libros lo tienen como activo, el registro no, así que no hay amortización ni deducción. `yearend/purchase-assets.ts:36` se salta el que ya existe, aunque esté dado de baja. **Arreglo:** si lo dio de baja la anulación, volver a darlo de alta.

### 16. El cierre nunca cuadra las listas de pendientes de quien tiene nóminas o préstamos — anterior [demostrado] (C1, y K2 en `sonda-cierre`)
«Proveedores, £210,00 en la lista y £0,00 en los libros»: esos £210 son impuesto y cotizaciones. La lista suma todo lo que se debe y lo compara solo con la cuenta de proveedores (`yearend/unpaid.ts:60-80`). Confirmarlas no lo quita; hay que escribir una nota cada año, y así se tapa un descuadre de verdad, como el del corte al casar (11). **Arreglo:** comparar solo las partidas de esa misma cuenta.

## Fallos de gravedad baja

### 17. Factura en euros pagada con su mes ya bloqueado — resto del caso 20, anterior [demostrado] (F9; memoria y PGlite)
€100 pagados con £86,50: quedan £13,50 debidos para siempre y la factura no sale en ninguna lista. `ledger-posting.ts:200` no toca el asiento bloqueado. **Arreglo:** anotar la diferencia el día del pago.

### 18. Una cuota de préstamo sobre una línea que ya paga una factura — anterior [demostrado] (C7; memoria)
Responde 200, borra la parte de la factura sin avisarle, y quedan £100 debidos que ninguna lista enseña. La pantalla no ofrece esas líneas [leído], pero otra persona puede aprobar la factura mientras está abierta. En P4 (PostgreSQL real, semilla 11) salió un descuadre de £23,10 que coincide con ese cruce; no lo aislé. **Arreglo:** rechazar, como hace `setMovementKind` (`bank/loans.ts`, `recordLoanRepayment`).

## Decisión D, con una consecuencia nueva

«Cerrar el año» en Movimientos sigue sin cerrar los libros (decisión D). Ahora, además, quitar el pago de una factura de ese año suelta su línea y nadie puede archivarla hasta reabrirlo: «el año está cerrado», 409 (F11) [demostrado]. No lo cuento como fallo; pesa en la decisión.

## Aviso sobre las pruebas de aceptación (no es un fallo de la app)

Con `vi.mock`, cuando varios `import()` del mismo módulo mockeado coinciden, solo el primero recibe la base de la prueba. Los demás trabajan con otra vacía: `[true, false, false, false]` [demostrado] (`sonda-cierre`, K3). La pantalla del cierre decía por eso «No bank accounts» en las pruebas. `purchase-books.test.ts:243` ya lo rodea con un comentario.

Importa porque una prueba de **dos personas a la vez** puede pasar, o fallar, sobre una base vacía. Lo quité con `tests/acceptance/sonda-sin-mock.config.ts` y repetí:
- Las 42 pruebas de `purchase-books` y `books-guards` pasan igual en memoria. También en PGlite: `purchase-books` entera; `books-guards` solo corre en memoria.
- Los fallos de este informe salen igual, también los de dos personas en PostgreSQL real.

**Arreglo:** que el arnés ponga la base en el módulo de verdad en vez de mockearlo.

## Los 27 casos de la crítica anterior

«Prueba» es la que ya trae la unión en `purchase-books.test.ts` (P) o `books-guards.test.ts` (G); las leí y afirman las cifras, no solo el código de respuesta, salvo donde lo digo.

| Caso | Estado | Nota |
|---|---|---|
| 1. Pagada a trozos debe más | Arreglado | P; también la prueba al azar |
| 2. GST de pagadas devuelto a los seis meses | Arreglado | P |
| 3. GST que el papel no lleva | Arreglado | P |
| 4. Pago del GST y préstamo recibido | Arreglado | G. No piden turno (fallo 13) |
| 5. Aprobada con fecha de periodo cerrado | Arreglado | P. Una de 2025 sin ese año sigue entrando con fecha de 2025 [leído]: decisión B |
| 6. Trimestre presentado que sigue cambiando | Arreglado como aviso | G. Cómo corregirlo es la decisión A |
| 7. Corte entre guardar y anotar | **Cambió de forma** | P, solo con asientos que faltan. Lo que falta se repara; lo que sobra, no (fallo 11) |
| 8. Decir otra vez cómo se pagó | Arreglado | P. Con un pago a mano da error 500 (fallo 7) y puede tomar una línea ajena (8) |
| 9. Anular una casada con el banco | **Cambió de forma** | P, pero su prueba «y solo eso» casa siempre líneas enteras y sin categoría. Bien con una línea entera. Mal si el resto tiene categoría (4) o eran dos líneas (5) |
| 10. Pago anterior a la factura | Arreglado | P |
| 11. Regla que anota el pago de una factura que espera | Arreglado | G |
| 12. Un pago tapa dos líneas | **Vuelve** al editar o corregir | G no edita el movimiento entre un extracto y otro. Fallo 2 |
| 13. El libro nuevo cambia lo anotado | Arreglado | G |
| 14. Cambiar el criterio del GST | Sigue | Decisión E. Venta con £50 de GST facturada en agosto y cobrada en octubre, ya con criterio de caja: los £50 salen en los dos trimestres (N14) |
| 15. Criterio de caja | Arreglado | P |
| 16. Dos personas a la vez | Arreglado en lo que se señaló | P. En PostgreSQL real, 8 rondas de P1. Quedan tres carreras (fallo 13) |
| 17. Caja cortada a medias | Arreglado | G. Editar su efectivo sigue abierto (fallo 6) |
| 18. Saldos iniciales | Arreglado | N18: £1.000 en Ajustes y en el cierre son £1.000 una vez, y el segundo año abre con lo que quedó (£900) |
| 19. Devoluciones con tarjeta | Arreglado | G. Que el contable confirme el criterio |
| 20. Euros pagados en libras | Arreglado al decir el pago | P. Queda el mes bloqueado (17). Sin decir el pago y casada con £86,50, siguen £13,50 debidos, a la vista en la lista (N20) |
| 21. Registrarse tarde en GST | Solo aviso | G. Qué hacer con ello es decisión del dueño |
| 22. Anular nóminas o cajas casadas | Arreglado | G. Las cajas se rechazan; la nómina suelta su pago. Queda la carrera P3 (13) |
| 23. Importar otra vez, corregido | Arreglado al alza | G. A la baja, fallo 12 |
| 24. Existencias con el año siguiente empezado | Arreglado | G |
| 25. Activos | Arreglado al anular | G. Volver a aprobar, fallo 15. La venta (£3.000) sigue sin anotarse en los libros: decisión F (N25) |
| 26. Cliente que paga de más | Arreglado | G. También en compras (N26). Al soltarlo, fallo 4 |
| 27. Sueltos | Dos arreglados | G. Repetir tras perder la respuesta y el extracto en otra cuenta, sí. El abono tras dar por perdida una venta sigue dejando £100 de pérdida falsa y £100 a favor del cliente, solo por la ruta (N27). El tipo de GST de una regla y la hora UTC siguen [leído] |

## Prueba al azar

| Pasada | Semillas × pasos | Resultado |
|---|---|---|
| `random-year`, memoria | 500–560 × 150 | 61 de 61 bien |
| `random-year`, PGlite | 20–31 × 80 | 12 de 12 bien |
| `sonda-azar`, con cierres | 600–630 × 120 | 31 de 31 bien |
| `sonda-azar`, sin cierres | 640–670 × 120 | 31 de 31 bien |

`sonda-azar` es una copia que además compara cada cuenta de ingresos y gastos en cada paso y las casillas 6 y 7 del GST por trimestre cada diez pasos.

**No sale ninguno de los fallos de arriba, y es por lo que la prueba no toca:**
- Extractos cuyo importe coincide con un pago ya escrito, así que «ya anotado» no ocurre nunca. Tampoco editar un movimiento a mano del banco.
- Facturas con varias categorías; categoría al resto de una línea; «Confirmar N seguras»; reglas; lector que entra solo.
- Nóminas importadas o pagadas; pago del GST; préstamos; bienes; existencias; saldos iniciales.
- Euros; GST que no sea el normal; criterio de caja o anual; devolución a los seis meses; correcciones del GST; ventas perdidas.
- Cerrar o aprobar el año y un segundo año; dos personas a la vez; cortes.

**Su modelo puede dar por bueno un error.** Dos sitios:
- Tras corregir una factura pagada por varias líneas, acepta un segundo pago como correcto (fallo 5).
- No mira cada cuenta de gasto por separado; un gasto en la categoría equivocada pasa si el total cuadra. `sonda-azar` sí lo mira.

## Mirado y bien

- **Interbloqueos.** En PostgreSQL 17 real, siete pasadas de hasta 40 rondas, con hasta ocho acciones a la vez (aprobar, casar, anular, corregir, deshacer, abonar, cajas, importar, borrar línea): ningún error 500, y 0 interbloqueos en el contador de PostgreSQL en las cuatro en que lo leí [demostrado]. Tres pasadas acabaron las 40 rondas con los libros iguales a la lista; las otras cuatro pararon en un cruce de los fallos 13 o 18 (P4). Leyendo el orden de los turnos (años → `settling` → facturas y permisos) no encontré ningún ciclo, tampoco en memoria.
- **Dos personas**: dos pagos a la misma factura, dos abonos, casar y anular a la vez; ocho rondas en PostgreSQL real (P1). En memoria, también C9, C10 y C12: pasar la misma nómina, confirmar seguras y aprobar dos facturas con la misma línea [demostrado]. En memoria P2 y P3 no salen (C6, C8): hace falta PostgreSQL real.
- **Año aprobado.** Anular en 2027 una factura de 2026 no toca las cifras de 2026, y el resto cuadra a mano (X3, memoria y PGlite) [demostrado].
- **«Sin pagar»** sobre una línea con categoría la deja entera en «Por revisar» (X5) [demostrado].
- **Nómina con un sueldo a mano ya respondido**: pregunta antes de anotarla (R6) [demostrado].
- **Corregir** una factura pagada por dos líneas sin categoría, y aprobarla otra vez (F2) [demostrado].
- **GST por factura** en las casillas 6 y 7, en los cruces al azar [demostrado]. El criterio de caja, solo leído y con sus pruebas.

## Sin mirar

- Navegador, exportación a Excel, extractos en PDF (solo leído), otras declaraciones y los regímenes de empresa.
- Nada con datos reales. Las sondas no se corrieron en `fe93624`: «anterior» o «nuevo» es lectura.
- Los fallos 6, 11, 12 y 18 se corrieron solo en memoria; el 13, solo en PostgreSQL real; el 16, en memoria, PGlite y PostgreSQL real; los demás, en memoria y PGlite.
- GST con criterio de caja después de cada operación: no lo crucé con deshacer ni corregir.
- Los trabajos de un turno esperaron hasta dos horas detrás de los de dos turnos (`lanza 2`); no usé dos turnos para saltarme la cola. Cancelé dos míos que ya sobraban.
- PostgreSQL real fue un contenedor desechable mío, `revisa-cuentas-pg`, solo en 127.0.0.1, ya borrado.

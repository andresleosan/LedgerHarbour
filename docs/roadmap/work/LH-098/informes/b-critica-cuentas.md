# Crítica de las cuentas: cómo acaba mal un apunte sin que nadie avise (24-12-2026)

Copia `D:\LedgerHarbour-trabajo\ronda2`, rama `b-critica-cuentas`. **No he cambiado nada en `src/`.** Datos inventados.

**[demostrado]** = ejecutado por las rutas reales de la app; entre paréntesis, la sonda de `informes\b-critica-cuentas-pruebas\` (`LEEME.txt` dice cómo correrlas).
**[leído]** = solo del código. Las sondas 01 a 05 y la 07 se corrieron en memoria y en PostgreSQL de pruebas, con los mismos resultados; la 06, 08, 09 y 10, solo en memoria.

He comparado la lista con `revision-servidor`, `revision-lector`, `seguridad` y `ronda2`: ninguno recoge estos fallos.

## Resumen

| # | Gravedad | Qué | Daño del ejemplo |
|---|---|---|---|
| 1 | **Alta** | Factura pagada a trozos: lo pagado se suma a la deuda en vez de restarse | debe £400, dice £1.600 |
| 2 | **Alta** | A los seis meses se devuelve el GST de facturas que sí están pagadas | £15 de más por £315 de compras |
| 3 | **Alta** | Se reclama más GST del que pone el papel; el lector lo hace solo | £10 reclamados, el papel pone £0 |
| 4 | **Alta** | No hay dónde anotar el pago del GST ni un préstamo recibido | £952 de gasto falso y £47,62 reclamados |
| 5 | **Alta** | Factura aprobada con fecha de un mes o año cerrado: no entra en los libros | gasto y GST perdidos |
| 6 | **Alta** | Un trimestre de GST ya presentado sigue cambiando sin aviso | £90 sin declarar |
| 7 | **Alta** | Si la app se corta entre guardar y anotar, la factura no llega nunca a los libros | £100 perdidos |
| 8 | **Alta** | Cambiar «cómo se pagó» en una factura que ya pagó el banco | el pago, dos veces |
| 9 | **Alta** | Anular una factura casada con el banco deja el pago en el aire | £100 de gasto perdidos |
| 10 | **Alta** | Pago con fecha anterior a la factura: al quitarlo, sigue en los libros | banco £100 mal |
| 11 | **Alta** | Una regla guardada anota como gasto el pago de una factura que espera | gasto doble |
| 12 | **Alta** | Un pago ya anotado «responde» a dos líneas de extractos distintos | £500 de alquiler perdidos |
| 13 | **Alta** | El libro nuevo del contable con una columna más cambia de categoría lo antiguo | todo lo anotado |
| 14 | **Alta** | Cambiar de criterio de factura a caja, o al revés: GST declarado dos veces o ninguna | £50 por £1.050 |
| 15 | **Alta** (régimen de caja) | La nota de crédito resta entera, y las compras pagadas no se reclaman | £25 de menos y £10 perdidos |
| 16 | Media | Dos personas a la vez: dos cobros o dos abonos de la misma factura | £100 cada vez |
| 17 | Media | Caja del día cortada a medias: la venta cuenta doble | £120 |
| 18 | Media | Saldos iniciales: dos sitios que se suman, y el segundo año empieza en cero | £1.000 |
| 19–27 | Media o baja | Ver abajo | |

**Por dónde empezaría:** 1 (una línea), 3, 2, 5 y 8 a 10 juntos, 11, 12. El 4 y el 6 piden antes una decisión.

---

## Fallos claros: gravedad alta

### 1. Una factura pagada a trozos debe más cada vez que se paga — [demostrado] (05, casos 30 y 30b; prueba al azar)
- **Pasos.** Factura de £1.000 sin pagar. Una línea del banco de £600 se casa con ella.
- **Qué pasa.** La lista de pendientes dice que se deben **£1.600**, no £400. Los libros sí dicen £400, así que el cierre del año no cuadra (`ties: false`). La app acepta casar **£1.600 más** con esa factura y deja al proveedor debiendo £1.200. El pago exacto de los £400 que faltan no se propone nunca.
- **Daño.** Deudas a proveedores falsas en el cierre. Si el dueño anota el resto como gasto porque no se le propone la factura, el gasto se duplica.
- **Causa.** `src/modules/purchases/open-items.ts:51-53` suma los importes con su signo (un pago es negativo) y los resta del total. La prueba que lo cubre usa importes positivos, que la app no guarda nunca (`tests/integration/purchases/acceptance.test.ts:167`).
- **Arreglo mínimo.** `Math.abs(allocation.amountPence)` en esa suma, y corregir el signo en la prueba.

### 2. El GST de facturas pagadas se devuelve a los seis meses — [demostrado] (01, caso 04)
- **Pasos.** Se aprueban dos compras de julio: una «pagada desde el banco» (£210) y otra «con mi dinero» (£105). En enero de 2027 se mira el GST.
- **Qué pasa.** La casilla 7 del primer trimestre baja **£15**, como si siguieran sin pagar.
- **Causa.** `applyInputGstReversals` (`src/modules/gst/return.ts:234`) solo mira pagos casados con líneas del banco. Un pago dicho al aprobar no lo es.
- **Daño.** Se paga de más a Revenue Jersey 5/105 de cada compra aprobada como pagada.
- **Arreglo mínimo.** Tener por pagada, en su fecha, la factura con `paymentStatus` `paid` o `paid_privately`. Sirve también para el 15.

### 3. Se reclama GST que el papel no lleva — [demostrado] (03, caso 13; 04, caso 13c; 09, caso 44)
- **El lector, solo.** Proveedor conocido, anotado antes con GST. Llega un papel de £210 que pone GST £0,00 y no trae líneas. Entra sin que nadie lo mire y reclama **£10**. El registro automático viene encendido de fábrica.
- **Una persona.** Papel de £210 con £2,00 de GST (parte sin GST). La pantalla manda «tipo estándar» sin importe y el servidor calcula **£10**.
- **Papel del Reino Unido.** £240 con £40 de VAT inglés, hasta £250: se reclaman **£11,43** de GST de Jersey.
- **Causa.** `fillCodingGst` (`src/modules/purchases/purchase-gst.ts:48`) solo respeta el GST impreso si difiere en un penique por línea. Con más diferencia se queda con el calculado y no avisa.
- **Arreglo mínimo.** Si el papel dice su GST y no cuadra con el calculado: con £0, nada que reclamar; con otra cifra, no aprobar hasta que alguien reparta el importe. Y añadir esa duda a `autoApprovalBlock` (`invoice-reading.ts:289`).

### 4. No hay dónde anotar el pago del GST ni el dinero de un préstamo — [demostrado] (06, caso 33; 05, caso 31)
- **Pasos.** Negocio con las categorías estándar, sin libro del contable. El banco trae «Revenue Jersey GST» −£1.000 y «préstamo» +£10.000.
- **Qué pasa.** «Por revisar» solo ofrece ingresos, gastos, dinero del dueño, traspaso y cuota de préstamo. No hay una opción correcta. Probé las más parecidas:
  - GST en «Otros gastos deducibles»: £952,38 de gasto falso, **£47,62 reclamados otra vez** y la deuda de GST sigue en £1.000.
  - Préstamo en «Otros ingresos»: £9.523,81 de ingreso falso y **£476,19 de GST** sobre un préstamo.
- **Daño.** Cada trimestre, a todo negocio con GST. «Dinero del dueño» no toca el beneficio, pero la deuda de GST tampoco baja.
- **Arreglo mínimo.** Dos opciones más en «Por revisar»: «Pago o devolución de GST» (cuenta `gst_control`) y «Préstamo recibido» (cuenta `loans`, unida al préstamo creado).

### 5. Factura aprobada con fecha de un periodo cerrado: aprobada, pero fuera de los libros — [demostrado] (02, caso 02; 08, caso 42)
- **Pasos.** Julio cerrado (o el año aprobado). Se aprueba una factura de julio como «sin pagar» o «con mi dinero».
- **Qué pasa.** La app dice «aprobada» y sale en deudas, pero no hay gasto, ni GST, ni proveedor en los libros. La declaración de GST se puede aprobar igual. Pasa lo mismo al cambiar cómo se pagó una factura de ese periodo.
- **Quién lo ve.** Solo la revisión mensual, si se abre: «Actualiza los libros». Eso es un script (`scripts/db/backfill-ledger.ts`) que el dueño no puede correr. Con el año aprobado, «Por revisar» no lo dice.
- **Además.** Una factura de 2025, sin ese año en la app, entra con fecha de 2025: su gasto no cae en ningún año que el dueño vaya a mirar.
- **Arreglo mínimo.** Preguntar por el cierre (`assertPeriodOpen`) en `approveInvoice` y `changeInvoicePayment` antes de guardar. El registro automático ya lo hace. Qué fecha debe llevar una factura tardía es la decisión B.

### 6. Un trimestre de GST ya presentado sigue cambiando — [demostrado] (01, caso 01)
- **Pasos.** Se presenta el tercer trimestre (£50). Después entran una venta de £2.000 y una compra de £210, ambas de septiembre.
- **Qué pasa.** Ese trimestre pasa a £140. Lo nuevo no sale en el siguiente, la declaración sigue «presentada», las correcciones están vacías y «Por revisar» no dice nada.
- **Daño.** £100 de GST de ventas sin declarar y £10 sin reclamar.
- **Causa.** `recordFiled` (`src/modules/filings/pack.ts:249`) no cierra el periodo. Fue decisión de LH-067, pero falta el aviso.
- **Arreglo mínimo.** Comparar las casillas de hoy con las presentadas y, si difieren, avisar en «Por revisar» y proponer la corrección. Cerrar o no el periodo es la decisión A.

### 7. Un corte entre guardar y anotar pierde el apunte para siempre — [demostrado] (04, caso 10b)
- **Pasos.** Se aprueba una factura pagada de £100 y falla la escritura en los libros. Lo simulé haciendo fallar esa escritura una vez; un despliegue o un corte de base de datos en ese momento deja lo mismo.
- **Qué pasa.** La factura queda aprobada y el pago en Movimientos, pero ni el gasto ni el banco están en los libros. El trabajo posterior no lo recupera. Solo lo dice la revisión mensual, con el mismo «Actualiza los libros».
- **Arreglo mínimo.** Que la app repare sola lo que `ledgerGaps` ya encuentra, al arrancar y al abrir Inicio o la revisión mensual.

### 8. Decir otra vez cómo se pagó una factura que ya pagó el banco — [demostrado] (02, caso 09; 03, caso 13b)
Factura de £100 casada con su línea del banco. La pantalla ofrece siempre «Cambiar el pago»:
- **«Pagada desde el banco»:** segundo pago; el banco baja **£200**.
- **«Con mi dinero»:** además del banco, £100 de capital del dueño.
- **«Sin pagar»:** sale como deuda de **£200** (por el fallo 1).
- **Pagada en parte (£60):** «Marcar como pagada» propone el total, y el banco baja **£160**.

**Arreglo mínimo.** En `changeInvoicePayment` (`invoice-payment-service.ts:115`), si hay líneas del banco casadas, rechazar y ofrecer soltarlas antes.

### 9. Anular una factura casada con el banco — [demostrado] (02, caso 08)
- **Qué pasa.** El gasto desaparece y la línea del banco sigue unida a la factura anulada. No vuelve a «Por revisar». El proveedor queda debiendo £100.
- **Arreglo mínimo.** En `voidInvoice` (`invoice-payment-service.ts:127`), soltar esas líneas para que vuelvan a «Por revisar».

### 10. Pago con fecha anterior a la factura — [demostrado] (02, caso 03)
- **Pasos.** Factura del 20 de marzo pagada el 10 (un anticipo). Luego se cambia a «sin pagar» o se anula.
- **Qué pasa.** Movimientos queda bien, pero en los libros el pago sigue: el banco queda £100 por debajo para siempre.
- **Arreglo mínimo.** Quitar `from: invoice.invoiceDate` de la búsqueda en `src/modules/ledger/ledger-posting.ts:180`.

### 11. Una regla guardada anota como gasto el pago de una factura que espera — [demostrado] (02, caso 07)
- **Pasos.** Regla «HARBOUR STATIONERS → Teléfono». Hay una factura suya de £100 sin pagar. Se importa el extracto con el pago.
- **Qué pasa.** La línea entra ya anotada: **£200 de gasto**, la factura sigue sin pagar y nada lo dice.
- **Causa.** `ruleFor` (`src/modules/accounting/statement-import-service.ts:335`) no mira si la línea puede ser de una factura. El lector y «Confirmar las N» sí.
- **Arreglo mínimo.** Aplicar ahí la misma pregunta (`mayPayOpenItem`) y dejar esas líneas en «Por revisar».

### 12. Un pago ya anotado tapa dos líneas del banco — [demostrado] (02, caso 06; 10)
- **Pasos.** Alquiler de £500 anotado a mano el 30 de marzo. El extracto de marzo lo trae el 31 y el de abril trae el de abril el día 3.
- **Qué pasa.** Las dos líneas se dan por «ya anotadas». El alquiler de abril no entra: faltan £500 de gasto.
- **Quién lo ve.** Con los saldos del extracto, queda «1 extracto sin cuadrar», sin decir qué línea. Sin saldos (CSV), nada.
- **Arreglo mínimo.** Guardar qué movimiento respondió a cada línea y no volver a usarlo (`statement-import-service.ts:254`, `taken` solo vive durante una importación).

### 13. El libro nuevo del contable cambia de categoría lo ya anotado — [demostrado] (06, caso 34)
- **Pasos.** Hay una factura de teléfono en «Phone». Se sube otra versión del libro con una columna más en medio.
- **Qué pasa.** La factura pasa a «Motor - do not use». Un gasto nuevo en «Phone» va a «sin categoría» en los libros. La pantalla solo dice «12 actualizadas». El Excel usa esas mismas categorías, así que saldría en la columna equivocada [leído].
- **Causa.** `applyHeadingImport` (`src/modules/accounting/heading-service.ts:249`) empareja por posición, no por nombre.
- **Arreglo mínimo.** Emparejar primero por nombre y grupo, y por posición solo si el nombre no existe. Si una partida con apuntes cambia de nombre, preguntar.

### 14. Cambiar el criterio del GST — [demostrado] (09, casos 45 y 45b)
- **De factura a caja.** Venta de £1.050 declarada en el tercer trimestre y cobrada en el cuarto: sus **£50 salen en los dos**.
- **De caja a factura.** La misma venta no sale **en ninguno**.
- **Causa.** `scanGst` aplica el criterio de hoy a toda la historia.
- **Arreglo mínimo.** Usar el criterio vigente en la fecha de cada factura. La regla exacta del cambio es la decisión E.

### 15. Criterio de caja — [demostrado] (01, caso 05)
- Venta de £1.050 con abono de £525 y los otros £525 cobrados: GST **£0**, deberían ser £25. La nota de crédito resta entera y la venta solo en proporción a lo cobrado.
- Compra de £210 aprobada como «pagada desde el banco»: su GST (£10) no se reclama nunca.
- **Arreglo mínimo.** Restar el abono de la base de la venta (`SETTLED_LATER`, `gst/return.ts:37`) y, para la compra, el arreglo del 2.

---

## Fallos claros: gravedad media

16. **Dos personas a la vez** — [demostrado] (07, caso 35b). Dos líneas de £100 casadas a la vez con la misma venta de £100: las dos entran y el cliente queda en −£100. Dos notas de crédito por el total: las dos salen. *Arreglo:* bloquear la factura y volver a mirar lo pendiente dentro de la transacción. Aprobar dos veces la misma factura está bien: la segunda da 409.
17. **Caja del día cortada a medias** — [demostrado] (04, caso 10; 03). Guardada la caja, falla el paso que la une a su movimiento. Repetir el envío responde «guardado» sin terminarlo: £240 de ventas por £120. *Arreglo:* que la repetición termine lo que falta (`sales/takings.ts:115`).
18. **Saldos iniciales** — [demostrado] (03, casos 11 y 12).
    - El de Ajustes y el del cierre del año se **suman**: £1.000 en cada sitio son £2.000 en los libros.
    - El de Ajustes no llega a los libros hasta el siguiente movimiento de esa cuenta.
    - El segundo año empieza en **£0**: Movimientos y el resumen del año dicen −£100 y los libros £800.
    - *Arreglo:* un solo origen, anotarlo al guardarlo, y arrastrar el cierre al crear el año. Lo que propone el primer extracto ya es la decisión 2 de `ronda2.md`.
19. **Devoluciones con tarjeta** — [demostrado] (05, caso 32). Un abono del proveedor de cobros con £210 de devoluciones baja las ventas pero no el GST: se pagan £10 de más. *Arreglo:* separar el GST en `settlementLines` (`sales/posting.ts:50`).
20. **Factura en euros pagada en libras** — [demostrado] (03, caso 17). €100 que costaron £86,50: gasto de **£100** y £13,50 debidos al proveedor para siempre, con la factura «pagada». Sin pagar, los €100 cuentan como £100. *Arreglo:* anotar el gasto por lo que salió del banco.
21. **Registrarse en GST tarde** — [demostrado] (05, caso 25). Si en diciembre se contesta «registrado desde julio», las ventas de julio a diciembre siguen sin GST. La declaración sale con £1.000 de ventas y £0 de GST, sin aviso y lista para aprobar. *Arreglo:* avisar de las ventas y compras con fecha posterior al registro y sin GST.
22. **Anular nóminas o cajas ya casadas con el banco** — [demostrado] (08, caso 40). Se permite. El pago (£1.368 en la prueba) queda como dinero que alguien debe, sin volver a «Por revisar». *Arreglo:* rechazar, como ya hace la venta cobrada.
23. **Importar otra vez, corregido** — [demostrado] (08, caso 41; 04, caso 18). El resumen de nóminas del mismo mes con una cifra cambiada se **suma** al anterior: £2.100 de sueldos en vez de £1.100. Un informe de cobros sin columna de referencia, subido dos veces, duplica las comisiones. *Arreglo:* avisar si ya hay una nómina importada de ese mes; reconocer el informe por su contenido.
24. **Existencias corregidas con el año siguiente ya empezado** — [demostrado] (04, caso 16). El cierre pasa de £1.000 a £300, pero 2027 sigue abriendo con £1.000: £700 de coste de más y existencias negativas en el balance. *Arreglo:* rehacer la apertura siguiente en `enterClosingStock`.
25. **Activos** — [demostrado] (04, casos 14 y 15). Anular la factura de un activo lo deja en el registro, con su deducción fiscal. Vender uno no anota nada en los libros. *Arreglo:* darlo de baja al anular; anotar la venta (cómo, decisión F).
26. **Un cliente que paga de más** — [demostrado] (05, caso 27). De £75 se casan £50. Los £25 restantes quedan «sin categoría», la revisión mensual pide ponerles una, y la línea ya no sale en «Por revisar». *Arreglo:* volver a mostrarla por lo que falta.

## Fallos claros: gravedad baja

27. Sueltos:
    - **Repetir tras perder la respuesta** duplica un movimiento a mano, un traspaso o un ajuste — [demostrado] (05, caso 21), por la ruta; no miré si la pantalla lo frena.
    - **El mismo extracto en otra cuenta** entra entero sin aviso — [demostrado] (05, caso 27).
    - **Abono después de dar por perdida una venta:** deja una pérdida falsa — [demostrado] (04, caso 20). La pantalla ya no lo ofrece; la ruta lo acepta.
    - **El tipo de GST de una regla** se guarda y no se usa — [demostrado] (09, caso 44), solo por la ruta.
    - **Fechas por defecto en hora UTC:** entre las 00:00 y la 01:00 en verano ponen el día anterior — [leído]; en la prueba que hice no llegó a cambiar ninguna cifra.

---

## Decisiones del dueño o de su contable (no son fallos)

- **A. ¿Presentar el GST cierra el trimestre?** Hoy no. Recomiendo dejarlo abierto y avisar (fallo 6), o cerrarlo y llevar lo tardío al siguiente.
- **B. ¿Con qué fecha entra una factura tardía de un periodo cerrado?** Con la suya, reabriendo, o en el periodo abierto.
- **C. ¿Reclamar GST de una línea del banco sin factura?** Hoy se hace solo, según la categoría: un alquiler de £2.100 reclama £100 sin ningún papel [demostrado] (09, caso 44). «Alquiler, impuestos del local y seguro» mezcla cosas con y sin GST. A las facturas, en cambio, se les pide el número del proveedor por encima de £250.
- **D. «Cerrar el año» en Movimientos no cierra los libros.** Siguen entrando facturas, ventas y ajustes con esa fecha [demostrado] (05, caso 28). Solo lo cierra aprobar el cierre del año.
- **E. La regla del cambio de criterio de GST** (fallo 14).
- **F. Cómo anotar la venta de un activo** y su ganancia o pérdida.
- **G. La devolución de GST a los seis meses** solo está en la declaración, no en los libros: la cuenta de GST y lo presentado no coincidirán [leído].

## La prueba al azar

`tests/acceptance/random-year.test.ts` (commit `faafe9c`, unos 30 s). Hace 60 operaciones al azar por semilla: compras, ventas, abonos, extractos (también repetidos), casar y soltar, categorías, cajas, cobros con tarjeta, traspasos, préstamos, nóminas, anulaciones y meses cerrados. Tras cada paso compara los libros con un cálculo propio: debe = haber, banco, caja, deudas, GST, cada factura una sola vez, y que una petición rechazada no cambie nada. Al final compara beneficio, trimestres de GST y movimientos.

- **Encontró el fallo 1**, que leyendo no vi, y el caso de cambiar el pago en un periodo cerrado (fallo 5).
- **Resultado:** 81 semillas de 150 pasos en memoria (con la versión anterior a pasarla a `tests/`, misma lógica) y, ya con la definitiva, 8 de 60 en memoria y 6 de 60 en PostgreSQL de pruebas. Todo en verde.
- **Ese verde evita a propósito** los fallos 1, 5, 8, 9 y 10. Cada uno tiene un interruptor en `KNOWN`, y al encenderlo la prueba falla (comprobado). Quien arregle uno quita el suyo.
- La versión larga es el mismo archivo con variables; están explicadas arriba en el archivo.

## Mirado y bien

- Debe = haber siempre, y repetir un apunte no lo duplica **[demostrado]**.
- El mismo extracto dos veces, y varias líneas en orden cualquiera **[demostrado]**.
- Casar, soltar, borrar y cambiar movimientos; traspasos; cuotas de préstamo; nómina y sus pagos **[demostrado]**, fuera de los casos de arriba.
- Inicio coincide con los libros a día de hoy **[demostrado]** (07, caso 36).
- El mismo papel dos veces, o una factura cuyo pago ya se anotó como gasto: la app avisa antes de aprobar **[demostrado]** (07, casos 37 y 38).
- Repetir una caja o un cobro con tarjeta con la misma clave no lo duplica **[demostrado]**.

## Sin mirar

- El mismo extracto en PDF y en CSV: solo leído. Extractos con saldos o signos raros: lo cubren los informes del lector.
- La subida y la cola de papeles, y quién puede ver qué: me apoyo en `revision-servidor` y `seguridad`.
- El Excel exportado y el anexo frente a la pantalla: solo comparé el resumen del año. El Excel no se generó.
- Las otras declaraciones (renta, seguridad social, personal), los regímenes de GST minorista y anual, y las sociedades.
- Unir proveedores, proyectos y archivo del negocio.
- Varias conexiones reales a PostgreSQL y un despliegue de verdad a mitad de una escritura: los cortes son simulados.
- El navegador: no abrí ninguna pantalla. Lo que digo de ellas es del código. Sin e2e.

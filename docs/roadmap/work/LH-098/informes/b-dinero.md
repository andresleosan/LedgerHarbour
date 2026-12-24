# B-dinero: las cifras que mira el dueño

Copia `revision-ui`, rama `b-dinero`, desde `fe93624`. Sin migraciones. Nada subido ni publicado.
**[demostrado]** = ejecutado. **[leído]** = visto en el código. Cada arreglo tiene su prueba, y la vi fallar antes.

## Qué hace ahora

| Hallazgo | Commit | Prueba |
|---|---|---|
| 1, gasto doble | `bc2e606` | `tests/integration/bank/paper-after-bank-line.test.ts` |
| 18 de cuentas, saldos iniciales | `4b0e6e6` | `tests/integration/bank/opening-balance.test.ts` |
| 2, saldo del primer extracto | `abcf519` | la misma |
| 3, sueldos dobles | `bc9d488` | `tests/integration/payroll/wages-already-paid.test.ts` |
| 4, entradas y salidas infladas | `640365f` | `tests/integration/bank/cash-in-and-out.test.ts` |
| 5, GST con error 500 | `ca86729` | `tests/integration/gst/first-quarters.test.ts` |
| 21, «cuadra» y «no cuadra» | `ef1d456` | la misma |
| 9, trimestre vacío «Lista» | `9d70c0c` | la misma |
| 25, tickets pagados con tu dinero | `05687bd` | `tests/integration/bank/owner-money-papers.test.ts` |
| 24, nota de crédito como deuda | `6ef3204` | `tests/unit/invoices/invoice-text.test.ts` |
| Prueba al azar, traída y ampliada | `1f32b66`, `9be24ef` | `tests/acceptance/random-year.test.ts` |
| Pruebas de navegador | `7b6d5a4` | `tests/e2e/capture/already-paid.spec.ts` |

Las pruebas de integración corren en memoria y en PostgreSQL (PGlite), salvo la del 25, que solo corre en PostgreSQL.

### 1. Gasto doble
- **Causa:** el extracto buscaba el pago que ya había escrito una factura; al revés, nadie miraba.
- **Ahora:** al aprobar con «pagada con esta cuenta», se busca una línea de la misma cuenta, mismo importe y a 5 días como mucho. Si hay una, el papel se une a ella. Si hay varias, pregunta. Si no hay, crea el pago como antes.
- **Factura sin pagar que llega después de su línea:** sí duplicaba el gasto. Si la línea ya tiene categoría, pregunta si es ese pago. Si está sin explicar, no hay doble: se casa en «Por revisar», como siempre.
- **Aprobar en grupo:** nunca une en silencio las dudosas; las deja aparte. **Entrada automática:** las dudosas siguen esperando.
- Usa el casamiento con facturas que ya existía (`purchase_invoice`), no uno nuevo. Al soltar la línea, vuelve a su categoría anterior.

### 18 y 2. Saldo inicial
- **Causa:** había dos orígenes que se sumaban, el de Ajustes no se anotaba al guardarlo y el año siguiente no lo heredaba.
- **Ahora:** un solo saldo por cuenta, anotado al guardarlo y arrastrado al año siguiente. El de un año posterior no se escribe a mano: viene del cierre anterior.
- La confirmación del primer extracto enseña «Empiezas con £4,210.55 el 1 dic», marcado; un toque lo quita. Nunca pisa uno puesto a mano.
- **Si llega un extracto anterior:** el saldo que vino de un extracto pasa a ser el del más antiguo. El puesto a mano no se mueve.

### 3. Sueldos dobles
- **Causa:** la nómina anotaba el gasto sin mirar si el banco ya lo tenía como sueldos.
- **Ahora:** enseña esas líneas y pregunta. Las marcadas quedan como pago de la nómina; con «Ninguno», siguen aparte. Sin respuesta no se anota nada. Anular la nómina las suelta.
- Mira salidas en sueldos desde el día 1 del mes hasta 7 días después de su final o del día de pago.

### 4. Entradas y salidas de dinero
- **Causa:** contaba cada corrección interna y su inverso como dinero movido.
- **Ahora:** coincide con el banco en pantalla, detalle y CSV. Además, con PostgreSQL el informe salía **vacío**; también está arreglado.

### 5. GST
- **Causa del error 500 (la sospecha era cierta):** el trimestre se compara con el anterior, y para 2025 no hay reglas. Ahora se abre sin la comparación. No inventé reglas.
- «Preparar» en Declaraciones dice que la app no tiene los tipos de ese periodo y ofrece el siguiente.
- **«Debes £8.00» en julio–septiembre es correcto si la factura sigue sin pagar:** es el GST de una compra de marzo que se devuelve a los seis meses. La pantalla ahora lo explica. Si la factura sí se pagó, es el punto 2 de b-critica-cuentas, de otra rama.

### 21, 9, 25 y 24
- **21:** si los saldos cuadran, GST, la revisión del mes y el cierre piden marcar el banco como revisado; ya no dicen que no cuadra. El paso sigue.
- **9:** un trimestre sin datos dice «Sin datos», no «Lista».
- **25:** «Dinero que pusiste» incluye los papeles pagados con tu dinero, con enlace. Suma lo mismo que la cuenta del dueño en los libros.
- **24:** la nota de crédito sale como «−£21.00 · A tu favor», fuera de «Sin pagar», y al revisarla no pregunta cómo la pagaste.

## Comprobaciones

- Tipos y lint: limpios **[demostrado]**.
- Unidades, integración, seguridad y cinco libros de aceptación: 3.364 pasan, ninguna falla, 8 se saltan solas **[demostrado]**. Fuera quedaron las de integración de documentos, plataforma, perfil, proyectos y negocios.
- Navegador, puerto 4300: 252 de 252 (movimientos, dinero, GST, nóminas, facturas, captura, puesta en marcha, informes, año, declaraciones y cierre) **[demostrado]**. Lector: 15 de 15 **[demostrado]**.
- Prueba al azar: 61 semillas de 150 pasos en memoria (100–160) y 6 de 60 pasos en PostgreSQL. Ningún fallo **[demostrado]**. Le añadí una operación: papeles que llegan después de su línea. Tras cada paso comprueba debe = haber, banco, proveedores, dueño y GST; al final, informe de beneficio, Movimientos y trimestres.

## Qué no comprobé

- El PDF de entradas y salidas: usa los mismos datos que la pantalla **[leído]**.
- Un PostgreSQL de verdad con dos conexiones a la vez: PGlite tiene una.
- La pantalla de la nota de crédito y la lista de «Dinero que pusiste» en navegador; sus datos sí tienen prueba.
- La unión con las otras ramas.

## Lo que sigue pudiendo duplicar

- Un papel repartido en dos categorías que llega **antes** que su línea: crea dos pagos y el extracto trae uno.
- Una regla que clasifica sola la línea de una factura que espera (punto 11, b-libros).

## Decisiones para el dueño

1. **El lector pone el saldo inicial solo** cuando confirma el primer extracto sin preguntar. ¿Vale, o prefiere que espere?
2. **Cuentas que ya tienen extractos:** no se les propone saldo inicial. Se puede ofrecer aparte.
3. **Cinco días** de margen entre el papel y el banco, el mismo que ya usaba el extracto.
4. **Sueldos de más:** si lo pagado supera el neto de la nómina, el resto sigue como gasto de sueldos.
5. **Lo que ya está doble en producción no se toca.** Un saldo inicial doble se corrige cuando el dueño lo vuelve a guardar. Excepción **[leído]**: en una cuenta que empezó en un año posterior, un saldo guardado que nunca se anotó se anotará con el siguiente movimiento.

### Propuesta: enseñar los posibles dobles (no hecha)
Un aviso en «Por revisar» con parejas de la misma cuenta e importe, a 5 días como mucho: un pago escrito por una factura y una línea del extracto. Dos botones, «Es el mismo» y «Son dos». Lo mismo con sueldos y nóminas. Solo lee; no necesita migración, salvo que se quiera recordar «Son dos».

## Para unir las ramas

- **b-deshacer:** `undo-approval.ts` se niega si la factura tiene una línea unida. Debe dejar pasar la unión que hizo la propia aprobación. Los dos tocamos `approve()`, `PendingInvoices`, `CaptureFlow`, `ReviewClient` y `approve-paper`.
- **b-compras (puntos 1, 8, 9 y 10):** anular o cambiar el pago de una factura unida a su línea depende de su arreglo. Hoy hay que soltar antes la línea. La prueba al azar evita esos caminos con sus interruptores `KNOWN`; al arreglarlos, hay que quitarlos.
- **b-pantallas:** también cambia `CaptureFlow` y `capture.json`.
- En esta copia puse `git config core.safecrlf false` (solo local).

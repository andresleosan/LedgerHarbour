# Relevo: b-deshacer (copia `D:\LedgerHarbour-trabajo\servidor`, e2e puerto 4100)
Parado por orden del dueño el 24-12-2026. Árbol limpio, ningún proceso mío en marcha, nada subido. No hay merge a medias ni parche.

## Hecho
- `mejora-ronda-b` traída sin conflictos.
- `ed51a74` merge de `b-dinero`, cerrado (5 conflictos). Además arregla un choque que git no vio: `gst/GstClient.tsx`, `goTo` pide ahora el botón pulsado.
- `de4e7f2` deshacer y «Corregir» sueltan la línea del banco que unió esa misma aprobación, y vuelve como estaba, con su categoría. La unión se reconoce por el id de su asignación (`beforeApproval.approval.joined`); una hecha después tiene otro id y se sigue negando. Código: `undo-approval.ts` (`leaveJoined`), `correct-invoice.ts`, `payInvoice` y `approve` en `invoice-service.ts`, `payment-lines.ts`.
- En el mismo commit: el resumen de una nota de crédito aprobada escribe el total e impuesto en negativo, como la lista; random-year une las operaciones de las dos ramas y añade deshacer/corregir/volver a aprobar un papel unido.

## A medias
- `c0fd0f5` (wip) solo pruebas de navegador:
  - `tests/e2e/invoices/take-back.spec.ts`: FALLA en el paso nuevo del grupo. La prueba espera «Approve the 3 ready», pero la app ya aparta antes la dudosa («It may already be in your books») y ofrece «Approve the 2 ready». Falta cambiar el texto (botón y diálogo) a 2, quitar el `allowConsoleError(/409/, 1)` de ese paso y la espera de «The bank already has a payment like this one». Los pasos posteriores (nota de crédito, borrar papel) no llegaron a ejecutarse con el cambio.
  - `tests/e2e/capture/already-paid.spec.ts`: ampliada con «Deshacer» y volver a aprobar; se paró sin resultado.

## Siguiente paso
1. Corregir take-back como arriba y pasar las dos: `LH_E2E_FAST_PORT=4100 corepack pnpm test:e2e:fast --servers=2 tests/e2e/invoices/take-back.spec.ts tests/e2e/capture/already-paid.spec.ts`.
2. Pasar todo lo de «Sin pasar», una carpeta tras otra, máximo 3 procesos.
3. Añadir unas líneas de esta entrega al final de `informes\b-deshacer.md` (sin hacer).

## Pruebas
- Pasadas [demostrado]: tipos y lint; `tests/integration/bank/paper-after-bank-line.test.ts` 22/22 en memoria y PGlite (la de deshacer y corregir, vista fallar antes; la de la unión posterior es solo guarda); random-year en memoria, semillas 1-8×60 y 1-12×100. La tanda 200-230×150 se cortó: 21 semillas terminadas sin fallo.
- Sin pasar tras el merge: unidades; integración de invoices, bank (resto), ledger, payroll, gst, reports, security; random-year en PGlite y con muchas semillas; e2e de invoices, capture, movements, money-in-out, payroll, gst, setup; `tests/e2e/reader` con `--servers=1`.
- El cambio de foco de `GstClient.tsx` solo está comprobado con tipos.

## Trampas
- Poner el PATH de `ronda-B.md` en cada orden: sin él usa Node 22 y solo avisa (así corrió el e2e cortado).
- En pruebas con PostgreSQL, importar primero `src/modules/registry`; si no, los avisos a la factura leen otros libros.
- Dentro de la transacción usar el `tenancy` que ella da; el repositorio suelto cuelga PGlite. Orden de cierres: money, bank, invoices, tenancy.
- b-compras toca `voidInvoice`, `changeInvoicePayment` y `ledger-posting`: aquí no se cambiaron más allá del merge.

## Decisiones pendientes
- Ninguna nueva. Si alguien reduce a mano la parte de una unión hecha por la aprobación, conserva el id: «Corregir» la suelta sin preguntar [leído].

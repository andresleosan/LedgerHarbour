# Relevo b-compras (24-12-2026, parado a petición del dueño)
Copia `ronda2`, rama `b-compras`, desde `faafe9c`. Todo confirmado, árbol limpio, **sin subir**. Entorno: `. /d/LedgerHarbour-trabajo/tmp/env-b-compras.sh`. Ningún fallo a medias ni sin empezar: **falta la comprobación final y el informe largo**.

## Fallos (cada uno con prueba vista fallar antes, en `tests/acceptance/purchase-books.test.ts`)
- 1 hecho `225c944` · 3 hecho `19e14bd` · 2 hecho `3505d44` · 9 hecho `d7dbd80` · 8 hecho `992da2c` · 10 hecho `c05948c`
- Extra `ab5c831`: el cierre y las notas del contable listan lo debido el último día, aunque se haya pagado después.
- 5 hecho `fefc51e` · 7 hecho `c84d78f` (repara al abrir Inicio y la revisión mensual; no al arrancar: recorrería todos los negocios en cada arranque) · 16 hecho `364ec5c` · 15 hecho `5c63eed` · 20 hecho `8355798` (solo si ya está pagada desde una cuenta)

## Publicables solos
Los seis primeros, en ese orden: 225c944, 19e14bd, 3505d44, d7dbd80, 992da2c, c05948c. Piden `faafe9c` (trae pruebas que tocan). **Antes les falta:** e2e de invoices, money-in-out, gst, capture y reader, y correr la batería parados en c05948c: las pruebas se han pasado según avanzaba la rama, no en ese punto exacto tras terminar.

## Datos que ya existen
- 1: lo que se debe a proveedores cambia al publicar (baja a lo real). 2: cambia la casilla 7 de trimestres con devolución a los seis meses, también al mirar los ya presentados. 15: cambia el GST de quien use criterio de caja. ab5c831: cambian listas de impagadas del cierre.
- 7: al abrir Inicio entra lo que faltaba en los libros: **pueden cambiar banco y beneficio mostrados**. Hasta 200 por apertura; nunca en periodo cerrado.
- 3, 8, 9, 10, 5, 20: los apuntes ya hechos se quedan igual. Encontrarlos: `relevo/b-compras-consultas.sql` (solo lectura, probadas en PGlite). El 10 no anulado se arregla volviendo a marcar la factura «sin pagar» [demostrado]; el 9 ya anulado no tiene arreglo desde la app.
- 3: de 132 lecturas del corpus, ninguna que hoy entra sola pasa a esperar [demostrado].

## Pruebas
- Pasadas: tsc y lint tras 20; purchase-books 20 en memoria; en PGlite 18 (sin las de 15 y 20); al azar en memoria 1-40 × 100 tras el 7 y 1-20 × 100 tras el 16 (no tras 15 ni 20); tests/performance/screens/queries tras el 7.
- **Sin terminar (paradas a medias, sin resultado):** al azar 100-220 × 150 en memoria y 1-8 × 80 en PGlite; unidades+integración de todos los módulos con la rama completa. **Sin lanzar:** aceptación completa tras 16-20 y todos los e2e.
- Sin comprobar: el turno de 16 con dos conexiones reales (PGlite tiene una); el botón nuevo «Quitar el pago del banco» en el navegador.

## Siguiente paso
1. Esas pruebas, con 3 procesos; e2e `LH_E2E_FAST_PORT=4400 … --servers=2`, `reader` con 1. 2. Escribir `informes/b-compras.md`. 3. Mirar `tests/e2e/experience/home-functions.spec.ts:202`: su comentario ya no vale.

## Trampas
- `vi.mock` de repository-factory: dos `import()` a la vez desde el mismo archivo dan el módulo sin simular (base vacía). Las comprobaciones de `/monthly` en pruebas pueden mirar un negocio vacío.
- `sales/*` cambia mucho de sangría en 364ec5c: choque probable con b-libros. ReviewClient: con b-deshacer. Orden de bloqueos: dinero, facturas, y dentro `settling`.

## Decisiones del dueño
- B: fecha de una factura tardía. Moneda extranjera sin pagar (cuenta €100 como £100), pagada con dinero propio o casada con una línea del banco. Factura en libras pagada por otro importe: el resto queda debido. En qué casilla va una compra inglesa.
- Hallazgos sin tocar: proveedor aprendido sin GST, el lector ya no reclama aunque el papel lo lleve; el resto de una factura pagada en parte por el banco no se puede anotar en efectivo.

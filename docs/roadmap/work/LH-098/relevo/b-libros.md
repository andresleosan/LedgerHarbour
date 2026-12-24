# Relevo b-libros

Copia `D:\LedgerHarbour-trabajo\banco`, rama `b-libros`, último commit `b06b734`, árbol limpio. Sin subir. Informe completo: `informes\b-libros.md`.

## Estado: los 14 fallos hechos, nada a medias
- 11 `43f9b5a` (y parte en `4e59000`) · 12 `fabce6d` · 13 `d9dad23` · 4 `4e59000` · 6 `47155e4` · 17 `3f0f1dd` · 21 `c127624`
- 22 `4b4eab2` · 23 `c61fa1d` · 19 `d1504a5` · 24 `720cc11` · 26 `2a03414` · 25 (solo anular) `808afbd` · 27 `da38ba5` (repetir) y `cd45916` (extracto en otra cuenta)
- E2E de las pantallas nuevas: `b06b734`. No hechos a propósito: 14 (decisión E) y 18 (b-dinero).

## Datos que ya existen
Nada se corrige solo. Al publicar saldrán en «Por revisar»: líneas casadas en parte (26), trimestres presentados con apuntes posteriores (6) y apuntes sin GST de quien se registró tarde (21). Cómo encontrar lo ya mal: tabla del informe.

## Siguiente paso
1. Pasar `tests/acceptance`, `tests/security` y `tests/integration` (se cortó la pasada final).
2. Mejora pequeña del 21, sin empezar: en `src/modules/gst/missing-gst.ts`, saltar las entradas con `entry.createdAt` posterior a la respuesta (`createdAt` del dato). Lo anotado después sin GST es a propósito y ahora puede salir en el aviso.
3. Pasar `books-guards.test.ts` en PostgreSQL: cambiar por un momento `createWorld("memory", …)` por `"postgres"` en `tests/acceptance/guard-lab.ts`.
4. Unir con las otras ramas.

## Pruebas
- Pasadas: tipos, lint, `tests/unit` (2.243), e2e de movements, gst, payroll, money-in-out, sales, filings, yearend y settings. Integración de accounting, bank, ledger, sales, payroll, yearend y filings, por partes durante el trabajo.
- Sin pasar: lo de los pasos 1 y 3; el aviso de extracto repetido por PDF. Ningún fallo conocido.

## Trampas
- Entorno: `. /d/LedgerHarbour-trabajo/tmp/env-banco.sh` (3 procesos, puerto 4600). Para ver una prueba fallar sin el arreglo: `tmp/red.sh "<nombre>"`, solo con cambios sin guardar en `src`.
- `money.transaction` no se puede anidar en memoria; `bank.transaction` sí. Orden: money, luego bank.
- El lector instalado solo conoce sus tipos de opción: GST y préstamo le llegan como `category` con id `gst` y `loan_in`.
- Los registros no se borran (`retention-scan.test.ts`): por eso el activo anulado se da de baja en vez de borrarse.
- `random-year.ts` cambió en `d1504a5` (GST de las devoluciones): puede chocar con la rama que quita sus interruptores. También `review.ts`, `statement-import-service.ts` y los textos `es.json`/`en.json`.

## Decisiones pendientes
- A–G, sin tomar.
- 19: el GST devuelto se reparte según lo cobrado con tarjeta en los tres meses anteriores. Que lo confirme el contable.
- 26: ¿un sitio propio para lo que un cliente paga de más? Hoy espera otra factura o una categoría.

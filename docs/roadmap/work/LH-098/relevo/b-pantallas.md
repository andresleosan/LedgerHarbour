# Relevo · b-pantallas

Copia `D:\LedgerHarbour-trabajo\formularios`, rama `b-pantallas` (desde `fe93624`), todo en commits, sin subir. Puerto e2e 4500.
Detalle en `informes\b-pantallas.md`; capturas en `informes\capturas-b-pantallas\`.

## Hallazgos: los 14 hechos
- 10 `a04defb` · 8 `bb501b6` · 12 `73d2fea` · 13 `2ef71dd` · 16 `b1f0a32` `161467c` · 7 `bc9335d` · 11 `2922035`
- 18 `dad051a` · 15 `12b9a67` · 17 `f762f79` `8f51605` · 20 `513e4c8` · 23 `33e7baf` · 22 `6ec3a01` · 19 `e2bb256` `bc9335d`
- Retoques tras mirar las pantallas: `75793cf` y los commits posteriores.
- A medias: nada. Sin empezar: nada.
- No hecho a propósito: elegir mes en la descarga (19), categorías en el idioma de la pantalla y otras hojas de Declaraciones en español (16).

## Siguiente paso
1. En la copia: `tsc --noEmit`, `lint` y `test:fast tests/unit tests/integration/{invoices,sales,documents,experience,accounting,filings}`. Es la pasada final que no llegó a correr.
2. Si pasa, unir `b-pantallas` con las otras ramas de la ronda B y repetir las e2e juntas.

## Pruebas
- Pasan: 1387 unidades; las nueve carpetas e2e pedidas; las vecinas; `reader`. Lo que falló se corrigió y se repitió por separado.
- Sin pasar: integración fuera de `experience` e `invoice-auto-accept`, y cualquier pasada completa sobre el último commit.

## Trampas
- La redirección de idioma (`src/middleware.ts`) usa `x-forwarded-host/proto`: `nextUrl` da el host interno. Probar tras el proxy real antes de publicar.
- Con sesión abierta `/` ya no enseña la portada.
- Aceptar una propuesta deja dos apuntes; Actividad enseña uno. Las pruebas que cuenten apuntes lo notan.
- Si el servidor de memoria se reinicia, hay que vaciar `localStorage`: Subir se queda en «Leyendo…» con el extracto viejo.
- `messages/*/sales.json` se edita como texto: reescribirlo entero cambia su formato.
- Posibles choques al unir: `CaptureFlow.tsx`, `documents/page.tsx`, `review.ts`, `messages/*`.

## Decisiones pendientes del dueño
- 18: el pago exacto de una única factura entra en «seguras» aunque pase de £1,000. ¿Vale?
- 16: cookie nueva `lh-language`, solo al elegir idioma. ¿Hay que citarla en el aviso de privacidad?

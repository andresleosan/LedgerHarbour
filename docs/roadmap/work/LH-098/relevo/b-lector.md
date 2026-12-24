# Relevo — lector local (copia `lector`, rama `b-lector`, desde `fe93624`)
Parado el 24-12-2026 a las 11:21 por orden del dueño. Último commit `7cc8d73`, árbol limpio, nada subido. Ningún proceso mío vivo; tarjeta libre. Encargo y reglas: `informes/ronda-B.md`.

## Hecho (20 commits, `git log fe93624..b-lector`)
- **Tres papeles**: al papel que no es factura y quedó sin número ni fecha se le preguntan aparte (`askApart`, `worker/src/pipelines/read.ts`); pago del extracto de proveedor por palabras y líneas negativas (`paper.ts`); lo que nadie lee en foto borrosa lleva aviso.
- **GST impreso que nadie lee**: se toma del texto del PDF si los importes lo prueban; si no, con aviso (`taxPrinted`).
- **Híbrido**: la foto la copia siempre el modelo principal; como mucho un cambio de modelo por tanda, no por foto (`read-twice.ts`, `batch.ts`).
- **20 líneas / hojas que faltan**: siempre `too_many_lines` y no entra sola. **Dos tickets en una foto**: `several_invoices`.
- **PDF**: los rótulos impresos desmienten número, fecha, vencimiento, nº GST, cliente por proveedor y líneas (`printed.ts`). Importes de línea a la app sin «£» ni comas. Papeles inventados nuevos: `src/fixtures/varied.ts`.

## Medido (resultados en `informes/lector-b/`, órdenes y scripts en `herramientas/`)
- **Modelos reales, código final** (`b-final` = `a7294ea`; lo posterior solo toca pruebas): 25 de 59 `blind-*`, 1 pasada (`blind.json`): 2 entran solas, 0 mal; 2 valores mal sin aviso (cantidades de un ticket que espera); 18 bien, 4 de ellas con aviso.
- **Modelos reales, código intermedio** (`65959e2`, pregunta ya descartada): 41 del banco, 1 pasada (`d1.json`): 0 mal sin aviso (antes 15 en 3 pasadas), 18 solas (antes 19 por pasada).
- **Sin modelos** (respuestas viejas repetidas, `a7294ea`): banco 132 lecturas, mal sin aviso 15 → 9 (las 9 del albarán, que no tiene grabada la pregunta nueva), solas 57 → 57, 0 mal, avisos 282 → 282. `new-*`: avisos 47 → 29.
- **Auditoría sin modelos** (`275874c`; los dos lectores con el mismo error, 4.381 casos en PDF): entrarían solas mal 210 → 106; 81 de las 106 son el proveedor cambiado por otro texto del papel.
- `npm run check` en `a7294ea`: 722 de 723; la que falló se arregló en `faee047` y pasa suelta. Falta repetirlo entero.

## Falta medir (nada de esto está demostrado aún con el código final)
`blind-*` ×2 y su «antes»; `late-*` (14) antes y después; `new-*` ×2; **banco completo 54 ×3**; híbrido con modelos reales y respondedor simulado, viejo y nuevo, y cambios de modelo por tanda. Cambios entre repeticiones: sin comprobar.

## Siguiente paso
1. `D:/LedgerHarbour-trabajo/tmp/b-lector/cola2.sh > cola2.log` en segundo plano: lo mide todo en orden (4-5 h, suelta la tarjeta cada 7 min). Empieza `blind` de cero y pisa `blind.json` (hay copia en `informes/lector-b/`).
2. `cp corpus2/*.truth.json corpus/`; `python tabla2.py lector-banco/despues.json,antes.json,antes-blind.json,antes-late.json banco.json,new.json,blind.json,late.json` y `python ver2.py blind.json`.
3. En `worker/`: `npm run check`. Escribir `informes/b-lector.md` (ahora solo tiene la cabecera), separando `new-*` (usados para arreglar) de `blind-*` y `late-*`. Borrar `worker/dist/b-*.mjs`.
- Opcional, a medias: `prueba4.ts` (`dist/b-prueba4.mjs qwen|muse cuenta <docs>`), pedir la cuenta del cliente en casilla aparte para que no salga como número de un extracto (dudas de más en `blind-statement-plain`). No llegó a ejecutarse.

## Trampas
- No cambiar la pregunta de la factura: nombrar otros papeles en ella hizo que los dos modelos tomaran el saldo anterior por total. `repite.sh` necesita rutas absolutas. `b-antes` ya está compilado: no recompilarlo.
- `test/sandbox.test.ts` pasa de 5 s con el PC cargado; suelta, pasa. Corregí una verdad de `blind-final-notice` (sí imprime vencimiento) tras ver su lectura.

## Decisiones del dueño
- [demostrado, `settleLines`] Con el GST solo en los totales, la app deja la factura en revisión aunque el lector la dé por buena. ¿Repartirlo entre las líneas?
- [demostrado] La app deja vacío un total negativo (nota de crédito). Subir el tope de 20 líneas, o un texto propio para «faltan hojas», pide cambiar contrato y app.

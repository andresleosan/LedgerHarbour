# LH-098 · Segunda ronda: relevo

**Parado el 24-12-2026 a las 11:22 por orden del dueño, a mitad de trabajo.** Pidió que la próxima sesión, al escribir `/avanzar`, siga exactamente desde aquí y lo haga todo. Este archivo manda; el detalle de cada rama está en `relevo/` y los informes en `informes/`.

## Cómo está todo

- **Publicado:** `main` = producción = `fe93624` desde el 24-dic a las 09:15. El lector del PC del dueño es el de ese mismo commit (09:16), con la espera máxima en 180 s. **Está en pausa** desde el 22-dic: la puso el dueño y no se quita sin que lo pida.
- **Esta ronda:** nada publicado ni instalado. No queda ningún proceso en marcha.
- **Cómo volver atrás:** `D:\LedgerHarbour-trabajo\PUBLICAR-Y-VOLVER.md`. Copia de antes de todo: `D:\LedgerHarbour-copias\2026-12-23-antes-auditoria`.

| Rama | Copia en `D:\LedgerHarbour-trabajo\` | Último | Qué lleva | Estado |
|---|---|---|---|---|
| `mejora-ronda-b` | `union` | este commit | Unión: `b-accesible` y la primera entrega de `b-deshacer` | 2.809 pruebas bien, tipos y lint limpios |
| `b-accesible` | `interfaz` | `acf7481` | Lector de pantalla, teclado, letra grande, código para Safari | Terminada y unida |
| `b-dinero` | `revision-ui` | `7b6d5a4` | Gasto doble, saldo inicial, sueldos dobles, entradas y salidas, GST 2025 | Terminada; ya dentro de `b-deshacer` |
| `b-deshacer` | `servidor` | `c0fd0f5` | Deshacer, corregir y borrar papeles, con `mejora-ronda-b` y `b-dinero` unidas | Falta una prueba y la pasada tras la unión |
| `b-compras` | `ronda2` | `8355798` | 11 fallos de compras, pagos y GST; **los urgentes** | Hecha; faltan pruebas e informe |
| `b-libros` | `banco` | `b06b734` | 14 fallos de extractos, ventas, nóminas y cierres | Hecha; falta la pasada final |
| `b-pantallas` | `formularios` | `0a78e2c` | 14 hallazgos de pantallas que confunden | Hecha; falta la pasada final |
| `b-lector` | `lector` | `7cc8d73` | Papeles que aún se leían mal | Hecha; falta medir (4-5 h de tarjeta) |

En GitHub están las mismas ramas. Son temporales: se borran al cerrar la ronda. Subirlas no publica nada; **solo `main` publica**.

## Siguiente paso, en este orden

1. **Comprobar el punto de partida:** `git fetch`; `origin/main` sigue en `fe93624`; las copias, limpias y en su rama; ningún proceso nuestro vivo; el uso semanal (`python D:\LedgerHarbour-trabajo\herramientas\uso.py`).
2. **A la vez, un ayudante por copia,** cada uno con su `relevo/<rama>.md` y `informes/ronda-B.md`:
   - `b-compras`: primero la batería y los e2e parados en `c05948c` (en una rama `urgente-cuentas` creada ahí). Son los seis arreglos urgentes. Después, lo que falta de la rama entera y su informe.
   - `b-deshacer`: arreglar `take-back.spec.ts` (espera 3 y la app ofrece 2) y pasar todo lo «sin pasar».
   - `b-libros`: pasada final, el filtro de `missing-gst.ts` y `books-guards` en PostgreSQL de pruebas.
   - `b-pantallas`: pasada final.
   - `b-lector`: `tmp/b-lector/cola2.sh` en segundo plano, con el lector del dueño en pausa o cediéndole la tarjeta; luego `npm run check` y su informe.
3. **En cuanto `urgente-cuentas` esté verde, pedir al dueño permiso para publicarla sola.** Se lo prometí. Decirle antes qué cifras cambiarán: lo que se debe a proveedores y la casilla 7 del GST.
4. **Unir en `mejora-ronda-b`**, en este orden: `b-deshacer` → `b-compras` → `b-libros` → `b-pantallas` → `b-lector`. Tipos, lint y pruebas de lo tocado tras cada una. Choques esperados: `CaptureFlow`, `ReviewClient`, `PendingInvoices`, `invoice-service.ts`, `review.ts`, `statement-import-service.ts`, `documents/page.tsx`, `sales/*` (sangrías), `messages/*` y `tests/acceptance/random-year.ts`.
   - Al juntar `b-compras` con lo demás, quitar los interruptores de `KNOWN` ya arreglados. Con todo unido, la prueba al azar pasa sin ninguno salvo lo que espere una decisión.
   - `b-deshacer` cierra por su lado el fallo 10 y `b-compras` en `ledger-posting.ts`: comprobar que conviven.
   - `b-compras` cambia `voidInvoice`: comprobar «Corregir», «Deshacer» y anular con una línea unida por la propia aprobación.
5. **Revisión independiente** de la unión, con ayudantes que no hayan escrito nada de ella: uno repite el mes entero de la cafetería (`informes/b-critica-duenio.md`) y otro vuelve a atacar las cuentas. Arreglar lo que salga.
6. **Todas las pruebas** sobre la unión: tipos, lint, `test:fast` entero, e2e de todas las carpetas (`tests/e2e/reader/` sola y con `--servers=1`), build de producción, `npm run check` del lector y semillas largas de la prueba al azar, también en PostgreSQL de pruebas.
7. **Informe al dueño** (español, corto, sin tecnicismos): qué cambia, qué cifras suyas cambiarán, qué no se comprobó y la lista de decisiones. **Pedir permiso** para publicar y, después, para cambiar el lector.
8. Tras publicar: comprobar producción, cerrar la ficha LH-098 y borrar las ramas temporales de GitHub.

## Lo que el dueño ha autorizado, y lo que no

- **Sí** (24-dic): seguir y terminar esta ronda en copias aparte, con ayudantes Opus 5.6 en distintos esfuerzos, sin pasar del 70 % del límite semanal (iba por un 40 % estimado al parar).
- **No, hasta que diga que sí:** subir nada a `main`, publicar, instalar otro lector, quitar la pausa del suyo, migraciones reales, tocar datos de producción. El «sí» del 24-dic era para `fe93624` y ya se gastó.
- **Sin respuesta todavía:** descargar `webkit-win64.zip` (62 MB) de `cdn.playwright.dev` para probar con el motor de Safari. No descargar sin su «sí». Con él: `corepack pnpm exec playwright install webkit` y `LH_E2E_FAST_PORT=4200 corepack pnpm test:e2e:webkit`.
- Reglas fijas: commits como Luis Manuel, sin línea de coautoría de Claude; repositorio público, solo datos inventados; ni Codex ni producción para probar.

## Pendiente de que lo mire él

- Entrar con Google en la app publicada, quitar la pausa del lector y subir un papel. Nadie ha comprobado aún la entrada con Google, ni el lector nuevo con Codex.
- Ya avisado: no presentar el GST con las cifras de la app hasta publicar los arreglos; no anular ni cambiar el pago de facturas ya unidas al banco; subir los tickets antes que el extracto.

## Decisiones que son suyas (reunirlas en una lista corta al final)

**Con su contable**
- A. ¿Presentar el GST cierra el trimestre? · B. ¿Con qué fecha entra una factura tardía de un periodo cerrado? · C. ¿Reclamar GST de una línea del banco sin factura? · D. ¿«Cerrar el año» en Movimientos debe cerrar los libros? · E. Regla al cambiar el criterio de GST · F. Cómo anotar la venta de un activo · G. Devolución de GST a los seis meses también en los libros.
- Facturas en otra moneda sin pagar; casilla de una compra inglesa; reparto del GST en devoluciones con tarjeta.

**Suyas**
- ¿Preguntar en el alta desde qué mes se lleva el negocio y no reclamar nada anterior? (preguntada, sin respuesta)
- ¿Avisar de los posibles repetidos que ya haya, con «Es el mismo» y «Son dos»?
- ¿Puede el lector poner solo el saldo inicial al confirmar el primer extracto? ¿Ofrecerlo a cuentas que ya tienen extractos?
- ¿Destruir de verdad un papel privado subido por error? Hoy se oculta y se guarda diez años, como dicen las condiciones.
- ¿El pago exacto de una única factura cuenta como seguro aunque pase de £1.000?
- ¿Dónde va lo que un cliente paga de más? ¿Citar la cookie del idioma en el aviso de privacidad?
- GST solo en los totales: ¿repartirlo entre las líneas? ¿Subir el tope de 20 líneas?
- De la primera ronda, sin respuesta: categorías estándar con el primer papel; nóminas guardadas como «otro papel» visibles para el contable; ¿puede corregir el contable?; ¿soltar la tarjeta gráfica cuando no hay papeles?

## Entorno

- Órdenes de la app: `. /d/LedgerHarbour-trabajo/tmp/env-union.sh` (Node 26, carpeta temporal en `D:`); cada copia tiene su puerto en `informes/ronda-B.md`. Lector: Node 24 de `~/LedgerHarbour-Models`.
- No lanzar dos e2e a la vez en la misma copia. Con varios ayudantes, 3 procesos de prueba cada uno.
- No borrar las copias a la ligera: en Windows, borrar un `node_modules` enlazado puede llevarse lo de otra.
- No unir nunca la rama local `prueba-real` (copia `velocidad`).
- Capturas, sondas y medidas del lector están solo en el PC: `D:\LedgerHarbour-trabajo\informes\`.

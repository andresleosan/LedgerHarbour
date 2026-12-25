# Volver atrás: deshacer, corregir y borrar un papel (rama `b-deshacer`, 24-12-2026)

Desde `fe93624`, once commits. Nada subido ni publicado. **Sin migraciones.** Datos inventados.
**[demostrado]** = ejecutado. **[leído]** = solo del código.

## Qué hace

1. **Deshacer una aprobación.** El aviso «Aprobada» trae «Deshacer» 12 segundos: en la lista, en grupo y desde la página. La factura vuelve a «Por revisar» como estaba antes del toque: datos, dudas del lector, categoría, pago y apuntes, y lo que el proveedor aprendió solo de ella. El foco va a la fila que vuelve.
2. **Corregir una aprobada, cuando sea.** Botón «Corregir» en su página. Sale de las cuentas con su pago, vuelve a revisión con sus datos y su papel, y se aprueba otra vez. Es siempre la misma factura, así que no pueden quedar dos. El pago anterior sale propuesto.
3. **Un papel anulado o descartado ya no es un callejón.** Al subirlo otra vez dice «La habías anulado» y ofrece «Revisarla de nuevo». Su página también tiene el botón.
4. **La página de una aprobada** enseña unas líneas, no el formulario apagado.
5. **Borrar este papel.** En Documentos (también en «Otros documentos») y en el menú de la fila de «Subir». Pregunta antes. Si sostiene algo en los libros, no borra y dice qué. El mismo archivo se puede volver a subir. Si se estaba leyendo, se cancela, y un resultado tardío no lo resucita.

## Cómo se decidió cada límite

| Límite | Decisión |
|---|---|
| Plazo de deshacer | 2 minutos, contados en el servidor. El aviso dura 12 s (más si se señala) y el de un grupo sale al acabar la última: la primera ya lleva un rato aprobada |
| Qué aprobación se deshace | La petición lleva la hora exacta de esa aprobación. Repetirla no hace nada; una tardía nunca deshace la segunda |
| Deshacer se niega | Pago casado con el banco, extracto importado después que dio ese pago por suyo, periodo cerrado o presentado, cualquier cambio posterior, o si dio de alta un bien. Lo dice y lleva a la factura |
| Corregir se niega | Periodo cerrado (reabrirlo) o presentado (apunte de corrección). Con una línea del banco unida ofrece «Soltar la línea y corregir»: la línea vuelve a «Por revisar» |
| Borrar se niega | Factura aprobada, anulada o que estuvo en las cuentas; extracto importado; préstamo; reparto; declaración; cierre de año; cualquier apunte vivo. Una nómina no guarda ningún papel, así que nada la une a uno **[leído]** |
| Rastro | `invoice_approval_undone`, `invoice_reopened` y `document_removed`, visibles en Actividad |

**El archivo borrado no se destruye.** Lo impiden las condiciones de uso (§5, diez años), la regla CTL-4 con su prueba y los permisos de la base de datos. Sale de todas las listas y nadie puede abrirlo; la pregunta lo dice.

**Cambio en código compartido:** unir una línea del banco (`bank/allocations.ts`) espera ahora su turno con las aprobaciones, para que no se cruce con un «Deshacer».

## Los fallos 5, 9 y 10 de la crítica de cuentas

- **10 (pago anterior a la factura): lo heredaba** **[demostrado]**. Mis pruebas y la del año al azar fallaron por ello. Está cerrado en mis dos caminos sin tocar la búsqueda de `ledger-posting.ts`. No necesito el arreglo de `b-compras`, y los dos conviven **[leído]**.
- **9 (línea unida a la anulada): no lo repito.** Deshacer se niega; corregir suelta la línea.
- **5 (periodo cerrado): los dos caminos se niegan.** Aprobar dentro de un mes cerrado sigue fallando; es de `b-compras`.
- **Al juntar:** en `ledger-posting.ts` solo añado un `case`. `random-year` viene por cherry-pick de `faafe9c` y lleva tres operaciones mías: deshacer, corregir y aprobar otra vez.

## Pruebas [demostrado]

- Tipos y lint: limpios.
- Unidades: 2.243 pasan. Integración de facturas, documentos, worker, libros, banco, compras e inicio, más seguridad: 747 pasan, 1 omitida. Después de estas dos tandas solo cambiaron el resumen de la factura y pruebas de navegador.
- Nuevas, en memoria y en PostgreSQL de pruebas (PGlite): `undo-approval`, `correct-invoice`, `remove-paper`.
- Año al azar con mis operaciones: 8 semillas × 60 pasos y 31 × 150 en memoria; 4 × 60 en PostgreSQL de pruebas.
- Quitando a propósito las comprobaciones del banco, del resultado tardío y de volver a subir un extracto borrado, las pruebas fallan.
- Navegador: 268 pasan (invoices, capture, documents, experience, money-in-out, year y critical-path), con `take-back.spec.ts` nueva a 390 px: sin desbordes, 44 px y foco.
- Navegador, lector (`--servers=1`): 14 de 15 en la tanda completa. La que falló buscaba el formulario apagado; la corregí y pasa sola. No repetí la tanda entera.
- Cambié lo que esperaban cinco pruebas de navegador (`coding`, `review`, `functions-review`, `receipt-ready`, `auto-accept`): pedían el formulario apagado que este encargo quita.

## Qué no comprobé

- Un PostgreSQL de verdad con dos conexiones a la vez: PGlite tiene una sola. Los cruces se probaron lanzando peticiones juntas.
- En navegador: «Soltar la línea y corregir», los avisos de periodo cerrado o presentado, «Deshacer» desde la página de la factura y borrar desde «Subir» o desde «Otros documentos». Los servicios sí están probados; las pantallas en español no las miré.
- Huecos pequeños que quedan **[leído]**: presentar el GST, o unir el papel a un préstamo o a una declaración, en el mismo instante que se deshace o se borra.
- Una nota de crédito de compra no guarda de qué factura viene, así que no puede frenar un «Deshacer».
- Si se volviera a una versión anterior de la app, los papeles borrados reaparecerían en las listas con el archivo roto.

## Decisiones para el dueño

1. **¿Destruir de verdad un papel privado subido por error?** Hoy se oculta y se guarda diez años. Destruirlo pide cambiar las condiciones, la regla CTL-4 y un permiso de la base de datos.
2. **Corregir una factura que dio de alta un bien.** El bien no se corrige solo; al corregir se avisa. Anular tampoco lo quita.
3. **Corregir una factura cuyo pago ya salió en un extracto.** Se permite, como anular. Mientras se corrige, ese pago falta en el banco; si luego se aprueba como «sin pagar», seguirá faltando.
4. **Anular ya no es definitivo.** Cambié el texto: decía «No se puede deshacer» y ahora se puede revisar de nuevo.

---

# Entrega del 24/25-12-2026: con `b-dinero` y `mejora-ronda-b` unidas dentro

Seguí en la VPS desde `c0fd0f5`. Sin migraciones, nada subido.

## Qué cambia al unir `b-dinero`

Si la aprobación unió la factura a una línea del banco, «Deshacer» y «Corregir» sueltan esa línea, que vuelve como estaba y con su categoría. Una línea unida después por alguien se sigue negando (`de4e7f2`).

## Fallos encontrados y arreglados (cada uno visto fallar antes)

| Fallo | Commit | Prueba |
|---|---|---|
| **Pago doble.** Una factura unida a su línea, deshecha o corregida, y aprobada con otro total u otra fecha: la línea ya no encajaba y se escribía un segundo pago al lado. Ahora pregunta «¿Es este su pago?» y enseña la línea | `1ee500c` | `paper-after-bank-line.test.ts`, `random-year`, `already-paid.spec.ts` |
| **Libros sin mover.** Si alguien había reducido a mano la parte de la línea y su mes ya estaba cerrado, «Corregir» la soltaba igual. Ahora se niega por periodo cerrado | `1ee500c` | `paper-after-bank-line.test.ts` |
| **«Pagada» que volvía como «sin pagar».** Tras «Deshacer» en la página del papel se perdía la respuesta del pago; un toque en «Aprobar» la metía como no pagada, sin avisar | `b1156a8` | `already-paid.spec.ts` |
| Al corregir, una respuesta vieja guardada en la pestaña tapaba cómo se pagó de verdad | `b1156a8` | `already-paid.spec.ts` |
| GST: al entrar en un periodo sin tipos, el teclado se quedaba sin foco | `098c339` | `gst-ui.spec.ts` |

- `take-back.spec.ts`: apartar la dudosa es lo que la app debe hacer. El servidor la marca (`paper_payment_filed`), la lista la aparta y una prueba de unidad lo fija. Los pasos de la nota de crédito y de borrar el papel pasan; solo hubo que corregir la prueba.
- El cambio de foco de `GstClient.tsx` está comprobado en el navegador: tras pasar de periodo, el foco vuelve a la flecha pulsada.
- La prueba al azar comprueba ahora que se pregunta por la línea. Con el código anterior falla en 6 de 20 semillas.

## Pruebas de esta entrega [demostrado]

- Tipos y lint: limpios.
- Unidades: 2.246 pasan.
- Integración: facturas y documentos 316, banco 41, libros, nóminas y GST 113. Seguridad (con sus pruebas de informes): 249. Ninguna falla ni se omite. No hay carpeta de integración de informes; lo suyo está en unidades, seguridad y banco.
- Prueba al azar en memoria: semillas 1-20 × 120 pasos y 200-260 × 150. En PostgreSQL de pruebas (PGlite): 1-8 × 60 y 9-16 × 100. Sin fallos.
- Navegador: facturas y captura 21, repetidas al final; movimientos, dinero, nóminas, GST y puesta en marcha 195; lector solo 15. Todas pasan.

## Qué no comprobé

- Integración de compras, worker, ventas, inicio y cierre de año tras la unión; tampoco los demás libros de aceptación.
- Dos conexiones a la vez en un PostgreSQL de verdad.
- En navegador: «Soltar la línea y corregir» y los avisos de periodo cerrado o presentado.

## Huecos que quedan [leído]

- Si la factura escribió su propio pago y un extracto posterior lo dio por suyo, corregirla con otro total cambia ese pago: el banco dirá un importe y los libros otro. Es la decisión 3, también para el importe.
- Si al volver a aprobar se elige una línea de otro importe que el total, la diferencia queda en la cuenta del proveedor y no sale en «Sin pagar». Ya pasaba al escribir a mano un pago distinto del total.
- En Documentos, una nota de crédito sale en positivo; en Facturas, en negativo. Solo es la pantalla.

## Para unir

Simulado sin tocar nada, el 24-12 por la noche. Con `mejora-ronda-b` y `b-lector`, ningún choque.

- **`b-compras`**: `ReviewClient.tsx`, `allocations.ts`, `gst/return.ts`, `invoice-payment-service.ts`, `invoice-service.ts` y `random-year`. Tres cosas que git no resuelve:
  1. Su anular suelta la línea. Al unir tiene que guardar también `leftLine` (la línea que la pagaba entera), como hace `correct-invoice.ts`. Si no, «anular, revisar de nuevo y aprobar con otro total» vuelve a dejar un pago doble.
  2. Los repartos del banco piden turno con `settling`. Deshacer, corregir y aprobar deben usarlo también al soltar o unir la línea.
  3. `changeInvoicePayment`: allí se niega si una línea ya pagó la factura; aquí busca la línea y la une. Hacen falta las dos: primero negarse, después buscar.
- **`urgente-cuentas`**: `ReviewClient.tsx`, `invoice-payment-service.ts`, `invoice-service.ts` y `random-year`.
- **`b-libros`**: `random-year`, `LinePanel.tsx` y cinco archivos que aquí llegan con `b-dinero` (extracto y nóminas).
- **`b-pantallas`**: estilos, `paper-text.ts`, `invoice-review-service.ts` y `CategoryPicker.tsx`.

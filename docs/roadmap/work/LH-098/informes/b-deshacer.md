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

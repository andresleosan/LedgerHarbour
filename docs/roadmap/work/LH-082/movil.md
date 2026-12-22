# LH-082 · Interfaz móvil: capturar, leer y revisar documentos

Estado: especificación del 20-dic-2026, pendiente de aprobación del dueño del producto. No cambia código. Construye sobre el rediseño móvil de LH-060 (barra de pestañas abajo, tokens de `src/ui/styles/tokens.css`, primitivas de `src/ui/primitives/`) y sobre la cola del lector local de [diseno.md](diseno.md) y [plan.md](plan.md).

Alcance de esta tanda: **factura**, **ticket** (recibo de caja o tarjeta) y **extracto bancario**. El patrón (guía de campos + revisión campo a campo + entrada guiada) queda preparado para préstamos, nóminas y demás papeles que hoy solo se guardan.

Todos los ejemplos de esta página son inventados («Papelería Ejemplo Ltd», «FAC-00123», 84,00 £).

---

## 1. Hallazgos de la investigación

Cada punto: qué dice la fuente (resumido) → qué decidimos.

1. **Una cosa por pantalla cuando se pregunta.** GOV.UK pide una pregunta por página, con la pregunta como título, enlace «Atrás» arriba y botón «Continuar» (no «Siguiente»). Fuente: https://design-system.service.gov.uk/patterns/question-pages/ → La **entrada manual guiada** es un dato por pantalla, con la pregunta como `h1`, «Atrás» y «Continuar». La **revisión** de una lectura no: ahí todos los campos ya tienen valor y una lista es más rápida (ver punto 9).
2. **Pista corta, sin enlaces, sin punto final.** GOV.UK: la pista de un campo es una frase breve; nada de enlaces ni explicaciones largas porque el lector de pantalla las lee enteras. Misma fuente → La línea «Suele estar arriba a la derecha» es la pista; la ilustración y el detalle van en un desplegable aparte, no en la pista.
3. **Desplegable de ayuda solo para quien la necesita.** GOV.UK «Details»: para información que solo algunos usuarios necesitan y que no debe estorbar al resto. Fuente: https://design-system.service.gov.uk/components/details/ → «¿Dónde lo encuentro?» es un `<details>` cerrado por defecto bajo cada pregunta, con la ilustración esquemática dentro.
4. **Revisar antes de enviar.** GOV.UK «Check answers»: una página de resumen antes de confirmar, con «Cambiar» junto a cada respuesta; tras cambiar, se vuelve al resumen sin repetir todo; lo opcional vacío se muestra como «No indicado». Fuente: https://design-system.service.gov.uk/patterns/check-answers/ → Pantalla final **«Revisa y aprueba»** con ese formato; «Cambiar» abre solo ese dato y regresa al resumen.
5. **Guardar y seguir luego.** GOV.UK propone el texto «Save and come back later»; One Login lo coloca bajo la acción principal en todas las páginas del formulario. Fuentes: https://design-system.service.gov.uk/components/button/ y https://sign-in.service.gov.uk/documentation/design-recommendations/save-progress → En la app el dueño ya tiene sesión, así que **cada «Continuar» guarda en el servidor** (borrador) y hay un enlace discreto «Seguir luego» bajo el botón principal. Al volver, se reanuda en el primer dato pendiente.
6. **No pedir dos veces lo mismo (WCAG 2.2, 3.3.7).** Lo que el usuario ya dio en el mismo proceso debe rellenarse solo o poder elegirse. Fuente: https://www.w3.org/WAI/WCAG22/Understanding/redundant-entry.html → Valores por defecto: fecha de pago = fecha de la factura; importe cobrado = total si está en libras; proveedor = chips con los proveedores ya usados; cuenta = la única cuenta activa si solo hay una.
7. **Pocos valores: botones de radio, no desplegable.** NN/g: con pocas opciones, el radio muestra todo de una vez y se elige con un toque; cita al US Web Design System (radio con menos de 7 opciones). Fuentes: https://www.nngroup.com/articles/dropdown-list/ y, para listas largas, https://baymard.com/blog/drop-down-usability → Moneda, tipo de documento, forma de pago y tratamiento de GST pasan de `<select>` a **tarjetas de opción** de un toque. Las categorías (decenas) siguen en lista, pero con atajos de un toque (sugerida + recientes) y búsqueda.
8. **Segmentado para 2–5 opciones cortas; chips para más o etiquetas largas.** Guía de Android/Material 3. Fuente: https://developer.android.com/develop/ui/compose/components/segmented-button → `SegmentedChoice` (ya existe) para «Factura / Abono» y «A favor / En descubierto»; chips grandes para moneda y proveedores recientes; tarjetas verticales cuando la etiqueta es una frase (tratamientos de GST, «¿Cómo se pagó?»).
9. **Revisión de datos extraídos: mostrar el origen en el documento.** Los sistemas de revisión humana de extracción llevan al revisor a la página y dibujan un recuadro sobre el texto de origen; aceptar quita el aviso, editar convierte el valor en «confirmado por la persona». Una confianza alta sola no prueba que se leyó la zona correcta: el recuadro lo hace comprobable. Fuentes: https://support.box.com/hc/en-us/articles/52518683878419-Citations-and-bounding-boxes-for-Box-Preview, https://support.box.com/hc/en-us/articles/50863269944595-Confidence-scores-and-human-in-the-loop-review-for-Box-Preview, https://www.nutrient.io/blog/document-extraction-confidence-scores/ → Cada campo leído es una **tarjeta** con el valor, un recorte/resaltado de la zona del documento cuando el lector la dé, y dos acciones: **«Está bien»** y **«Cambiar»**. Al confirmar o cambiar, desaparece el aviso.
10. **Confianza por bandas, no por porcentajes.** Las guías de extracción agrupan en alta/media/baja y recomiendan calibrar el umbral con datos propios. Fuente: https://aws.amazon.com/blogs/machine-learning/process-multi-page-documents-with-human-review-using-amazon-bedrock-data-automation-and-amazon-sagemaker-ai → No se enseña «79 %» al dueño. Tres estados en palabras: «Leído», «Revísalo» (no coincide o confianza baja), «No se pudo leer». Hoy toda lectura local lleva 0,79 (L10) y el servidor exige 0,8 para aprobar, así que **todos los campos obligatorios aparecen como «Revísalo»** hasta que el dueño toque «Está bien»: el diseño tiene que hacer ese toque barato.
11. **Captura: una foto por documento, plano y bien iluminado, con bordes, total, fecha y comercio visibles.** Expensify falla el escaneo cuando no puede leer con seguridad los campos obligatorios y muestra «introduce los datos a mano». Fuente: https://help.expensify.com/articles/new-expensify/reports-and-expenses/Troubleshoot-SmartScan-Issues. QuickBooks pide una sola factura o recibo por imagen y deja el borrador «para revisar». Fuente: https://quickbooks.intuit.com/learn-support/en-uk/help-articles/capture-and-categorise-receipts-in-the-receipts-tab/00/434385 → Consejos de foto antes de abrir la cámara (tres iconos, no un párrafo) y **salida a mano siempre visible** cuando la lectura falla, con los datos que sí se leyeron ya puestos.
12. **Emparejar con un movimiento existente.** QuickBooks muestra una etiqueta «posible coincidencia» bajo el importe y deja elegir entre candidatos. Misma fuente → Fuera de esta tanda (ver §8), pero la tarjeta del ticket reserva el sitio para «Coincide con un pago del banco».
13. **El teclado correcto evita errores.** Baymard: el teclado equivocado ralentiza y provoca errores de validación; más de la mitad de los sitios móviles no lo ajustan. Fuente: https://baymard.com/guidelines/1100-appropriate-mobile-keyboard-layouts y https://baymard.com/labs/touch-keyboard-types → Importes con `type="text" inputmode="decimal"` (lo que ya hace `AmountInput`), nunca `type="number"`. Número de factura con `inputmode="text"` y `autocapitalize="characters"` (mezcla letras y cifras).
14. **Fechas que la persona puede mirar en el papel: campo de fecha, no calendario.** GOV.UK usa tres casillas numéricas para fechas conocidas y marca el error en la casilla concreta. Fuente: https://design-system.service.gov.uk/components/date-input/. Baymard lista el `type="date"` nativo y el teclado numérico como opciones distintas (un `type="date"` no admite `inputmode`). Fuente: https://baymard.com/labs/touch-keyboard-types → Para fechas copiadas del documento: **atajos de un toque** («Hoy», «Ayer», «Igual que la factura») y el selector nativo `type="date"` que ya usa la app (en móvil abre la rueda o el calendario del sistema, que el dueño conoce). No se crean tres casillas: el valor guardado es ISO y la app ya lo maneja.
15. **Tecla Intro que dice qué pasa.** `enterkeyhint="next"` en los pasos y `"done"` en el último; el teclado puede tapar el botón, así que la acción principal debe quedar a la vista. Fuente: https://developer.chrome.com/docs/modern-web-guidance/guides/forms/autofill-sign-up-form → Cada pantalla guiada usa `enterkeyhint="next"` (Intro = Continuar) y la barra de acción va pegada abajo, por encima del teclado y de la barra de pestañas.
16. **Objetivos táctiles.** WCAG 2.2 (2.5.8) exige 24×24 px como mínimo AA; Apple pide 44×44 pt. Fuentes: https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html, https://developer.apple.com/design/tips → Se mantiene la regla de la app: **44 px** (`--lh-target: 2.75rem`), y 52 px para las tarjetas de opción, como `.movement-kinds label` en `legacy.css`.
17. **Los asistentes cuestan más toques; úsalos para tareas poco frecuentes o de novato.** NN/g. Fuente: https://www.nngroup.com/articles/wizards/ → El asistente de un dato por pantalla es **solo** para la entrada a mano (lector apagado o fallido) y para la primera vez. Quien revisa una lectura usa la lista de tarjetas, que se hace en 30 segundos.
18. **Opcional se dice con palabras.** GOV.UK: «(opcional)» en la etiqueta, nunca asteriscos; probar primero sin barra de progreso y no mostrar todas las preguntas a la vez. Fuente: https://design-system.service.gov.uk/patterns/question-pages/ → `Field optional` ya lo hace. El progreso es un texto «Paso 3 de 6» más una barra fina, no una lista de pasos.

---

## 2. Principios de la interfaz

1. **Lo que se lee se confirma con un toque; lo que falta se pregunta de uno en uno.** Dos modos con el mismo dato debajo: revisión (lista de tarjetas) y entrada guiada (una pregunta por pantalla).
2. **Cada dato dice dónde está.** Toda pregunta lleva «¿Dónde lo encuentro?» con una frase y un dibujo esquemático; cuando el lector da la zona, se resalta en el documento real.
3. **Elegir antes que escribir.** Si hay menos de 8 opciones, tarjetas o chips; si hay más, atajos (sugerida, recientes) más búsqueda. Solo se escribe lo que es único del papel: número, importes, nombre nuevo.
4. **Nada se pierde.** Cada «Continuar» guarda; salir a mitad deja un borrador que la lista muestra como «A medias».
5. **El estado del lector siempre a la vista y en palabras.** «Lector apagado», «En cola», «Leyendo, página 3 de 12», «Listo», «No se pudo leer». Nunca una rueda sin texto.
6. **Una acción principal por pantalla, abajo y al alcance del pulgar.**
7. **Nada entra solo, salvo que el dueño lo elija.** Ninguna lectura se aprueba sin el toque final del dueño (regla de la app, D9 y L10), salvo que el negocio active «Registrarla sola» en Ajustes › Lector (21-dic-2026, AUT-4): entonces la lectura que pasa todas las comprobaciones entra sola y la pantalla dice «Leído y registrado automáticamente» con un enlace para abrirla; lo dudoso sigue esperando el toque del dueño.
8. **Mismo sistema visual.** Solo tokens de `tokens.css`; ningún color ni tamaño de letra nuevo; los componentes nuevos van al `ui-kit`.

---

## 3. Inventario de campos por documento

Fuente del inventario: `review-shared.ts` (`fields`, `REQUIRED_FIELDS`), `ReviewFields.tsx`, `CodingBlock.tsx`, `PaymentStep.tsx`, `PdfStep.tsx`, `StatementsSection.tsx`, `src/modules/worker/contract.ts` (`invoiceReadingSchema`, `statementReadingSchema`) e `invoice-service.ts` (aprobar exige los obligatorios rellenos y con confianza ≥ 0,8; cualquier cambio de un campo lo pone a 1).

Leyenda de control: **toque** (selección de un toque: tarjetas, chips o segmentado) · **importe** (`AmountInput`, teclado decimal) · **fecha** (atajos + `type="date"`) · **texto corto** · **lista** (atajos + hoja con búsqueda).

Cada campo trae su «¿Dónde lo encuentro?»: frase corta + zona de la ilustración esquemática (`zona`). Las zonas son fijas y comunes a todos los papeles: `arriba-izq`, `arriba-der`, `cabecera-centro`, `tabla`, `abajo-der` (totales), `pie`, `margen-der` (columna de saldos), `toda-la-hoja`.

### 3.1 Factura (compra o abono)

Paso 0 · **Tipo** — toque (segmentado «Factura» / «Abono»). Obligatorio. Por defecto: «Factura».
- Dónde: «Un abono dice “Credit note” o “Nota de crédito” arriba, y los importes suelen ir con signo menos» · zona `cabecera-centro`.

1. **Proveedor** (`supplier`) — texto corto con chips de proveedores ya usados (`/api/businesses/{id}/contacts`). Obligatorio. Por defecto: lo leído; si coincide con un contacto, el chip va marcado.
   - Dónde: «El nombre grande arriba, casi siempre con el logotipo. No es tu nombre: el tuyo va en “Facturar a”» · zona `arriba-izq`.
2. **Número de factura** (`invoiceNumber`) — texto corto (`autocapitalize="characters"`, `spellcheck=false`). Obligatorio.
   - Dónde: «Busca “Factura nº”, “Invoice no.” o “Ref.”; suele estar arriba a la derecha, junto a la fecha» · zona `arriba-der`.
3. **Fecha de la factura** (`invoiceDate`) — fecha con atajos «Hoy», «Ayer». Obligatorio. Por defecto: lo leído.
   - Dónde: «Junto al número, arriba a la derecha. Si hay varias fechas, es la de emisión (“Date”, “Invoice date”), no la de entrega» · zona `arriba-der`.
4. **Fecha de vencimiento** (`dueDate`) — fecha con atajos «Igual que la factura», «+30 días». Opcional.
   - Dónde: «Dice “Vence”, “Due date” o “Pagar antes de”. A veces solo pone “30 días”: entonces toca “+30 días”» · zona `arriba-der`.
5. **Moneda** (`currencyReference`) — toque: chips «£ GBP», «€ EUR», «$ USD», «Otra…» (abre texto de 3 letras). Obligatorio. Por defecto: GBP.
   - Dónde: «Mira el símbolo junto al total: £, € o $» · zona `abajo-der`.
6. **Total** (`total`) — importe. Obligatorio.
   - Dónde: «El importe más grande abajo a la derecha: “Total”, “Total a pagar”, “Amount due”. Es lo que pagas, con impuestos» · zona `abajo-der`.
7. **GST cobrado** (`taxAmount`) — importe, con atajo «No lleva GST» (pone 0). Opcional.
   - Dónde: «La línea “GST” o “Tax” justo encima del total. Si no aparece, toca “No lleva GST”» · zona `abajo-der`.
8. **Subtotal** (`subtotal`) — importe. Opcional. Por defecto calculado: total − GST, mostrado como propuesta («¿84,00 − 4,00 = 80,00?») que se acepta con un toque.
   - Dónde: «La línea encima del GST: “Subtotal” o “Net”. Es el precio sin impuestos» · zona `abajo-der`.
9. **Notas** (`notes`) — texto libre. Opcional. Solo en el resumen, nunca como paso propio.

Clasificación (bloque «¿Qué compraste?»):

10. **Categoría** (`coding[].headingId`) — lista: primero la sugerida (`suggestedHeadingId`, marcada «Sugerida»), luego hasta 4 recientes en tarjetas de un toque, y «Ver todas» abre una hoja con búsqueda agrupada por grupo (`groupLabels`). Obligatorio para aprobar.
    - Dónde: «No está en la factura: piensa en qué es lo que compraste. Las líneas de la tabla te dan la pista» · zona `tabla`.
11. **Tratamiento de GST** (`coding[].gstTreatment`) — toque: 8 tarjetas con frase (`purchases.gst.treatments`); las dos más comunes arriba («Tarifa estándar (con GST)» y «El proveedor no está registrado en el GST»), el resto bajo «Otros casos». Por defecto propuesto (no elegido): si GST > 0, «Tarifa estándar»; si la factura no muestra número de GST del proveedor, «No registrado». Obligatorio cuando el servidor lo pide (`gstCopy.errors`).
    - Dónde: «Si la factura trae un “GST no.” del proveedor y una línea de GST, es tarifa estándar» · zona `arriba-izq` + `abajo-der`.
12. **Repartir entre categorías** — acción secundaria «Repartir en varias» (ya existe en `CodingBlock`), con importes por línea y «Falta por asignar» en vivo.

Pago (bloque «¿Cómo se pagó?»):

13. **Forma de pago** — toque: tres tarjetas «Desde una cuenta del negocio», «Aún no está pagada», «Con mi dinero o en efectivo fuera de la app». Obligatorio para aprobar.
    - Dónde: «Mira si pone “Pagado”, “Paid”, o el final de una tarjeta (“**** 1234”). Si no, compruébalo en tu extracto» · zona `pie`.
14. **Cuenta** — toque: tarjetas con las cuentas activas. Obligatorio si «desde una cuenta». Por defecto: la única cuenta activa, si solo hay una.
15. **Fecha de pago** — fecha con atajos «Igual que la factura», «Hoy». Por defecto: la fecha de la factura.
16. **Importe cobrado** — importe. Por defecto: el total si la moneda es GBP; si no, vacío con la pista «Mira cuánto te cobró el banco en libras».

Datos que el lector ya devuelve y la pantalla no pide: `supplierGstNumber` y `lines` (descripción, cantidad, neto, GST). Se muestran como ayuda dentro de «¿Qué compraste?» («La factura dice: 2 × Papel A4, 1 × Tóner») para elegir la categoría. No se editan en esta tanda.

### 3.2 Ticket (recibo de caja o de tarjeta)

Hoy es el mismo registro que la factura (`kind = "invoice"`); lo que cambia es el orden, los textos de ayuda y lo que se oculta. Se elige en la subida (tarjeta «Ticket o recibo») o el lector lo deduce si falta número de factura y hay una línea de pago con tarjeta.

1. **Comercio** (`supplier`) — texto corto + chips recientes. Obligatorio.
   - Dónde: «El nombre en la primera línea, muchas veces en mayúsculas. Si solo hay una dirección, usa el nombre de la tienda» · zona `cabecera-centro`.
2. **Fecha** (`invoiceDate`) — fecha con «Hoy», «Ayer». Obligatorio.
   - Dónde: «Arriba o abajo, junto a la hora (por ejemplo 14/03 10:42)» · zona `pie`.
3. **Total** (`total`) — importe. Obligatorio.
   - Dónde: «La línea “TOTAL”, la más destacada. No confundas con “Entregado” o “Cambio”» · zona `abajo-der`.
4. **GST** (`taxAmount`) — importe con «No aparece». Opcional.
   - Dónde: «Abajo, a veces en una tabla pequeña “GST 5 %”. En muchos tickets no aparece» · zona `abajo-der`.
5. **Número del ticket** (`invoiceNumber`) — texto corto. **Obligatorio hoy en el servidor** (ver pregunta abierta 1).
   - Dónde: «Busca “Ticket”, “Receipt no.”, “Trans.” u “Op.”, suele estar al final» · zona `pie`.
6. **Moneda** — oculta; GBP por defecto. Se puede cambiar en el resumen.
7. **Categoría** y **tratamiento de GST** — igual que en la factura.
8. **Forma de pago** — toque, con textos de ticket: «Con la tarjeta del negocio», «En efectivo del negocio», «Con mi dinero». La primera y la segunda llevan a elegir cuenta (banco o caja); la fecha de pago se pone igual que la del ticket sin preguntar; el importe, igual que el total. Si el ticket muestra «**** 1234», se resalta la cuenta cuyo final coincida (cuando exista ese dato; hoy no, ver §8).
   - Dónde: «Un ticket de tarjeta pone “VISA”, “Contactless” o “**** 1234” al final» · zona `pie`.

Se ocultan: vencimiento, subtotal, notas (accesibles desde «Más datos» en el resumen).

### 3.3 Extracto bancario (PDF)

Lo que lee el lector (`statementReadingSchema`) y lo que el dueño confirma en `PdfStep.tsx`:

1. **Banco** (`bankName`) — solo lectura en la revisión; en entrada a mano, texto corto. Obligatorio en mano.
   - Dónde: «El logotipo arriba a la izquierda de la primera página» · zona `arriba-izq`.
2. **Número de cuenta** (`accountNumber`, se muestra enmascarado) — solo lectura; sirve para proponer la cuenta. No se pide a mano.
   - Dónde: «Arriba, “Account number” u “Cuenta nº”, 8 cifras; también verás el “sort code” de 6 cifras» · zona `arriba-der`.
3. **Periodo** (`periodStart`, `periodEnd`) — dos fechas. Obligatorio.
   - Dónde: «Arriba en la primera página: “Statement period” o “Del … al …”» · zona `arriba-der`.
4. **Saldo inicial** (`openingBalance`) — importe con signo (`AmountInput signed`, «A favor» / «En descubierto»). Obligatorio.
   - Dónde: «La primera línea de la tabla, “Balance brought forward” o “Saldo anterior”» · zona `tabla`.
5. **Saldo final** (`closingBalance`) — importe con signo. Obligatorio.
   - Dónde: «La última línea de la tabla de la última página, “Balance carried forward” o “Saldo final”» · zona `margen-der`.
6. **¿A qué cuenta va?** — toque: tarjetas con las cuentas bancarias activas (la que coincide con el número va primera y marcada «Coincide con el número del extracto») y «Otra cuenta nueva» (abre texto corto «Nombre de la cuenta»). Obligatorio.
7. **Movimientos** — lista de solo lectura por página; cada fila: fecha, concepto, importe (verde/rojo no: signo y palabra «Entra»/«Sale» para no depender del color). Tocar una fila abre la **hoja de corrección** con tres campos (fecha, concepto, importe con signo). Las filas de páginas que no cuadran (problemas D9) van arriba con «Revísalo».
   - Dónde (en la hoja): «Compara con la fila de la página {n}; el importe sale en la columna “Paid out”/“Pagos” o “Paid in”/“Ingresos”» · zona `tabla`.

Después de confirmar, los movimientos entran en «Por revisar», donde cada uno se clasifica (ver pantalla 7).

### 3.4 Plantilla para otros papeles

Un papel nuevo se añade escribiendo una entrada en la guía de campos (§5, `field-guide.ts`): por campo, tipo de control, obligatorio, valor por defecto, clave de ayuda y zona. Préstamo (prestamista, importe, fecha de inicio, cuota, tipo de interés), nómina (empleado, periodo, bruto, neto, retenciones) y licencia (organismo, periodo, importe) encajan sin componentes nuevos. Leerlos es una función nueva (fuera de alcance, §8).

---

## 4. Flujo pantalla a pantalla a 390 px

Marco común de todas las pantallas:
- Cabecera de LH-060 (`PageHeader` con `back`), contenido en una columna, **barra de acción fija** abajo (encima de `TabBar`, respetando `env(safe-area-inset-bottom)`), con como mucho un botón principal y uno secundario.
- Sin desplazamiento horizontal. Letra mínima 16 px en controles (`.lh-input` ya usa `max(1rem, 16px)`, lo que evita el zoom de iOS).
- Microcopy: ES primero, EN debajo. Las claves van en `capture.json` (§5).

### P1 · Subir un papel (`/business/{id}/upload`)

Contenido:
- Título «Sube un papel» / «Upload a paper».
- **¿Qué es?** — tarjetas de un toque (sustituyen al `<select>` actual): «Factura», «Ticket o recibo», «Extracto del banco (PDF)», «Otro papel…» (abre las opciones de `OTHER_TYPES` en una hoja). Por defecto: la última usada.
- Consejos de foto (solo para factura y ticket), tres iconos con una línea cada uno: «Sobre una mesa, sin sombras» / «On a flat surface, no shadows»; «Que se vean los cuatro bordes» / «All four edges in view»; «Una foto por papel» / «One photo per paper».
- Acciones: «Hacer foto» (principal en móvil, abre la cámara trasera con `capture="environment"`, como hoy) y «Elegir archivos». Para «Extracto», solo «Elegir PDF» y se va a P1b.
- Cola de subida (la que ya existe) con el estado del lector por elemento (P2).

Estados:
- Vacío: las tarjetas y los botones; nada más.
- Cargando: cada elemento muestra «Subiendo…» con la barra de pasos actual.
- Error: los mensajes actuales de `documents` (tamaño, formato, duplicado, límite con cuenta atrás) junto al elemento, con «Reintentar» y «Quitar».

Microcopy:
- «¿Qué vas a subir?» / «What are you uploading?»
- «Lo leemos por ti. Después solo tienes que revisarlo» / «We read it for you. Then you just check it»
- «PDF, JPG, PNG, HEIC o TIFF, hasta 10 MB» / «PDF, JPG, PNG, HEIC or TIFF, up to 10 MB»

P1b · Extracto: misma pantalla que hoy en `movements/import` (pestaña PDF), con la tarjeta de estado del lector de P2 en lugar del `Notice` de «Leyendo».

### P2 · Estado del lector (tarjeta `ReaderStatus`, dentro de P1, de la lista de facturas y de P1b)

Una tarjeta por documento, con icono, frase y acción. Se anuncia con `role="status"`.

- **Lector apagado** — «El lector está apagado. Se leerá cuando vuelva; puedes rellenarlo tú ahora» / «The reader is off. It will be read when it is back; you can fill it in yourself now». Acción: «Rellenar a mano» (P5). Para facturas, la app lee con Tesseract en ese caso (L11), así que la frase se convierte en «Leyendo con el lector básico…» / «Reading with the basic reader…».
- **En cola** — «En cola. Hay {n} delante» / «Queued. {n} ahead». Acción secundaria: «Rellenar a mano».
- **Leyendo** — «Leyendo… página {page} de {pages}» / «Reading… page {page} of {pages}» con barra de progreso determinada; sin páginas: «Leyendo…» con barra indeterminada (estática si `prefers-reduced-motion`). Texto aparte: «Puedes salir: seguirá leyendo» / «You can leave: reading carries on».
- **Listo** — «Leído. Revisa {n} datos» / «Read. Check {n} details». Acción principal: «Revisar» (P3).
- **No se pudo leer** — frase según el motivo (`WORKER_FAILURES` y `statementPdf.failures`), por ejemplo «No pudimos leer este papel. Los datos que sí se leyeron ya están puestos» / «We could not read this paper. What we could read is already filled in». Acciones: «Rellenar a mano» (principal), «Hacer otra foto», «Descartar».

### P3 · Revisión campo a campo (`/business/{id}/invoices/{invoiceId}`)

Disposición a 390 px:
- Arriba, **visor del documento** plegable (alto 40 % de la pantalla, con «Ampliar» a pantalla completa). Se puede pellizcar y arrastrar. Si el PDF no se puede mostrar en línea, la primera página se pinta como imagen (ver §5, `DocumentViewer`); si no hay imagen, el enlace «Abrir el original» actual.
- Debajo, un **contador**: «Te faltan 4 de 7» / «4 of 7 left to check», y un filtro segmentado «Por revisar / Todos».
- La lista de **tarjetas de campo** (`ReviewFieldCard`), en el orden de §3.1 o §3.2:
  - Etiqueta, valor grande, estado en palabras («Revísalo», «Bien», «Vacío»).
  - Si el lector dio zona: al tocar la tarjeta, el visor se desplaza a esa zona y dibuja un recuadro (borde de 3 px en `--lh-focus`, sin relleno). Si no la dio: «¿Dónde lo encuentro?» con la ilustración esquemática.
  - Si el lector o la app avisan («no coincide con el documento»): texto del aviso dentro de la tarjeta, por ejemplo «El total no coincide con subtotal + GST» / «The total does not match subtotal + GST».
  - Acciones: **«Está bien»** (principal, 44 px, guarda el mismo valor y la tarjeta pasa a «Bien») y **«Cambiar»** (abre el control del campo en la propia tarjeta, con el teclado correcto y «Guardar»).
  - «Confirmar todos los que están bien» aparece solo cuando quedan tarjetas sin aviso: un toque las confirma de golpe (guarda los campos con un `PATCH`).
- Bloques «¿Qué compraste?» (P6) y «¿Cómo se pagó?» como tarjetas al final.
- Barra de acción: «Continuar» (lleva a P7) cuando no queda nada por revisar; si queda algo, «Ir al siguiente» lleva el foco a la primera tarjeta pendiente.

Estados:
- Cargando: `LoadingState` con «Cargando la factura…».
- Error al cargar: `ErrorState` actual con «Reintentar».
- Error al guardar una tarjeta: mensaje bajo esa tarjeta, el valor no se pierde.
- Aprobada o anulada: tarjetas en solo lectura, sin acciones, con el aviso actual.

Microcopy:
- «Está bien» / «Looks right»; «Cambiar» / «Change»; «Revísalo» / «Check this»; «No se pudo leer» / «Could not be read».
- «Toca un dato para verlo en el papel» / «Tap a detail to see it on the paper».

### P4 · Documento a pantalla completa

- Imagen o página, zoom con pellizco y botones «+» / «−» (44 px) para quien no puede pellizcar (WCAG 2.5.1, gestos con un solo puntero). Paginador «Página 2 de 3».
- Si se abrió desde una tarjeta, el recuadro de esa zona y la etiqueta del campo encima.
- «Cerrar» devuelve a la tarjeta (foco incluido).

### P5 · Entrada manual guiada (`/business/{id}/invoices/{invoiceId}/manual` o modo dentro de P3)

Una pregunta por pantalla, solo con los campos vacíos o fallidos (los leídos se saltan y se revisan en P7).

- Arriba: «Atrás» y «Paso 2 de 6» con barra fina.
- Miniatura del documento (toque = P4).
- La pregunta como `h1`: «¿Cuál es el total?» / «What is the total?».
- La pista de una línea («Lo que pagas, con impuestos» / «What you pay, tax included»).
- El control (§3) con `autofocus` y `enterkeyhint="next"`.
- «¿Dónde lo encuentro?» (`WhereToFind`) cerrado.
- Si el campo es opcional: botón secundario «No aparece» / «Not on the paper».
- Barra de acción: «Continuar» / «Continue». Debajo, enlace «Seguir luego» / «Finish later» que guarda y vuelve a la lista con la factura marcada «A medias» / «Half done».

Estados:
- Error de validación: el mensaje bajo el control (`Field error`), en el formato de GOV.UK: «El total tiene que ser un importe, como 84,00» / «Total must be an amount, like 84.00»; «La fecha tiene que existir» / «The date must be a real date».
- Guardando: el botón dice «Guardando…» (`busyLabel`).
- Sin conexión: «No hay conexión. Lo guardamos en este teléfono y lo enviamos al volver» / «No connection. We keep it on this phone and send it when you are back» (borrador en `sessionStorage`).

### P6 · Clasificación con opciones de un toque

Para la factura o el ticket (bloque «¿Qué compraste?»):
- Pregunta «¿Qué compraste?» / «What did you buy?», con la ayuda de las líneas leídas.
- Tarjeta «Sugerida» arriba, cuatro recientes debajo; «Ver todas las categorías» abre una `Sheet` con buscador y grupos.
- Después, «¿Llevaba GST?» con las tarjetas de tratamiento.
- «Repartir en varias» como enlace secundario.

Para las líneas del extracto («Por revisar», `movements/review`, ya con respuestas de un toque en LH-081):
- Cada línea: fecha, concepto, importe con «Entra/Sale».
- Las respuestas de un toque actuales (categoría por regla, factura que coincide) se muestran como tarjetas grandes de 52 px, como mucho tres.
- «Dime qué es» (texto libre para la propuesta) y el estado del lector junto al botón: si está apagado, el botón dice «El lector está apagado: elige tú» y abre la elección a mano directamente.
- Tras clasificar, la línea se pliega con «Hecho · Deshacer» (5 s) y el foco pasa a la siguiente.

### P7 · Revisa y aprueba (confirmación final)

Formato «check answers»:
- Lista de pares etiqueta–valor, agrupada: «Factura», «Qué compraste», «Cómo se pagó». Cada fila con «Cambiar» (texto oculto para lector de pantalla: «Cambiar el total»). Lo opcional vacío: «No indicado» / «Not given».
- Si el servidor devuelve motivos (`reasons`), un `Notice` de aviso arriba con la lista y el enlace a la fila.
- Barra de acción: «Aprobar» / «Approve» (principal). Secundario: «Guardar sin aprobar» / «Save without approving».
- Después de aprobar: `Toast` «Factura aprobada» y botón «Subir otra» / «Upload another» (vuelve a P1 con el mismo tipo elegido).

Para el extracto: el resumen es periodo, saldos, cuenta de destino y «{n} movimientos, cuadra» o «{n} problemas». Acción: «Confirmar y pasar a Por revisar».

---

## 5. Componentes

### Se reutilizan (no se tocan salvo lo indicado)

- `src/ui/primitives/Field.tsx` — etiqueta, pista, error, «(opcional)».
- `src/ui/primitives/AmountInput.tsx` — importes con signo sin tecla menos.
- `src/ui/primitives/SegmentedChoice.tsx` — Factura/Abono, A favor/En descubierto, filtro «Por revisar/Todos».
- `src/ui/primitives/Chips.tsx` — moneda y proveedores recientes (ver nota en `ChoiceCards`).
- `src/ui/primitives/Sheet.tsx` — hoja de categorías, hoja de corrección de línea, «Otro papel…».
- `src/ui/primitives/Notice.tsx`, `States.tsx`, `Toast.tsx`, `Badge.tsx`, `Button.tsx`, `PageHeader.tsx`, `ConfirmDialog.tsx`, `form.ts` (`focusFirstInvalid`).
- `src/app/(app)/business/[businessId]/_money/CategorySelect.tsx` — se mantiene en escritorio; en móvil la sustituye `CategoryPicker`.
- `src/app/(app)/business/[businessId]/_money/useIsWide.ts` — decide visor lateral (≥ ancho) o plegable (móvil).
- `src/app/(app)/business/[businessId]/invoices/[invoiceId]/review-shared.ts` — `fields`, `REQUIRED_FIELDS`, mensajes de error; se le añade el orden por tipo de papel.
- `.../invoices/[invoiceId]/CodingBlock.tsx` y `PaymentStep.tsx` — su lógica se conserva; en móvil se pintan con `ChoiceCards` en lugar de `<select>`.
- `.../movements/import/PdfStep.tsx` — se conserva el flujo; cambian el estado (P2), la tabla (lista de filas en móvil) y la corrección (en `Sheet`).
- `.../movements/review/ReviewClient.tsx` — respuestas de un toque ya existentes; se añaden `ReaderStatus` y el plegado «Hecho · Deshacer».
- `src/app/(app)/ui-kit/UiKitGallery.tsx` — cada componente nuevo se añade aquí.

### Nuevos

- `src/ui/primitives/ChoiceCards.tsx` — radio grande con título y frase opcional.
  Props: `legend: string; name: string; options: {value; label; description?; badge?}[]; value: string; onChange(v): void; columns?: 1 | 2; legendHidden?: boolean`. 52 px mínimo, `<input type="radio">` nativo dentro de `<label>` (teclado y lector de pantalla gratis).
- `src/ui/primitives/WhereToFind.tsx` — el desplegable «¿Dónde lo encuentro?».
  Props: `text: string; zone: DocZone; paper: PaperKind; open?: boolean`. Un `<details>` con la frase y `PaperSketch`.
- `src/ui/primitives/PaperSketch.tsx` — SVG esquemático (factura, ticket o extracto) con la zona resaltada.
  Props: `paper: PaperKind; zone: DocZone; label: string` (el `label` es el `aria-label` del dibujo: «Dibujo de una factura con la esquina de arriba a la derecha marcada»). Líneas grises genéricas, sin texto real; la zona en `--lh-brand-soft` con borde `--lh-brand`.
- `src/ui/reader/ReaderStatus.tsx` — tarjeta de estado del lector.
  Props: `state: "off" | "queued" | "reading" | "ready" | "failed"; ahead?: number; page?: number; pages?: number; failure?: WorkerFailure | string; fallback?: "tesseract" | "wait"; actions?: ReactNode`.
- `src/ui/document/DocumentViewer.tsx` — visor con zoom, páginas y recuadro.
  Props: `src: string; mimeType: string; pages?: number; highlight?: {page: number; box: [x, y, w, h]} | null` (coordenadas 0–1); `label: string; onExpand?(): void`. Usa `<img>` para imágenes; para PDF, una vista de página servida por la app como imagen (ruta nueva, ver plan paso 6).
- `src/app/(app)/business/[businessId]/invoices/[invoiceId]/ReviewFieldCard.tsx` — tarjeta de campo.
  Props: `field: FieldKey; label: string; value: string; status: "check" | "ok" | "empty" | "unread"; warning?: string; guide: FieldGuideEntry; region?: Region | null; onFocusRegion(): void; onConfirm(): Promise<void>; onChange(value): Promise<void>; disabled: boolean`.
- `src/ui/primitives/GuidedStep.tsx` — una pregunta por pantalla.
  Props: `step: number; steps: number; title: string; hint?: string; backHref | onBack; onContinue(): Promise<void>; onLater(): void; optionalSkipLabel?: string; children`.
- `src/ui/primitives/DateQuick.tsx` — fecha con atajos.
  Props: `id; value: string; onChange(iso): void; shortcuts: {label; value}[]; min?; max?`.
- `src/ui/primitives/StickyActions.tsx` — barra de acción fija sobre `TabBar`.
  Props: `children`. CSS con `bottom: calc(var(--lh-tabbar-h) + env(safe-area-inset-bottom))`.
- `src/app/(app)/business/[businessId]/_money/CategoryPicker.tsx` — sugerida + recientes + «Ver todas» en `Sheet` con búsqueda.
  Props: los de `CategorySelect` más `suggestedId?: string; recentIds: string[]`.
- `src/app/(app)/business/[businessId]/invoices/[invoiceId]/CheckAnswers.tsx` — resumen P7.
  Props: `groups: {title; rows: {label; value; changeLabel; onChange}[]}[]`.
- `src/modules/documents/field-guide.ts` — datos puros: por `PaperKind` (`invoice`, `receipt`, `bank_statement`, y luego `loan`, `payroll`…), la lista ordenada de `FieldGuideEntry {field; control; required; defaultFrom?; helpKey; zone}`. Lo usan P3, P5 y P7, y tiene su prueba unitaria.
- Mensajes nuevos `src/i18n/messages/{en,es}/capture.json`, registrados en `src/i18n/config.ts` como los demás.

Dependencias de otros trabajos (no las construye esta especificación):
- **Zona de origen**: `invoiceReadingSchema` no trae coordenadas. Hace falta añadir, como opcional, `regions: Record<FieldKey, {page, box}>` al contrato (`src/modules/worker/contract.ts` y su copia) y guardarlo junto a `confidenceData`. Sin ese dato, P3 usa `WhereToFind` y el recuadro no aparece. La interfaz funciona igual en los dos casos.
- **Avisos por campo** («no coincide con el documento»): la app debe devolver en `/api/invoices/{id}/review` una lista `warnings: {field, code}[]`; la interfaz traduce `code`.
- **Estado del lector**: una respuesta tipo `{ online: boolean; queuedAhead: number; page?: number; pages?: number }` por documento o lectura (de `worker_jobs` y `ONLINE_WINDOW_MS`). P2 asume esa forma.

---

## 6. Accesibilidad y rendimiento (reglas comprobables)

- Todo objetivo táctil ≥ 44×44 px; tarjetas de opción ≥ 52 px de alto; separación ≥ 8 px entre objetivos. Prueba: Playwright mide `boundingBox()` de todos los `button, a, label.lh-choice, .lh-choice-card` en P1–P7 a 390 px.
- Sin desplazamiento horizontal a 390 px: `document.documentElement.scrollWidth <= 390` en cada pantalla (como ya hacen las mediciones de `docs/design-review/2026-12-07/measurements.json`).
- Contraste AA con los tokens existentes; ningún color nuevo. El recuadro usa `--lh-focus` (≥ 3:1 contra la página, WCAG 1.4.11). Los pares nuevos, si los hubiera, se añaden a `tests/unit/ui/tokens.test.ts`.
- El estado nunca solo por color: «Revísalo», «Bien», «Entra», «Sale» siempre en texto.
- Foco: al abrir un paso, el foco va al `h1` de la pregunta (o al control si es un solo campo); al cerrar `Sheet` o P4, vuelve al botón que lo abrió; al confirmar una tarjeta, pasa a la siguiente pendiente. Indicador de foco visible (`--lh-focus`, ya global).
- Lector de pantalla: `ReaderStatus` con `role="status"` y cambios anunciados una vez por estado (no por cada página: cada 25 % del avance); las tarjetas de campo son `<section aria-labelledby>`; «Cambiar» lleva texto oculto con el nombre del campo; la ilustración `PaperSketch` lleva `role="img"` y `aria-label`; el recuadro del visor se anuncia como «Zona del total marcada en la página 1».
- Errores: mensaje junto al campo, con `aria-invalid` y `aria-describedby` (ya en `Field`); en el envío, foco al primer error (`focusFirstInvalid`). Formato de mensajes de GOV.UK.
- Gestos: todo lo que se hace con pellizco o arrastre tiene botón (zoom ±, página anterior/siguiente). WCAG 2.5.1 y 2.5.7.
- `prefers-reduced-motion`: sin animación de desplazamiento al recuadro, barra indeterminada estática, plegado sin transición (la regla global de `base.css` ya lo cubre; los componentes nuevos no usan `animation` fuera de esa regla).
- Zoom de texto 200 %: nada se corta; la barra de acción pasa a fluir con el contenido si su alto supera el 25 % de la ventana.
- Teclado virtual: la barra de acción queda visible (se usa `visualViewport` o `position: sticky` en lugar de `fixed` cuando el teclado está abierto); `enterkeyhint` correcto.
- Rendimiento: la imagen del documento se pide en el tamaño de la pantalla (ancho ≤ 1200 px) y con `loading="lazy"` para páginas que no se ven; el sondeo del estado del lector cada 3 s solo con la pestaña visible (`document.visibilityState`) y se detiene en «Listo» o «Falló»; ningún paquete nuevo de JavaScript para zoom o PDF (zoom con CSS `transform` y eventos de puntero).
- Idiomas: todas las cadenas en `capture.json` en en y es; la prueba de claves de mensajes existente debe pasar con las nuevas.

---

## 7. Plan de implementación

Pasos pequeños; cada uno es un commit con su verificación de lote (AVANZAR.md) y su prueba de navegador a 390 px en una carpeta nueva `tests/e2e/capture/` (corrida por carpeta, como manda AVANZAR.md). Los pasos 1–4 no dependen del lector; los demás usan el lector falso del entorno de pruebas.

1. **Guía de campos y mensajes.** Crear `src/modules/documents/field-guide.ts`, `src/i18n/messages/{en,es}/capture.json`; registrar en `src/i18n/config.ts`. Prueba unitaria `tests/unit/documents/field-guide.test.ts`: cada campo de `fields` y de `statementReadingSchema` tiene entrada, clave de ayuda en los dos idiomas y zona válida.
2. **Primitivas nuevas.** `ChoiceCards.tsx`, `DateQuick.tsx`, `StickyActions.tsx`, `WhereToFind.tsx`, `PaperSketch.tsx` en `src/ui/primitives/` (exportadas en `index.ts`), estilos en `src/ui/styles/primitives.css`; añadirlas a `src/app/(app)/ui-kit/UiKitGallery.tsx`. Playwright `tests/e2e/capture/ui-kit-capture.spec.ts` a 390 px: objetivos ≥ 44 px, sin desbordamiento, `WhereToFind` se abre con teclado, `ChoiceCards` se elige con flechas.
3. **Subida con tarjetas de tipo y consejos de foto.** Cambiar `src/app/(app)/business/[businessId]/upload/page.tsx` y `upload.module.css` (tarjetas en lugar del `<select>`, consejos, «Ticket o recibo» como tipo de interfaz que guarda `kind=invoice` y una marca de presentación). Playwright `tests/e2e/capture/upload-mobile.spec.ts`: elegir «Ticket», subir una imagen sintética, ver «Leído. Revisa…». Ajustar `tests/e2e/documents/upload.spec.ts` si cambian los selectores.
4. **Resumen «Revisa y aprueba».** `CheckAnswers.tsx` en `invoices/[invoiceId]/` y su uso en `ReviewClient.tsx` (en móvil, tras las tarjetas). Playwright `tests/e2e/capture/check-answers.spec.ts`: «Cambiar el total» abre solo ese campo y vuelve al resumen con el foco en la fila.
5. **Tarjetas de campo con «Está bien».** `ReviewFieldCard.tsx`, orden por tipo de papel desde `field-guide.ts`, contador «Te faltan n», «Confirmar todos los que están bien» (un `PATCH` con los valores actuales: el servidor ya pone la confianza a 1, `invoice-service.ts`). `ReviewFields.tsx` queda para escritorio. Playwright `tests/e2e/capture/review-cards.spec.ts`: factura del lector falso con 0,79 en todo; tras tocar «Está bien» en los cinco obligatorios se puede aprobar. Ajustar `tests/e2e/invoices/review.spec.ts`.
6. **Visor con zoom y recuadro.** `src/ui/document/DocumentViewer.tsx`; ruta de vista de página para PDF (`src/app/api/documents/[documentId]/page/[n]/route.ts`, imagen generada en el servidor con el mismo `nosniff` y CSP `sandbox` que la descarga). Sustituye a `DocumentPreview.tsx` en móvil. El recuadro se pinta si hay `regions` (dependencia §5); sin ellas, no. Playwright `tests/e2e/capture/viewer.spec.ts`: botones ± cambian la escala, la región sintética se ve al tocar la tarjeta, `Escape` cierra la vista completa y devuelve el foco.
7. **Estado del lector.** `src/ui/reader/ReaderStatus.tsx`; usarlo en `upload/page.tsx`, `movements/import/PdfStep.tsx` y la lista de facturas (`invoices/page.tsx`). Lee el endpoint de estado (dependencia §5). Playwright `tests/e2e/capture/reader-status.spec.ts` con el lector falso en cuatro modos (apagado, en cola, leyendo con páginas, falló): textos, `role="status"`, botón «Rellenar a mano» presente en apagado y falló.
8. **Entrada guiada.** `GuidedStep.tsx`; modo `?mode=manual` en `invoices/[invoiceId]` que recorre solo los campos vacíos con `field-guide.ts`, guarda en cada «Continuar», «Seguir luego» y borrador en `sessionStorage` sin conexión. Playwright `tests/e2e/capture/manual-entry.spec.ts`: lectura fallida → seis pasos → resumen; recargar a mitad reanuda en el primer pendiente; «Atrás» conserva lo escrito; `enterkeyhint="next"`.
9. **Clasificación de un toque.** `CategoryPicker.tsx` en `_money/`; `CodingBlock.tsx` y `PaymentStep.tsx` usan `ChoiceCards` en móvil (tratamientos, forma de pago, cuenta) y los valores por defecto de §3 (fecha de pago = fecha de factura, importe = total en GBP, cuenta única). Playwright `tests/e2e/capture/coding-mobile.spec.ts`: aprobar un ticket con tres toques después de revisar; ajustar `tests/e2e/invoices/coding.spec.ts` y `payment.spec.ts`.
10. **Extracto en móvil.** `PdfStep.tsx`: lista de filas en lugar de `DataTable` a 390 px, corrección en `Sheet`, cuenta de destino con `ChoiceCards`, saldos con `AmountInput signed`. Playwright `tests/e2e/capture/statement-mobile.spec.ts` (PDF sintético de `tests/fixtures`): corregir una fila, elegir cuenta, confirmar. Ajustar `tests/e2e/movements/statement-pdf.spec.ts`.
11. **«Por revisar» con lector.** `movements/review/ReviewClient.tsx`: `ReaderStatus` junto a «Dime qué es», tarjetas de 52 px, plegado «Hecho · Deshacer». Playwright `tests/e2e/capture/review-lines.spec.ts`: con lector apagado se abre la elección a mano; deshacer devuelve la línea.
12. **Auditoría final a 390, 412 y 1280 px.** Repetir las mediciones de `docs/design-review/2026-12-07/` sobre P1–P7 (objetivos, desbordamiento, letra mínima, foco) y dejar el resultado en la ficha. Playwright `tests/e2e/capture/audit.spec.ts`.

---

## 8. Fuera de alcance

- Leer préstamos, nóminas, licencias, compras de activos y cuentas anteriores (solo se deja la plantilla de §3.4).
- Recorte automático de bordes, enderezado y detección de desenfoque en la cámara (requiere procesamiento en el navegador; candidato para después).
- Varias facturas en una sola foto y documentos de varias fotos.
- Emparejar un ticket con un movimiento del banco ya importado (se reserva el sitio en la tarjeta).
- Guardar el final de tarjeta («**** 1234») de las cuentas para proponer la cuenta.
- Editar las líneas de la factura que lee el lector (`lines`); solo se muestran como ayuda.
- Voz y dictado.
- Subir la confianza de las lecturas locales por encima de 0,79 (L10).
- Modo sin conexión completo (solo el borrador del paso en curso).
- Cambios en el contrato del lector, la cola o las rutas `/api/worker/` (los hacen otros trabajos; aquí solo se listan como dependencias).

## Preguntas abiertas para el dueño del producto

1. **Tickets sin número.** El servidor exige `invoiceNumber` para aprobar y muchos tickets no lo traen claro. ¿Se permite «Sin número» (la app genera uno, por ejemplo `TICKET-2026-03-14-1`) o el dueño debe escribir algo siempre?
2. **«Ticket» como tipo propio.** ¿Basta con que sea una presentación distinta del mismo registro de factura, o el contable necesita distinguir tickets de facturas en el libro?
3. **Valores por defecto que ahorran toques.** ¿Se acepta que la fecha de pago y el importe cobrado se rellenen solos (y se vean en el resumen), o el dueño prefiere contestarlos siempre?
4. **Zona de origen.** ¿Se pide al lector local que devuelva las coordenadas de cada campo (cambio de contrato) en esta tanda, o se lanza primero con la ilustración esquemática?
5. **Idioma de los textos del documento.** Las ayudas citan rótulos en inglés y en español («Total», «Amount due»). ¿Hay otros idiomas frecuentes en los papeles de los negocios (portugués, polaco…)?

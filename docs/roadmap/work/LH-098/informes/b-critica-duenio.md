# Crítica de quien lleva una cafetería (24-12-2026)

Rama `b-critica-duenio`, desde `fe93624`. **No se ha cambiado código.** Capturas en `capturas-b-duenio\`.

**Cómo se hizo.** App levantada en local (puerto 4300, memoria, datos inventados), manejada con Playwright a 390 px en español. Repetí en inglés las pantallas principales (a 1280 px) y la subida y revisión de papeles (a 390 px). Dos negocios: «Café del Muelle» (con GST y empleados) y «Bar Espera» (sin nada de eso).

**Límites.**
- El lector es simulado: lo que «lee» de cada papel lo escribí yo. Juzgo lo que hace la app con la lectura, no si el lector real acierta.
- En modo de pruebas la app se queda en la pantalla de entrada tras iniciar sesión; no cuento eso como fallo.
- La aprobación del negocio la di yo con una cuenta de administración de prueba.
- Todo es **[demostrado]** salvo donde dice **[leído]** o **[sin comprobar]**.

**En una frase:** subir y aprobar papeles es muy bueno, mejor de lo que esperaba. Pero **las cifras que miro para saber cómo voy salieron mal**: banco, gastos y beneficio. Si un día comparo con la app del banco, dejo de fiarme.

---

## Hallazgos, por daño

«DECISIÓN» = toca reglas contables, permisos o textos legales. «QUITA» = arreglarlo es quitar o juntar, no añadir.

### 1. Un ticket subido después del extracto cuenta el gasto dos veces — DECISIÓN
- **Verlo:** Bar Espera. Importar el extracto de diciembre (trae COSTLESS −£96.45 del día 5). Subir después el ticket de esa compra y tocar «Business card / Tarjeta del negocio» en la lista.
- **Pasa:** el banco baja de £1,811.90 a £1,715.45. En Movimientos salen dos líneas iguales, mismo día e importe. Encima, la app propone «Confirmar» la del banco como compra: al aceptarla, la mercancía suma £192.90 por una compra de £96.45.
- **Molesta:** es el orden normal (primero el extracto, los tickets del bolsillo después). En el orden contrario la app sí lo hace bien.
- **Captura:** `141-doble-movimientos.png`, `140-doble-tarjeta.png`, `e12-business-card.png`
- **Cambio mínimo:** antes de crear el pago, buscar en esa cuenta una línea del banco con el mismo importe y fecha cercana, y unir el ticket a ella.

### 2. «En el banco» no cuenta el dinero que ya había — DECISIÓN
- **Verlo:** importar el extracto. La app dice «De £4,210.55 a £6,022.45. Los saldos cuadran». Ir a Inicio.
- **Pasa:** Inicio dice «En el banco £1,811.90». Faltan justo los £4,210.55 del principio. Ocurre en los dos negocios, tanto si la cuenta existía como si la crea el extracto.
- **Molesta:** es la cifra más fácil de comprobar con el móvil del banco, y está mal el primer día. El arreglo a mano está en Ajustes › Banco y año › Más › Saldo inicial; nadie te manda allí.
- **Captura:** `65-extracto-listo.png`, `76-inicio.png`, `78-banco.png`
- **Cambio mínimo:** con el primer extracto de una cuenta a cero, usar su saldo de inicio. Decidir contra qué se apunta ese dinero.

### 3. La nómina y la línea «WAGES» del banco se suman las dos — DECISIÓN
- **Verlo:** confirmar WAGES M LOPEZ −£1,450 y WAGES J SMITH −£1,210 como «Sueldos», que es lo que propone la app. Después, Nóminas › calcular diciembre › «Añadir a mis libros».
- **Pasa:** el beneficio pasa de £1,751.86 a una **pérdida de £165.14**. Los sueldos suman £4,460: los £2,660 del banco más los £1,800 de la nómina. Nada avisa.
- **Captura:** `69-quedan.png`, `109-nomina-libros.png`, `112-informes.png`
- **Cambio mínimo:** al añadir la nómina, si ya hay sueldos del banco ese mes, preguntar «¿Es este el pago de Marta?» y unirlos.

### 4. «Entradas y salidas de dinero» enseña casi el triple de lo real
- **Verlo:** Informes › Entradas y salidas de dinero, tras clasificar el extracto.
- **Pasa:** diciembre dice £21,071.03 de entradas y £19,259.13 de salidas. El extracto trae £7,718.69 y £5,906.79. Al tocar la cifra, cada cobro sale repetido y hay líneas «Reversal of PIER PROPERTIES…», en inglés. En «Para tu contable» los mismos totales salen bien.
- **Molesta:** parece que facturo tres veces más. Se descarga en PDF para enseñarlo.
- **Captura:** `117-entradas-salidas-pantalla.png`, `118-reversal.png`, `121-contable.png`
- **Cambio mínimo — QUITA:** no contar ni listar en ese informe los apuntes de corrección interna.

### 5. El GST de enero a marzo de 2026 no se puede abrir ni preparar
- **Verlo:** negocio registrado en GST desde 2025. Impuestos › GST › flecha atrás hasta enero–marzo.
- **Pasa:** «No hemos podido cargar la declaración» (error 500), siempre. Desde Declaraciones, «Preparar» responde «Revisa lo que escribiste», y no había escrito nada. Probado con dos negocios vacíos: registrado desde 2025, falla; desde 2026, abre.
- **Molesta:** es la declaración que la app me reclama como más atrasada.
- **Causa probable [sin comprobar]:** la comparación con el trimestre anterior, de 2025, para el que no habría reglas.
- **Captura:** `133-gst-error.png`, `137-gst-q1.png`
- **Cambio mínimo:** si el periodo anterior no se puede calcular, no comparar.

### 6. Si apruebo algo mal, no hay forma clara de corregirlo
- **Verlo:** aprobar Tide Plumbing con £147 cuando era £141. Abrirla. Anularla. Subir otra vez la misma foto.
- **Pasa:** la factura aprobada es un formulario larguísimo y gris con «Sus datos no se pueden cambiar». Lo único posible es «Anular factura… No se puede deshacer». Al volver a subir el archivo: «Ya la tenías», y «Verla» lleva a la anulada, sin botones.
- **Molesta:** es un callejón sin salida para el error más normal. Una foto nueva quizá entre **[sin comprobar]**, si conservas el papel.
- **Captura:** `59-factura-aprobada-full.png`, `62-resubir.png`, `63-verla-anulada.png`
- **Cambio mínimo:** un botón «Corregir» que anule y abra una copia para revisar. Como poco, dejar volver a subir un papel anulado. **QUITA:** en una aprobada, enseñar el resumen corto y no el formulario apagado. Coordinar con la rama `b-deshacer`.

### 7. Lo que tiré o anulé dice «Ya está en tus cuentas»
- **Verlo:** descartar la foto del gato. Subir papeles › «Ver las 10 terminadas».
- **Pasa:** el gato, la foto borrosa descartada y la factura anulada dicen «Ya está en tus cuentas». En Documentos, la anulada sale «Aprobada». Un extracto que descarté yo sale en rojo como «Papel — no se pudo leer».
- **Molesta:** no es verdad, y justo después de decirle que no.
- **Captura:** `48-gato-en-cuentas.png`, `62-resubir.png`, `142-anulada-aprobada.png`
- **Cambio mínimo:** decir «Descartada» o «Anulada». **QUITA:** quitar de la lista el extracto descartado.

### 8. «Puede estar repetida»: no me enseña la otra y deja aprobar las dos
- **Verlo:** subir dos fotos de la misma factura (Meadow Lane, £84).
- **Pasa:** las dos llevan el aviso; ninguna enlaza a la otra. Aprobé la primera y luego la segunda, con el mismo botón verde y sin otra pregunta. Quedaron £168.
- **Captura:** `51-repetida.png`, `55-segunda-repetida.png`, `58-facturas-todas.png`
- **Cambio mínimo:** avisar solo en la segunda, con «Ver la otra», y poner «Descartar» como botón principal.

### 9. El primer día ya voy «Fuera de plazo» — DECISIÓN
- **Verlo:** terminar el alta en diciembre.
- **Pasa:** «Por revisar» reclama 2 declaraciones de GST y la nómina de noviembre. En Declaraciones son **15 fuera de plazo**. No encontré «ya la presenté por otro lado». Un trimestre sin un solo dato dice «Lista. Nada en tus libros lo impide», con £0.00.
- **Molesta:** asusta, y lo de «Lista» es peligroso: podría presentar un cero. Julio–septiembre llegó a decir «Debes £8.00» sin ninguna venta ni explicación a la vista.
- **Captura:** `21-porrevisar-dia1.png`, `130-declaraciones.png`, `128-gst-anterior-1.png`
- **Cambio mínimo:** preguntar en el alta «¿Desde qué mes quieres llevarlo aquí?» y no reclamar lo anterior. No decir «Lista» en un periodo vacío.

### 10. Cuando aprueban mi negocio, la pantalla de espera me deja sin él
- **Verlo:** enviar la solicitud, que la aprueben, tocar «Volver al inicio» o recargar.
- **Pasa:** mientras espera, sale «Tus solicitudes: En espera». Una vez aprobada desaparece y solo queda «Crear un negocio nuevo». El negocio existe, pero en otra dirección.
- **Molesta:** lo lógico es pedirlo otra vez. Tampoco dice cuánto tarda ni si avisan.
- **Captura:** `10-tras-aprobar.png`, `11-pendiente-inicio.png`
- **Cambio mínimo:** si ya hay un negocio activo, llevar directamente a él.

### 11. La factura al cliente enseña el total cuando ya no se puede tocar
- **Verlo:** Ventas › Nueva factura, «Desayuno para 20», £210.
- **Pasa:** el repaso final dice «Total sin GST £210.00… Verás la cifra exacta cuando se cree la factura», y que para corregirla hará falta una nota de crédito. Se creó por £220.50. Antes, en el último paso, me paró porque faltaba el número de GST (en el alta era «opcional»), sin enlace para ponerlo.
- **Molesta:** yo había dicho £210 al cliente. Xero y QuickBooks enseñan el total antes de emitir.
- **Captura:** `89-venta3.png`, `90-venta-creada.png`
- **Cambio mínimo:** enseñar GST y total en el repaso, y pedir el número de GST en el paso 1 con su casilla.

### 12. Si el papel no es una factura, me interroga como si lo fuera
- **Verlo:** foto de un gato, o foto de un extracto, en la revisión.
- **Pasa:** avisa «Parece que no es una factura» y debajo pregunta proveedor, fecha, total, categoría y pago, con «Aprobar» en verde. «¿Qué papel es?» solo ofrece Factura, Ticket o Nota de crédito. «Es un extracto del banco» existe, pero escondido en Subir › «…» › «No es una factura».
- **Captura:** `42-gato.png`, `44-extracto-foto.png`, `45-menu-papel.png`
- **Cambio mínimo — QUITA:** con ese aviso, ocultar las preguntas y dejar tres botones: «Es un extracto», «Tirarlo», «Sí es una factura».

### 13. Una foto borrosa no me pide otra foto
- **Verlo:** subir la borrosa.
- **Pasa:** cinco preguntas y «Las dos lecturas dieron respuestas distintas». Nadie dice «está borrosa, repítela». «Hacer otra foto» solo sale si no se lee nada. Para «Meadow L» sugiere cinco proveedores por orden alfabético (incluido un banco que nunca aprobé), pero no Meadow Lane Dairy.
- **Captura:** `53-borrosa.png`, `54-borrosa-papel.png`
- **Cambio mínimo:** si faltan o dudan dos datos principales, empezar por «Hacer otra foto». Sugerir primero los proveedores que se parecen.

### 14. La cuota del préstamo solo cabe en «Intereses» — DECISIÓN
- **Verlo:** línea LOAN REPAYMENT −£250. Escribir «cuota del préstamo», luego «préstamo».
- **Pasa:** «Ninguna categoría se llama así»; después, solo dos tipos de «Intereses». Lo elegí y los £250 entraron como gasto, con una regla para las próximas. Tampoco vi dónde poner «pasé dinero entre mis cuentas» ni «no lo sé».
- **Molesta:** devolver un préstamo no es todo gasto; el beneficio sale más bajo cada mes.
- **Captura:** `73-prestamo2.png`, `74-todas-categorias.png`
- **Cambio mínimo:** junto a «Es personal», añadir «Es un préstamo» y «No lo sé, que lo vea mi contable».

### 15. Pagado con la tarjeta del negocio, y solo me deja decir «Con mi dinero»
- **Verlo:** primer día, sin cuenta creada, lista de facturas por revisar con tickets.
- **Pasa:** «¿Cómo se pagó? Al elegir, queda aprobada» y un único botón: «Con mi dinero». Dentro del ticket sí se puede añadir una cuenta; pero tras añadir el banco desaparece ese enlace y «En efectivo del negocio» queda apagado, sin forma de crear la caja ahí.
- **Molesta:** con prisa toco el único botón y queda apuntado que pagué yo. Y una cafetería paga en efectivo.
- **Captura:** `32-lista-revisar-full.png`, `37-cuenta-creada.png`
- **Cambio mínimo:** no mostrar el atajo si solo hay una opción. Que tocar «En efectivo» cree la caja.

### 16. Elijo español y vuelve el inglés
- **Verlo:** móvil en español, abrir la web. Elegir Español, entrar, volver a abrir la dirección sin `?locale=es`.
- **Pasa:** portada, «Mis negocios» e Inicio salen en inglés. Con la sesión abierta, la portada sigue diciendo «Sign in». Dentro del español quedan trozos en inglés («No pay run was posted for this month…», «Total gross pay»). En inglés, las categorías salen en español.
- **Captura:** `124-raiz-con-sesion.png`, `136-empleador-enero.png`, `e3-invoices.png`
- **Cambio mínimo:** recordar el idioma elegido, y con sesión abierta ir directo al negocio.

### 17. «La app registró sola 23 líneas» y no me dice cuáles
- **Verlo:** Inicio › «Ver actividad».
- **Pasa:** «Se aprobó una factura. Automático» tres veces seguidas, sin proveedor ni importe, y al tocar no abre nada.
- **Molesta:** me pide confiar justo donde no puedo comprobar.
- **Captura:** `125-actividad.png`
- **Cambio mínimo:** «Old Mill Bakery · £105.00», con enlace, y abrir filtrado por lo automático.

### 18. Las líneas que casan con una factura son las que más trabajo dan
- **Verlo:** importar el extracto con las facturas ya aprobadas.
- **Pasa:** «Confirmar 2 seguras» incluye dos que la IA dedujo por el texto, pero no las seis con «Coincide con una factura pendiente», algunas con el número de factura en el concepto. Son seis toques. Una vez confirmadas, Movimientos las marca «Sin categoría», como si faltara algo.
- **Captura:** `67-importado-despues.png`, `68-tras-seguras.png`, `144-sin-categoria.png`
- **Cambio mínimo — QUITA:** meter en «seguras» las de mismo importe y proveedor. Cambiar «Sin categoría» por «Pago de factura». Entrar solas sin preguntar sería DECISIÓN.

### 19. «Mi contable me pide los papeles de marzo»
- **Verlo:** Informes › «Para tu contable».
- **Pasa:** ahí no hay papeles. En Compras › Documentos, buscar «marzo» encuentra bien, pero cada fila enseña solo el día en que lo subí y no vi forma de bajarlos juntos. «Todo para tu contable» está al fondo de Impuestos › Declaraciones y es del año entero.
- **Captura:** `121-contable.png`, `123-buscar-marzo.png`, `131-todo-contable.png`
- **Cambio mínimo — QUITA:** mover esa descarga a «Para tu contable» y dejar elegir el mes. Enseñar la fecha del papel.

### 20. «¿Cuánto gané este mes?» no tiene respuesta directa
- **Verlo:** Inicio solo da el año. «Repaso del mes» no trae ninguna cifra de dinero.
- **Pasa:** Más › Informes › Otras fechas › escribir el día › bajar hasta el final de la tabla.
- **Captura:** `76-inicio.png`, `113-mes.png`, `116-pyg-dic.png`
- **Cambio mínimo:** en la tarjeta de beneficio de Inicio, una segunda línea: «Este mes: £…».

### 21. «Cuadra» en una pantalla, «no cuadra» en otra
- **Verlo:** Banco dice «Cuadra». GST dice «Una cuenta del banco no cuadra todavía con su extracto».
- **Pasa:** solo faltaba tocar «Marcar como revisado», que no pregunta ni enseña nada.
- **Captura:** `78-banco.png`, `111-gst.png`
- **Cambio mínimo — QUITA:** si cuadra, darlo por revisado. Si ese paso debe hacerlo una persona, es DECISIÓN; entonces que GST diga «Falta marcar como revisado».

### 22. El primer extracto choca con «Falta abrir tu año de cuentas»
- **Verlo:** primer día › Inicio › «Trae un extracto de tu banco».
- **Pasa:** «Aún no está listo». Al añadir una cuenta desde un ticket, el año se abre solo; aquí no.
- **Captura:** `80-otro-extracto-dia1.png`, `82-otro-listo.png`
- **Cambio mínimo — QUITA:** abrirlo solo también aquí, con la misma frase.

### 23. El buscador de categorías no entiende mis palabras
- **Verlo:** revisar un ticket › Elige una categoría › buscar.
- **Pasa:** «comida», «leche», «café», «gasolina», «internet» y «licencia» dan cero y ofrecen «+ Añadir categoría». Lo que más compra una cafetería está debajo de todo, tras tres categorías de vehículo.
- **Captura:** `100-categorias.png`, `101-buscar-comida.png`
- **Cambio mínimo:** una lista corta de palabras parecidas por categoría, y las más usadas arriba.

### 24. El dinero que me devuelven aparece como deuda
- **Verlo:** aprobar la nota de crédito de £21.
- **Pasa:** en Compras sale «£21.00 · Sin pagar», igual que una factura. Al revisarla pone «Aún no está pagada». El informe de proveedores sí la resta.
- **Captura:** `41-nota-credito.png`, `58-facturas-todas.png`
- **Cambio mínimo:** «−£21.00 · A tu favor», y ocultar la fila de pago.

### 25. Lo que pagué con mi tarjeta no sale en «Dinero que pusiste»
- **Verlo:** aprobar un ticket de £63 «Con mi dinero». Banco › Dinero que pusiste o sacaste, todo el año.
- **Pasa:** solo salen los £200 que saqué. En Compras sí dice «Pagada con tu dinero».
- **Molesta:** es donde miraría cuánto he puesto yo.
- **Captura:** `102-dinero-puesto.png`
- **Cambio mínimo:** incluir esos tickets en la lista.

---

## Cinco cosas que están bien: no tocar

1. **La revisión de un papel claro.** Foto, cuatro datos y «Aprobar». Un toque. (`27-revisar1.png`)
2. **«Aprobar las 5 que están listas»**, con la suma antes de confirmar y lo dudoso aparte. (`32-lista-revisar-full.png`, `33-confirmar5.png`)
3. **La duda concreta:** «¿Cuál es el total? £147.00 / £141.00». Dos botones, sin escribir. (`40-elige-total.png`)
4. **El extracto:** 40 líneas en una tarjeta, 20 iguales agrupadas, «Es personal» y «Deshacer» a mano. Lo que ya tenía no se duplicó cuando el ticket fue primero. (`50-extracto-pantalla.png`, `70-que-es.png`)
5. **El alta y la nómina, pregunta a pregunta**, con «Si nadie te ha dicho nada, es la primera». Y con proveedores ya conocidos, los papeles entran solos y lo dice: «Registrada sola: todo cuadraba». (`14-configura.png`, `108-nomina-calculada.png`, `119-marzo-subido.png`)

---

## Tarea por tarea

Toques aproximados, sin contar el teclado.

| Tarea | Toques | ¿Sabía qué hacer después? | ¿Me fié? | Dudas |
|---|---|---|---|---|
| Darme de alta | unos 25, 13 pantallas | No, al esperar la aprobación (10) | Sí | Tras crear la cuenta hay que volver a entrar. «Paso 2 de 5» pasa a «de 8» y «de 9» |
| Primer papel | 4 | Sí | Sí | Ninguna |
| 15 fotos | 3 para subir; unos 20 para revisar | Sí | Casi | Las 15 esperan: proveedores nuevos, y no dice por qué |
| Corregir un error | 4 y callejón | No | No | 6 |
| Extracto, 40 líneas | 3 para importar; unos 20 para el resto | Sí | Hasta ver Inicio | 2, 14, 18 |
| Venta que paga tarde | 6, más buscar el número de GST | No, al pararme | A medias | 11. El aviso de vencida en «Por revisar» está bien |
| Gasto con mi tarjeta | 6 | Sí | Sí | Viene marcada la tarjeta del negocio |
| Nómina | 9 | Sí | No, al ver la pérdida | 3 |
| ¿Cuánto GST debo? | 3 | Sí | A medias | 21. La respuesta, «Debes £324.63», es muy clara |
| ¿Cuánto gané este mes? | 5 y una fecha | No | No | 20 |
| ¿Quién me debe? | 2 | Sí | Sí | Ninguna: «Te deben en total £220.50» |
| Papeles de marzo | 3 y luego uno a uno | No | A medias | 19 |

**Palabras que no entiendo:** retribuciones en especie, Clase 2, asiento, casar el cobro, dadas de baja, aprobar y congelar, criterio de caja, mercancía para revender (yo diría «comida y bebida»), «las dos lecturas».

**A 1280 px:** se lee bien y nada se rompe. Los mismos números equivocados.

**Comparado con otros (de memoria, sin consultarlo ahora):** Dext pide repetir la foto cuando no se lee. Xero y QuickBooks parten del saldo del extracto y unen el ticket a la línea del banco que ya existe. Monzo y Pleo enseñan siempre comercio e importe en su actividad. Eso son los hallazgos 13, 2, 1 y 17; no hace falta copiar nada más.

## Lo que no comprobé
- El lector real, Safari, un móvil físico y el correo de avisos.
- Cobrar la factura del cliente con un extracto posterior.
- Si una factura **sin pagar** que llega después de su línea del banco también se cuenta dos veces. Conviene mirarlo junto con el 1.
- Por qué julio–septiembre dice «Debes £8.00»: coincide con el GST de una factura de marzo sin pagar, pero no lo confirmé.

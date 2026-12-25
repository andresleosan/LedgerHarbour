# Repaso de quien lleva una cafetería, después de los arreglos (25-12-2026)

> **Estado, 25-12-2026:** arreglado todo salvo el 8 y el 10 (ver `union.md`).

Rama `revisa-duenio`, commit `2b3a636b`. Comparada con la base publicada `fe93624`. **No he cambiado nada en `src/` ni en las pruebas existentes.**

**Cómo.** App en modo de pruebas (memoria, datos inventados, lector simulado), manejada con Playwright a 390 px en español. Las pantallas principales, también a 1280 px y en inglés. El mismo recorrido, en lo que aguantó, sobre una copia de `fe93624`, para saber qué es nuevo.
- Recorridos: `/root/LedgerHarbour-ronda-b/revisa-duenio/tests/e2e/revision-duenio/` (sin commit).
- Capturas y diarios con todo el texto: `/root/LedgerHarbour-ronda-b/capturas/duenio/`. Los de la base, en `base-fe93624/` dentro de esa carpeta.

Todo es **[demostrado]** (lo vi pasar en la app) salvo donde dice **[leído]** (solo lo vi en el código).

## En una frase

**Si traigo el extracto en PDF y añado la nómina después, el mes sale clavado: me fío.** Todavía no me fío en cuatro casos normales: hago la nómina antes de que llegue el banco, pago el impuesto de esa nómina, importo el banco en CSV, o dos compras cuestan lo mismo la misma semana.

---

## Mi cuenta frente a la de la app (Café del Muelle, diciembre completo)

21 papeles, 40 líneas del banco en dos PDF, una factura a un cliente, un día de caja, un abono del datáfono y una nómina de dos personas.

| Cifra | Mi cuenta | La app | Dónde lo miré |
|---|---|---|---|
| En el banco | £6,523.39 | £6,523.39 | Inicio, Informes, paquete |
| Efectivo en la caja | £14.50 | £14.50 | Recuento, Informes, paquete |
| Ventas sin GST | £7,269.07 | £7,269.07 | Informes, GST, paquete |
| Gastos | £6,094.41 | £6,093.51 | Informes, paquete |
| Beneficio | £1,174.66 | £1,175.56 | Inicio, Informes, paquete |
| Debo a proveedores | £105.00 | £105.00 | Informes, balance del paquete |
| Me deben clientes | £0.00 | £0.00 | Ventas, Informes |
| Debo de la nómina (impuesto y seguridad social) | £1,138.50 | £1,138.50 | «De dónde salen estas cifras» |
| GST de ventas | £363.48 | £363.48 | GST |
| GST de compras | £67.30 | £68.20 | GST |
| GST que debo | £296.18 | £295.28 | GST, Informes, paquete |
| Entró / salió del banco | £7,581.19 / £5,268.35 | iguales | Informes, «Para tu contable» |

**Los £0.90 de diferencia** son el GST de KWIK MART, £18.90. No tengo ese ticket y yo no lo reclamaría; la app sí. Es una decisión contable que ya estaba apuntada.

Las cifras intermedias también cuadraron: tras el primer extracto, tras los tickets tardíos, antes y después de la nómina, y al anularla y repetirla. Queda sin clasificar el préstamo de £250, y la app lo dice («Incompleto»).

**Donde las cifras no cuadran** (casos aparte, cada uno en un negocio nuevo):

| Caso | Mi beneficio | El de la app | Diferencia |
|---|---|---|---|
| Nómina primero, banco después (dos personas) | £8,296.00 | £7,144.00 | −£1,152.00, los sueldos dos veces |
| Pagar el impuesto y la seguridad social de la nómina | £8,935.00 | £8,590.00 | −£345.00, y la deuda sigue |
| Nómina de diciembre añadida dos veces | £1,175.56 | pérdida de £2,338.94 | −£3,514.50 |
| Dos compras de £310 la misma semana | £383.55 | £73.55 | −£310.00, y una deuda falsa de £310 |
| Banco en CSV, empezando el mes con £1,000 | banco £1,693.55 | banco £693.55 | −£1,000.00 |

---

## Fallos, por daño

### 1. Si hago la nómina antes de que llegue el banco, los sueldos cuentan dos veces — ya estaba en `fe93624`
- **Verlo:** añadir la nómina de diciembre a los libros (Marta £648, John £504). Importar después el extracto con «WAGES M LOPEZ» y «WAGES J SMITH».
- **Pasa:** la app los coloca sola en «Sueldos» y no pregunta. El beneficio dice £7,144.00 y es £8,296.00. No queda nada en «Por revisar» que lo delate. Con una sola persona no los coloca sola, pero propone «Sueldos» con «Confirmar» y el resultado es el mismo: £8,393.50 en vez de £9,041.50.
- **Matiz:** el lector simulado dijo estar seguro de que eran sueldos. Si duda, la app pregunta «¿Es esto? Sueldos», y al confirmar pasa igual.
- **Por qué importa:** el arreglo de esta ronda solo pregunta cuando añado la nómina **después** del banco. Hacerla antes es igual de normal.
- **Capturas:** `04-nomina-primero-2-003-colocadas-solas.png`, `04-nomina-primero-2-008-inicio-tras-confirmar.png`, `04-nomina-primero-1-004-panel-WAGES.png`
- **Arreglo mínimo:** no colocar sola ni proponer como «Sueldos» una línea si hay una nómina de ese mes sin pagar. Hacer la misma pregunta que ya existe: «¿Es el pago de esta nómina?». La causa [leído]: `src/modules/payroll/registration.ts` guarda el neto como un solo importe y sin nombres, así que nunca coincide con el sueldo de cada persona.

### 2. Un ticket se une, sin preguntar, al pago de otra tienda — **NUEVO de esta ronda**
- **Verlo:** el banco trae «BEER BARON LTD −£310» del día 4. Subir un ticket de «Fridge Repairs», £310, del día 6, pagado con la tarjeta del negocio. Aprobarlo.
- **Pasa:** el ticket de la nevera queda pagado con el dinero de la cerveza. La ficha promete «Al aprobarla dirás si es su pago», y **no lo pregunta**. En la lista de «Por revisar», donde se aprueba con un toque, no sale ni el aviso.
- **Después:** apruebo la factura de la cerveza y sale «Sin pagar», aunque el banco la pagó. Llega la línea de la nevera, confirmo lo que propone, y el gasto cuenta otra vez: beneficio £73.55 en vez de £383.55, y £310 de deuda que no existe.
- **En `fe93624`** el ticket de la nevera se apuntaba bien. Allí fallaba la cerveza.
- **Capturas:** `05-sociedad-009-nevera-ficha.png`, `05-sociedad-011-movimientos-nevera.png`, `05-sociedad-015-compras.png`, `05-sociedad-018-tras-linea-nevera.png`
- **Arreglo mínimo:** unir sin preguntar solo si el nombre de la línea se parece al del ticket. Si no, usar el diálogo «¿Es este su pago?», que ya existe. Está en `existingPayment`, en `src/modules/invoices/invoice-service.ts`; `namesContact` ya sabe comparar nombres [leído]. Además, un banco no paga el día 4 una compra del día 6.

### 3. Pagar a Hacienda lo de la nómina no tiene sitio — ya estaba
- **Verlo:** nómina en los libros y línea «REVENUE JERSEY ITIS −£726» en el banco.
- **Pasa:** la línea dice «Puede pagar una factura pendiente», pero no hay forma de decir que sí. Solo ofrece categorías de gasto, «Es personal» o traspaso. Elegí «Sueldos» para el impuesto y «Cotizaciones» para la seguridad social: el beneficio bajó £345 y la app sigue diciendo que los debo. En Nóminas tampoco hay botón de pagado.
- **Pasa todos los meses** a cualquiera con empleados.
- **Capturas:** `02-mes-173-impuesto-panel.png`, `05-hacienda-002-impuesto-puesto.png`, `05-hacienda-004-despues.png`
- **Arreglo mínimo:** proponer «Pago del impuesto de la nómina de diciembre», como esta ronda ya hace, y bien, con el GST y con el dinero de un préstamo.

### 4. Con el banco en CSV, «En el banco» no cuenta el dinero que ya había — ya estaba; el arreglo solo llegó al PDF
- **Verlo:** importar un CSV (el mío traía la columna del saldo). Inicio dice £534.55 y yo tengo £1,534.55. En Banco, «Añadir saldos», escribir £1,000.00 y £1,693.55.
- **Pasa:** Banco responde «Empieza con £1,000.00 · termina con £1,693.55 · **Cuadra**». Inicio dice «**Todo al día**» y «En el banco **£693.55**».
- **Además:** antes de escribir los saldos avisa «1 extracto no cuadra con lo que tienes anotado». No es verdad: todavía no sabe los saldos.
- **Capturas:** `03-sociedad-009-inicio-tras-csv.png`, `05-sociedad-005-saldos-puestos.png`, `05-sociedad-006-con-saldos.png`, `06-saldos-002-guardados.png`
- **Arreglo mínimo:** al guardar los saldos del primer extracto, hacer lo mismo que con el PDF («Empiezas con £…»). Y no decir «no cuadra» si faltan los saldos, sino «Faltan los saldos».

### 5. La misma nómina entra dos veces sin preguntar — ya estaba
- **Verlo:** con diciembre ya en los libros, calcular diciembre otra vez y añadirlo.
- **Pasa:** dos «Diciembre de 2026 · £2,376.00 · En tus libros». De £1,175.56 de beneficio a £2,338.94 de pérdida. Si la nómina se importa de otro programa, sí lo pregunta [leído].
- **Capturas:** `02-mes-169-doble-en-libros.png`, `02-mes-170-inicio-con-doble-nomina.png`
- **Arreglo mínimo:** la misma pregunta que ya hace al importar un resumen: «Diciembre ya está. ¿Es otra?».

### 6. Al anular un ticket unido al banco, el aviso no dice la verdad — **NUEVO**
- **Verlo:** línea de Costless ya en «Compras», ticket unido a ella, «Anular factura».
- **Pasa:** promete «su pago se quita de tus movimientos» y luego «No cuenta en tus cuentas». La línea sigue ahí y los £96.45 siguen como gasto. La ficha anulada aún dice «Pagada desde Banco del Puerto». «Corregir» hace lo mismo con la línea, sin decirlo.
- **En cambio «Quitar el pago del banco» sí cumple:** dice que la línea vuelve a «Por revisar», y vuelve.
- **Capturas:** `07-anular-001-anular-pregunta.png`, `07-anular-002-anulado.png`, `07-anular-003-lineas.png`
- **Arreglo mínimo:** que la línea vuelva a «Por revisar», como en «Quitar el pago del banco», o decir «El pago del banco sigue contando como Compras».

### 7. El primer CSV se queda en la puerta — **empeora en esta ronda**
- **Verlo:** negocio nuevo, sin cuenta. Importar un extracto › elegir un CSV.
- **Pasa:** la pantalla dice «También abrimos tu año de cuentas» y «un CSV se importa ya». Al elegirlo: «Antes de importar un extracto, abre un año y añade al menos una cuenta». El año ya lo abrió ella, y no hay ningún botón para añadir la cuenta. En la base salía «Abrir tu año 2026» y «Banco y año» antes de dejarme elegir nada.
- **Por «Subir» es peor (ya estaba [leído]):** «El archivo está dañado o no es PDF, JPG…». No está dañado.
- **Capturas:** `03-sociedad-003-csv-elegido.png`, `03-sociedad-001-csv-por-subir.png`
- **Arreglo mínimo:** pedir ahí el nombre de la cuenta, como desde un ticket. En «Subir», mandar los CSV a «Importar extracto».

### 8. El préstamo — ya estaba; decisión del dueño
- La línea «LOAN REPAYMENT» sigue sin «Es un préstamo» ni «No lo sé». «Préstamo» solo encuentra dos «Intereses»; «cuota» y «no lo sé», nada. Tampoco aparece si ya tengo el préstamo dado de alta.
- **Sí hay camino**, y calcula bien el gasto: Banco › Préstamos › Anotar el pago. Nada te lleva allí desde la línea.
- «Lo que tienes y lo que debes» no enseña los £5,000 que debo de un préstamo anterior. Tras pagar una cuota dice «Total que se debe **−£220.00**»; en Banco dice £4,780.00.
- **Capturas:** `02-mes-071-linea-prestamo-con-prestamo.png`, `05-prestamo-007-con-prestamo.png`, `05-prestamo-008-balance-situacion.png`
- **Arreglo mínimo:** «Es un préstamo» junto a «Es personal», que lleve a ese formulario. Contra qué se apunta lo que ya debía es decisión contable.

### 9. Dos cifras distintas del mismo GST — ya estaba, y ahora se verá más
- La declaración dice £363.48 cobrado y £68.20 recuperable. Informes › Cuenta del GST dice **£377.57 y £82.29**. El total es el mismo. Es el hallazgo 4 en otro informe: suma las correcciones internas. Cuanto más se use «Corregir» y «Deshacer», más se separan.
- **Capturas:** `02-mes-136-gst-final.png`, `02-mes-142-informe-gstcuenta.png`
- **Arreglo mínimo:** quitar esas correcciones como ya se hizo en «Entradas y salidas» (`src/modules/reports/gst-account.ts`, sin cambios desde la base).

### 10. El paquete del contable se contradice en los detalles — ya estaba
Las cifras grandes coinciden con las mías. Pero:
- `unpaid-suppliers.csv` suma £6,264.50 (con el préstamo y Hacienda dentro) y el balance dice £105.00.
- El abono de mi proveedor (£21) sale en `unpaid-customers.csv`, como si me lo debiera un cliente.
- En `documents.csv` los papeles que descarté (el gato, la borrosa) constan como `needs_review`, y van dentro del paquete.
- En `trial-balance.csv` el banco se llama `bank:c7800797-…`.

### Pequeños
- Un aviso manda a «Entradas y salidas» para deshacer un pago: ese sitio se llama «Movimientos» (**nuevo** en Nóminas; en Cobros ya estaba) [leído].
- Movimientos dice «Salda algo pendiente» para los sueldos, la caja y el datáfono (**nuevo**). Mejor «Pago de nómina», «Cobro en caja».
- «Cash takings», en inglés, en Movimientos y Actividad (ya estaba).
- Un traspaso de la caja al banco me pide categoría de ventas o gastos (ya estaba). Los cobros en caja me piden «Archivar el efectivo en» (ya estaba).
- El 25 de diciembre, Repaso del mes me reclama el extracto del 25 al 31 (ya estaba). También cuenta dos veces el mismo préstamo sin clasificar.
- La consola se pone en rojo (409) cuando la app hace sus preguntas normales de pago, y al abrir un trimestre de 2025 (422). No se nota en pantalla.
- Tras borrar el papel del vecino, «Vecino Example» sigue en Proveedores, sin facturas.

---

## Los hallazgos anteriores (la lista tiene 25)

| N.º | Hallazgo | Estado | Lo que vi |
|---|---|---|---|
| 1 | Ticket después del extracto, gasto doble | **A medias** | Costless y el marisco cuentan una vez. Falla con dos tiendas y el mismo importe (fallo 2) |
| 2 | «En el banco» sin el saldo inicial | **A medias** | Bien con PDF. Sigue mal con CSV (fallo 4) |
| 3 | Nómina y «WAGES» suman las dos | **A medias** | Bien si el banco va primero, y al anular y repetir. Sigue mal al revés (fallo 1) |
| 4 | «Entradas y salidas» triplicado | Arreglado | £7,581.19 y £5,268.35, exactos. Lo mismo queda en Cuenta del GST (fallo 9) |
| 5 | GST de enero a marzo no abre | Arreglado | Abre. Para 2025 dice que no tiene los tipos |
| 6 | No se puede corregir lo aprobado | Arreglado | «Corregir» lo devuelve con sus datos. Una anulada se puede «Revisar de nuevo» |
| 7 | Lo descartado dice «Ya está en tus cuentas» | Arreglado | «Descartada» y «Anulada», también en Documentos. En el paquete, no |
| 8 | «Puede estar repetida» | Arreglado | Solo la segunda, con «Ver la otra» y «Descartar» como botón principal |
| 9 | Fuera de plazo el primer día | **A medias** | El trimestre vacío dice «Sin datos». Siguen 6 fuera de plazo (autónomo) y 3 (sociedad), y la nómina de noviembre aunque pago sueldos desde el 1 de diciembre |
| 10 | Aprobado y sin poder entrar | Arreglado | Lleva directo al negocio |
| 11 | La venta enseña tarde el total | Arreglado | £210.00 + £10.50 = £220.50 antes de crear. El número de GST, en el paso 1 |
| 12 | Interroga aunque no sea factura | Arreglado | Tres botones y nada más |
| 13 | Foto borrosa | Arreglado | «Hacer otra foto» primero, y sugiere Meadow Lane Dairy |
| 14 | La cuota del préstamo | **Sigue** | Fallo 8 |
| 15 | Solo «Con mi dinero» | Arreglado | Sin atajo único. Tocar «En efectivo» crea la caja |
| 16 | Vuelve el inglés | **A medias** | Recuerda el idioma. Queda «Cash takings», y en inglés las categorías de Compras salen en español |
| 17 | «Registró sola» y no dice qué | **A medias** | Ya nombra quién y cuánto. «Ver actividad» abre la lista entera, llena de «asiento en los libros», sin filtrar lo automático |
| 18 | Las seguras dan más trabajo | Arreglado | «Confirmar 7 seguras», con todas a la vista. Se deshace de golpe |
| 19 | Los papeles de marzo | **A medias** | La descarga ya está en «Para tu contable» y hay fecha del papel. Sigue siendo el año entero |
| 20 | ¿Cuánto gané este mes? | Arreglado | «Este mes: £1,175.56» en Inicio |
| 21 | Cuadra y no cuadra | Arreglado | «Tus extractos cuadran. Falta marcarlos como revisados» |
| 22 | El primer extracto choca con el año | **A medias** | Bien con PDF. Con CSV, peor que antes (fallo 7) |
| 23 | El buscador no me entiende | Arreglado | Comida, leche, café, gasolina, internet, licencia y luz aciertan a la primera |
| 24 | El abono aparece como deuda | Arreglado | «A tu favor −£21.00», y no pregunta el pago |
| 25 | Lo que pagué yo | Arreglado | Corner Hardware £63.00, «Lo pagaste con tu dinero» |

**16 arreglados, 8 a medias, 1 sigue.**

---

## Lo que quedó bien: no tocar

- El extracto en PDF: 17 líneas del primero se colocaron solas y 7 se confirmaron de una vez. Lo que ya tenía no se duplicó.
- «¿Es este su pago?» y «¿Es alguno el pago de esta nómina?»: claras y con la respuesta buena ya marcada.
- Corregir, deshacer una aprobación, deshacer ocho de golpe, deshacer las seguras y «Quitar el pago del banco»: todas devuelven lo que dicen.
- Anular la nómina ya pagada y repetirla: las cifras vuelven exactas y pregunta otra vez por los sueldos.
- **Nuevo y muy útil:** reconoce el pago del GST y el dinero de un préstamo que entra, y los apunta bien.
- **Formularios:** alta, venta, caja, tarjeta, empleado y pago de préstamo van paso a paso. Los pasos con más datos son dos: la venta empieza con cuatro (cliente, fecha, vencimiento y número de GST, este solo la primera vez) y la caja repite tres por fila. Caben con scroll.
- **Medidas a 390 px:** en las 73 pantallas de los últimos recorridos, que llevan el recuento, nada se sale, ningún toque baja de 44 px y ninguna letra de 12 px. En los demás recorridos tampoco saltó ningún aviso.
- A 1280 px y en inglés, las mismas cifras y nada roto.

## Lo que no comprobé

- El lector real. Lo que «lee» y lo segura que está la IA lo escribí yo.
- Safari, un móvil físico, el correo de avisos y la base de datos real (todo fue en memoria).
- El primer fallo con sueldos pagados en enero o a medias.
- Tocar «Es un extracto del banco» en una foto: vi el botón, no lo que hace después.
- Que la app se niegue a anular una nómina con el impuesto pagado: no pude marcarlo como pagado (fallo 3).
- Presentar una declaración de GST, cerrar el año e invitar a otra persona.
- En la base, algunos pasos no se pudieron repetir porque el botón no existía. Lo de «ya estaba» lo vi allí en los fallos 1, 3 y 5, en los saldos escritos a mano del 4 y en la línea del 8. En el 9, el 10, el resto del 8 y los pequeños lo digo por comparar el código [leído].

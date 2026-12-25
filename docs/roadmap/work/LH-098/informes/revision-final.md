# Repaso final de quien lleva una cafetería (25-12-2026)

> **Estado, 25-12-2026:** arreglados el 1 (desde «Por revisar»), el 2 y el 4 (ver `union.md`). Lo demás está en `MEJORAS.md`.

Versión `6d896a4f`, copia `revisa-duenio`. No he cambiado nada en `src/` ni en las pruebas existentes, y no hay commits.

**Cómo.** App compilada en modo de pruebas: memoria, datos inventados y lector simulado. Playwright a 390 px en español y a 1280 px en inglés.
- Recorridos (sin commit): `/root/LedgerHarbour-ronda-b/revisa-duenio/tests/e2e/revision-duenio/`. Nuevos: `final.ts` y del `08` al `13`. En `02-mes` solo añadí el paso de contestar a la nómina repetida.
- Capturas y diarios con el texto de cada pantalla: `/root/LedgerHarbour-ronda-b/capturas/final/`.

**[demostrado]** = lo vi pasar en la app. **[leído]** = solo en el código.

## En una frase

El mes sale igual que en el informe anterior, los seis fallos están arreglados y los seis cambios nuevos hacen bien las cuentas. Quedan **un caso que cuenta un gasto dos veces** (una factura pagada en dos veces) y **una pregunta que se contradice** («Quitar el pago del banco»).

---

## A. El mes de la cafetería: bien [demostrado]

| Cifra | Mi cuenta | Informe anterior | Ahora |
|---|---|---|---|
| En el banco | £6,523.39 | £6,523.39 | £6,523.39 |
| Efectivo en la caja | £14.50 | £14.50 | £14.50 |
| Ventas sin GST | £7,269.07 | £7,269.07 | £7,269.07 |
| Gastos | £6,094.41 | £6,093.51 | £6,093.51 |
| Beneficio | £1,174.66 | £1,175.56 | £1,175.56 |
| Debo a proveedores | £105.00 | £105.00 | £105.00 |
| Me deben clientes | £0.00 | £0.00 | £0.00 |
| Impuesto y seguridad social de la nómina | £1,138.50 | £1,138.50 | £1,138.50 (726.00 + 412.50) |
| GST de ventas / de compras | £363.48 / £67.30 | £363.48 / £68.20 | £363.48 / £68.20 |
| GST que debo | £296.18 | £295.28 | £295.28 |
| Entró / salió del banco | £7,581.19 / £5,268.35 | iguales | iguales |

- Los £0.90 de siempre son el GST de KWIK MART, sin ticket: decisión contable ya apuntada.
- El paquete del contable trae las mismas cifras.
- A 1280 px y en inglés, las mismas ventas, beneficio y GST. El banco sale £5,797.39 porque para entonces ya había pagado los £726.00 del impuesto.
- Sigue sin clasificar el préstamo de £250, y la app lo dice («Incompleto»).
- Dos pasos del recorrido fallaron **por mi selector, no por la app**: «Deshacer las seguras» (comprobado en `06-ultimos`: vuelven las dos) y «cancelar la nómina con el impuesto pagado» (comprobado en `09-nominas`).

---

## B. Los seis fallos: arreglados [demostrado]

| Fallo | Mi cuenta | La app | Cómo se ve ahora |
|---|---|---|---|
| 1. Nómina antes que el banco | dos personas £8,296.00; una, £9,041.50 | iguales | No coloca nada sola. Propone «Pago de la nómina de diciembre de 2026» y basta con confirmar |
| 3. Pagar el impuesto y la seguridad social | beneficio igual, deuda £0.00 | igual | Propone «Impuesto de la nómina…» y «Seguridad social de la nómina…». Un solo pago por las dos cosas también se puede: eliges una y propone la otra para el resto |
| 4. Saldo inicial con CSV | banco £1,693.55 | £1,693.55 | Con columna de saldo, casilla «Empiezas con £1,000.00 el 1 dic 2026». Sin ella avisa «Faltan los saldos de 1 extracto» y, al escribirlos, cuadra |
| 5. La misma nómina dos veces | £1,175.56 | £1,175.56 | «Ya hay una nómina de ese mes… ¿Esta la corrige?». Sin contestar, no cambia nada. Con «Sí, sustituirla» queda una y los sueldos siguen pagados |
| 7. Primer CSV | entra | entra | Pide solo el nombre de la cuenta y sigue. Desde «Subir» hay un botón «Importarlo» que lleva allí con el archivo ya elegido |
| 9. Las dos cifras del GST | £363.48 y £68.20 | iguales en los dos sitios | La Declaración y la Cuenta del GST dicen lo mismo; «Correcciones», £0.00 |

De paso vi arreglados el 2 (el ticket de la nevera ya pregunta, sin nada marcado) y el 6 (al anular, la línea vuelve a «Por revisar»).

Cancelar una nómina con el impuesto pagado se rechaza y dice dónde deshacerlo: «en Movimientos: ábrelo y elige «Cambiar categoría»».

---

## C. Los cambios que nadie había visto [demostrado, a 390 px en español y a 1280 px en inglés]

| | ¿Cuentas bien? | ¿Se entiende? | Lo que vi |
|---|---|---|---|
| 1. Cambiar el importe de un pago que ya paga una factura | Sí | Sí | Lo rechaza junto al importe y dice qué hacer. Descripción y fecha sí se cambian. Después de quitar el pago, deja cambiar el importe |
| 2. Efectivo de una caja del día | Sí | Sí, con un hueco (fallo 3) | No hay formulario. Explica los tres pasos, con «Eliminar» e «Ir a Cobros en caja». De £126.00 a £120.00, exacto. Si intento anular antes de borrar, me lo dice |
| 3. «Quitar el pago del banco» con pago escrito a mano | Sí | **No** (fallo 2) | Pregunta en vez de dar error, pero se contradice |
| 4. Factura pagada con dos líneas: anular y revisar de nuevo | Sí | Sí | Las dos líneas vuelven a «Por revisar». Al revisarla dice «Aún no está pagada». Al aprobarla: gasto £300.00 y deuda £300.00 |
| 5. Cierre del año con nóminas | Sí | Casi (fallo 4) | Ya no dice que no cuadra. «Nóminas y pagos cuadran: Hecho» |
| 6. Cancelar una nómina pagada como «Sueldos» | Sí: £8,722.00 antes y después | Sí | Las dos líneas vuelven a «Sueldos» y nada queda por revisar |

- El punto 4 **no se puede montar desde la pantalla** (fallo 1): las dos líneas las uní por la API.
- La otra cara del 6: si el sueldo entró directamente como «Pago de la nómina», al cancelarla vuelve a «Por revisar» y propone «Sueldos». Bien.

**Medidas.** En las 598 pantallas medidas nada se sale del ancho; en móvil, ningún toque baja de 44 px. **Consola:** solo errores 409, los que salen cuando la app pregunta o rechaza algo. No se notan en pantalla.

---

## Fallos, por gravedad

### 1. Una factura pagada en dos veces cuenta el gasto dos veces — ya estaba [leído]; importante
**Pasos [demostrado], `13-dos-pagos`:**
1. Factura de Harbour Coffee Roasters, £300, aprobada sin pagar.
2. Llegan del banco −£200 (día 14) y −£100 (día 20).
3. En «Por revisar» la línea dice «Puede pagar una factura pendiente» y a la vez propone «Compras de mercancía», con «Confirmar».
4. No hay forma de decir que sí la paga: buscar «factura», «harbour» o «HCR» no la ofrece.

| Camino | Sale | Debería salir |
|---|---|---|
| Confirmar lo que propone para la de £200 | gastos £500.00 y sigo debiendo £300.00 | gastos £300.00 y debo £100.00 |
| Luego, «Marcar como pagada» en la factura | banco **−£600.00**: apunta otro pago de £300, sin preguntar | banco −£300.00 |

- **Causa [leído]:** `src/modules/bank/suggestions.ts:52` solo une una línea con una factura del mismo importe exacto, y `LinePanel.tsx` no lista las facturas pendientes. En `fe93624` la condición era la misma.
- **Lo que ya funciona:** por dentro, el pago por partes está bien hecho (la API lo acepta y las cuentas salen). Falta la puerta en la pantalla.
- **Capturas:** `13-dos-pagos-es-001-lineas.png`, `-004-camino-1.png`, `-006-camino-2.png`

### 2. «Quitar el pago del banco» se contradice si el pago lo escribí yo — nuevo de esta ronda; medio
**Pasos [demostrado], `08-escrito` y `11-circulo`:** pago de £105 escrito en Movimientos, unido a su factura. Abrir la factura › «Quitar el pago del banco».
1. El primer aviso promete «la línea del banco vuelve a «Por revisar»». **No vuelve:** allí dice «No hay nada por revisar».
2. Acabo de decir que lo quite y pregunta «¿Es este su pago?» con el **sí ya marcado**. Si toco el botón verde, «Aprobar», la factura sigue pagada y dice «Pago guardado.».
3. Si digo «No, aún está por pagar», queda sin pagar y también dice «Pago guardado.».
4. Nadie avisa de que ese movimiento sigue contando como compra: gastos £210.00, e Inicio dice «Todo al día». Es correcto si son dos compras, pero no si lo que quería era soltarlo para corregirlo. Al volver a unirlo, baja a £105.00.

El aviso del punto C1 manda justo aquí.

- **Debería:** decir que el movimiento se queda en Movimientos y sigue contando, no traer marcado el sí, y que el botón y el aviso final digan lo que ha pasado.
- **Causa:** `ReviewClient.tsx:374-390` (promesa y aviso), `useBankLine.tsx:24` (marca el sí), `es.json:260` (texto).
- **Mismo texto falso al anular** una factura pagada así (`ReviewClient.tsx:402`): promete que la línea vuelve a «Por revisar» y se queda en «Compras». Las cuentas salen bien (£105.00).
- **Capturas:** `08-escrito-es-013…`, `-014…`, `11-circulo-es-002…`, `-003…`, `-004…`, `12-anular-es-001…`

### 3. Corregir la caja se puede quedar a medias sin que nadie lo diga — bajo
**[demostrado], `08-caja`:** tras «Eliminar» el efectivo sale solo «Movimiento eliminado.». Si lo dejo ahí, Inicio dice «Todo al día» con £126.00 de beneficio y la caja a £0.00. En los libros, esos £126 pasan a la cuenta de cobros con tarjeta pendientes, siendo efectivo.
- **Debería:** recordar en ese aviso que falta anular los cobros, con el enlace.
- **Causa:** `MovementsClient.tsx:250`.

### 4. En el cierre, Hacienda sale como un proveedor «Sin nombre» — bajo
**[demostrado], `09-cierre`:** en «Dinero que debes a proveedores» salen «Sin nombre · ITIS 2026-12 · £352.00» y «Sin nombre · Contributions 2026-12 · £200.00», en inglés dentro de la pantalla en español. El total es £678.00 cuando a proveedores debo £126.00. La suma es correcta; el título, no.
- **Causa:** `payroll/registration.ts:62-63` y `year-end/page.tsx:405`.

### 5. Si no hago caso y pongo «Sueldos» al impuesto, cuenta dos veces — bajo
**[demostrado], `05-hacienda`:** beneficio £8,590.00 en vez de £8,935.00, y sigo debiendo el impuesto. No avisa. Antes era el único camino; ahora hay que rechazar la propuesta buena.

### Detalles
- Nómina repetida: la pregunta trae su botón verde y debajo sigue otro verde, «Añadir a mis libros». Tocarlo solo repite la pregunta. Tras sustituirla, la cancelada sale encima de la buena. `PayRunsSection.tsx:176` y `187`.
- Factura anulada: queda el título «Pago» sin nada debajo. `ReviewClient.tsx:550-551`.
- Subir un CSV por «Subir» dice arriba «1 con problemas», y no lo hay.
- Factura pagada en dos veces: dice «Pagada… el 20 dic 2026: £300.00», como si fuera un solo pago.
- A 1280 px, con el error del importe a la vista, «Fecha» queda más abajo que «Importe». `movements.module.css:68`.
- En inglés, «The invoice is not paid again» se entiende como «no se vuelve a pagar».
- «Cash takings» sigue en inglés en Movimientos (ya estaba).

---

## Lo que no comprobé

- El lector real, Safari, un móvil físico y la base de datos real: todo fue en memoria.
- Contestar «No, es otro pago» a la nómina repetida.
- Un movimiento escrito a mano que paga una nómina: el aviso lo menciona, y solo probé con facturas.
- Sueldos pagados en enero, o a medias.
- Aprobar y bloquear el año: llegué hasta confirmar las listas.
- No volví a correr la base `fe93624`; donde digo «ya estaba» es por el código.
- Los fallos 8 (préstamo) y 10 (detalles del paquete) del informe anterior no entraban en este encargo.

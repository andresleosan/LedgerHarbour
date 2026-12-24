# Ronda B · pantallas (hallazgos del dueño)

Copia `formularios`, rama `b-pantallas`, desde `fe93624`. Nada subido, publicado ni instalado.
Capturas en `capturas-b-pantallas\`: `<hallazgo>-<pantalla>-antes|despues-390|1280.png`; `-en-` es inglés.
**[demostrado]** = ejecutado en la app compilada o en una prueba. **[leído]** = solo visto en el código.

## Qué hace ahora

| Nº | Ahora | Commit |
|---|---|---|
| 10 | Con un solo negocio aprobado y nada pendiente se entra directo en él, también desde la pantalla de espera. **[demostrado]** | `a04defb` |
| 8 | Avisa solo en la segunda. «Ver la otra» en el aviso, «Descartar» como botón principal y «Es otra: aprobar» al lado. Las repetidas no entran en «Aprobar las N». **[demostrado]** | `bb501b6` |
| 12 | «Parece que no es una factura» y tres salidas: extracto, descartar o sí es una factura. Sin preguntas hasta decir que sí. **[demostrado]** | `73d2fea` |
| 13 | «La foto no se lee bien» con «Hacer otra foto» primero; al escribir proveedor salen los parecidos («Meadow L» → Meadow Lane Dairy). **[demostrado]** | `2ef71dd` |
| 16 | El idioma elegido se recuerda en una cookie y vale para direcciones sin idioma. Con la sesión abierta, la portada lleva al negocio. La declaración del empleador sale en español. **[demostrado]** | `b1f0a32`, `161467c` |
| 7 | Subir dice «Descartada» o «Anulada» y las cuenta aparte («2 fuera de tus cuentas»). Documentos distingue «Anulada». **[demostrado]** | `bc9335d` |
| 11 | Sin GST + GST = total mientras se escribe y al revisar, calculado por el servidor con la misma suma que la factura. El número de GST se pide en el paso 1 si falta, y se guarda. **[demostrado]** | `2922035` |
| 18 | Las líneas que solo pueden pagar una factura entran en «Confirmar N seguras» (de 3 a 9 en el caso del informe). Dos candidatas, o dos líneas para la misma factura, no cuentan. El servidor lo comprueba otra vez. Siempre pregunta, y «Deshacer» quita el pago. Movimientos dice «Pago de factura». **[demostrado]** | `dad051a` |
| 15 | Sin atajo cuando solo hay una respuesta. «En efectivo» crea la caja en el momento. **[demostrado]** | `12b9a67` |
| 17 | Cada entrada dice proveedor o línea del banco, importe y enlaza. Un toque que dejaba dos apuntes se lee una vez. **[demostrado]** | `f762f79`, `8f51605` |
| 20 | «Este mes: £…» bajo el beneficio; no sale si el año empezó este mes. **[demostrado]** | `513e4c8` |
| 23 | «leche», «gasolina», «internet», «petrol»… encuentran su categoría en los dos idiomas. Primero las usadas hace poco, después compras y lo corriente; vehículos al final. **[demostrado]** | `33e7baf` |
| 22 | El primer extracto abre el año solo; antes de elegir archivo se dice qué año. **[demostrado]** | `6ec3a01` |
| 19 | «Todo para tu contable» está en Informes › Para tu contable, y ya no en Declaraciones. Documentos enseña la fecha del papel. **[demostrado]** | `e2bb256`, `bc9335d` |

## Para decidir

- **18, importes grandes.** El pago exacto de una única factura entra en «seguras» aunque pase de £1,000 (el alquiler de £1,200). El resto de líneas grandes sigue yendo de una en una.
- **16, cookie nueva** `lh-language`, solo al pulsar el idioma. No he tocado textos legales; mira si el aviso de privacidad debe citarla.

## Qué no hice

- **Elegir mes en la descarga (19):** el archivo se arma por año con balance, GST y activos; cortarlo por mes no sale barato.
- **Categorías en el idioma de la pantalla (16):** se guardan con el nombre del idioma en que se crearon y son datos del dueño. En inglés siguen en español.
- **Otras hojas de Declaraciones (16):** solo traduje la del empleador. Las demás, y los archivos descargados, siguen en inglés.
- **Detectar el idioma del móvil (16):** no se pedía; la primera visita sigue en inglés.
- **«Las más usadas» (23)** son las elegidas hace poco en ese navegador, no un recuento.

## Pruebas

Todo **[demostrado]**, salvo donde se dice:

- Unidades de lo tocado: 1387 pasan (antes de los últimos retoques de pantalla).
- E2E de las nueve carpetas pedidas: solo falló una de `sales` (la petición del total seguía viva al salir). Corregido; `sales`, `documents` y `navigation` repetidas y pasan.
- E2E vecinas (platform, auth-onboarding, setup, year, filings, gst, money-in-out…): 324 pasan y 2 fallaron por la fecha de subida en Documentos. Ahora está en «Más»; repetidas y pasan.
- `reader`: 14 pasan; la otra esperaba dos apuntes por línea, cambié la prueba y pasa.
- Pruebas existentes adaptadas al cambio: destino tras entrar, aprobación de negocio, facturas de venta, declaraciones, avisos de Inicio, orden de categorías, `auto-accept`.
- Sin hacer, porque se pidió parar: la pasada final de tipos, lint, unidades e integración sobre el último commit, y repetir juntas todas las e2e.

## Qué no comprobé

- Ni Firebase, ni producción, ni el paso por el proxy real. La vuelta a la dirección pública del 16 está probada solo con cabeceras inventadas.
- Las lecturas las daba un lector de mentira con papeles inventados.
- No hay captura «antes» propia de 11, 18-movimientos ni 16-empleador: son las del informe del dueño.
- La captura de Actividad a 1280 y la inglesa son de antes de poner el enlace en su propia línea.
- Las pruebas nuevas de 8, 11 y 18 no las vi fallar con el código viejo: usan datos que antes no existían. La de 16 sí.

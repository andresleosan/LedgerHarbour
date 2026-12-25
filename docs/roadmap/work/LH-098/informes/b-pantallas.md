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
- La pasada final de tipos, lint, unidades, integración y seguridad se hizo después, en la VPS: está al final de este informe. Falta repetir juntas todas las e2e, sobre la unión.

## Qué no comprobé

- Ni Firebase, ni producción, ni el túnel real. La redirección del 16 se probó después con el código real de Pages y del Worker: está al final.
- Las lecturas las daba un lector de mentira con papeles inventados.
- No hay captura «antes» propia de 11, 18-movimientos ni 16-empleador: son las del informe del dueño.
- La captura de Actividad a 1280 y la inglesa son de antes de poner el enlace en su propia línea.
- Las pruebas nuevas de 8, 11 y 18 no las vi fallar con el código viejo: usan datos que antes no existían. La de 16 sí.

---

# Pasada final en la VPS (24 y 25-12-2026)

Copia `/root/LedgerHarbour-ronda-b/pantallas`, rama `b-pantallas`. Último commit: `6b9ae755`. Hay dos commits nuevos y los dos cambian solo pruebas: el código de la app es el de `0a78e2c2`. Sin subir.

## Pruebas

Todo **[demostrado]**. Ninguna prueba omitida.

| Qué | Resultado |
|---|---|
| Tipos y lint, sobre `6b9ae755` | pasan |
| Unidades | 2251 pasan (214 archivos) |
| Integración: `invoices`, `sales` | 202 pasan; en la primera vuelta falló 1 |
| Integración: `documents`, `experience`, `accounting`, `filings` | 193 pasan |
| Seguridad | 243 pasan y 6 fallaron, todas en un archivo. Corregido, ese archivo y otros dos pasan (58). La carpeta entera no se repitió |
| Aceptación (no se pedía) | 152 pasan |

## Fallos encontrados

### 1. La ruta nueva del total no estaba en la tabla de permisos

- `GET sales/invoices/quote` (hallazgo 11) no aparecía en `tests/security/route-access-matrix.test.ts`, la tabla que dice quién puede usar cada ruta. De ahí las 6 pruebas falladas.
- La ruta ya estaba protegida: exige `edit_finance`, lo mismo que crear la factura. Faltaba declararlo.
- Arreglo: está en la tabla con las de editar, y tiene una petición de ejemplo (`6b9ae755`). La tabla comprueba ahora que dueño y administradores entran, y que contable y lector reciben un 403. Permisos sin cambios.

### 2. Una prueba de la factura repetida fallaba al azar

- Es «shows a possible duplicate…», de `invoice-auto-accept.test.ts` (hallazgo 8).
- Causa: la app avisa en la que llegó después. La prueba guarda las dos tan seguidas que pueden caer en el mismo milisegundo; entonces decide el identificador, que es al azar.
- La app no falla: incluso con empate avisa en una sola de las dos, siempre la misma. **[leído]**
- Arreglo: la prueba da a la primera una hora anterior (`ecd5009b`).
- Repetida 100 veces: antes fallaba en 41; ahora, en ninguna. **[demostrado]**

## La redirección de idioma

**No encontré ningún fallo que arreglar; `src/middleware.ts` queda igual.**

Cómo lo miré: el código de Pages y del Worker del repositorio (`docs/roadmap/work/LH-029/cloudflare/`) delante de la app compilada, con Next creyendo que escucha en `0.0.0.0` como en el contenedor, y un Chromium abriendo `https://ledgerharbour.pages.dev` apuntado a ese montaje. El túnel y el servicio VPC eran simulados.

| Duda | Resultado |
|---|---|
| ¿Manda al host interno? | No, aunque el túnel cambie `Host` a `127.0.0.1:3199`: el Worker pone el host público en `x-forwarded-host`. **[demostrado]** Solo pasaría si el túnel quitara esa cabecera y además cambiara `Host`. En ese caso tampoco se podría entrar en la app (error 500). **[demostrado]** Y en producción se entra, según LH-029. **[leído]** |
| ¿Hace un bucle? | No: 1 a 3 saltos, también con sesión abierta, sesión caducada, `/portfolio` sin sesión y `/login/`. **[demostrado]** |
| ¿Acepta un host inventado? | Por Pages no: el Worker pisa la cabecera, y otro dominio recibe 404. Tampoco con `//evil.example`, `/\evil.example` ni `/%5Cevil.example`. **[demostrado]** Quien llegue directo al puerto del origen sí puede inventarlo, pero solo se redirige a sí mismo, y ese puerto solo escucha en la propia VPS. **[leído]** |
| ¿Se guarda en caché? | No: es un 307 y Pages le pone `private, no-store`. Al pasar a inglés, la misma dirección sale en inglés. **[demostrado]** |
| ¿Y si el túnel dijera `http`? | La redirección saldría con `http://`, pero Chromium la abre en `https://`. **[demostrado]** en Chromium; no probado en Safari ni Firefox. |

### Qué comprobar tras publicar

Desde cualquier terminal. Solo lee:

```bash
curl -sS -o /dev/null -D - -H 'Cookie: lh-language=es' -H 'Sec-Fetch-Dest: document' 'https://ledgerharbour.pages.dev/login?prueba=1' | grep -iE '^(HTTP|location|cache-control)'
```

Debe salir `307`, `location: https://ledgerharbour.pages.dev/login?prueba=1&locale=es` y `cache-control: private, no-store`.

- Si `location` lleva `127.0.0.1`, `0.0.0.0` u otro host: volver a la versión anterior. Quien eligió español no puede abrir direcciones sin idioma.
- Si empieza por `http://`: no corta el paso en Chromium, pero hay que revisar qué hace el túnel con `x-forwarded-proto`.

Después, en el móvil: elegir Español, cerrar y abrir `https://ledgerharbour.pages.dev`. Debe salir en español y, con la sesión abierta, dentro del negocio.

## Choques al unir

Calculados con `git merge-tree` el 25-12 a las 00:32 UTC. **[demostrado]**

- `b-compras` y `urgente-cuentas`: `invoice-review-service.ts`.
- `b-deshacer`: `capture.module.css`, `paper-text.ts`, `home.module.css`, `invoice-review-service.ts`, `CategoryPicker.tsx`.
- `b-libros`: `MovementsClient.tsx`, `ImportClient.tsx`, `api/…/movements/route.ts`, `en.json`, `es.json`, `bank/review.ts`, `bank/suggestions.ts`.
- `b-lector`: ninguno.

El delicado es `bank/review.ts` con `suggestions.ts`: ahí se decide qué líneas entran en «Confirmar N seguras».

## Sin comprobar

- El túnel y el servicio VPC reales: para eso es la orden de arriba.
- Las nueve carpetas de navegador no se repitieron: no cambió código de la app. Solo corrió `tests/e2e/smoke` (2 de 2).
- Las dos decisiones pendientes del dueño siguen abiertas: los importes grandes (18) y la cookie en el aviso de privacidad (16). No hay nuevas.

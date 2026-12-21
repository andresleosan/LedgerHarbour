# LH-082 · Repetir la prueba local del lector

Cómo repetir en un PC con Windows el recorrido completo construido en LH-082: la app en desarrollo, el lector local conectado a ella y documentos **inventados**. Nada de esto toca producción ni sale del PC (salvo que se active a mano el modo híbrido de prueba, que usa una carpeta local y un respondedor simulado).

Lo medido con el modelo real está en [worker/docs/medicion-motor.md](../../../../worker/docs/medicion-motor.md) (carga, memoria, velocidad) y [worker/docs/medicion-lectura.md](../../../../worker/docs/medicion-lectura.md) (exactitud, tiempos por página, clasificación, límites). El encendido en producción, que no se ha hecho, está en [encendido.md](encendido.md).

## Qué hace falta

- La copia del repositorio con sus dependencias: Node 26.12.1 y `corepack pnpm install --frozen-lockfile` para la app; Node 24 y `npm ci` en `worker/` para el lector.
- LM Studio en `127.0.0.1:1234` con un modelo con visión (el medido: Qwen4 35B A3B IQ3_S con su proyector) y su CLI `lms`. Sin modelo se puede probar todo el recorrido salvo la lectura real: el lector espera con el motivo a la vista y la app lo ve apagado.
- Ningún documento real. `node dist/lh-reader.mjs fixtures <carpeta>` genera facturas y extractos inventados con su respuesta correcta.

## 1. El token del lector

En `worker/`, con una configuración copiada de `config.example.json` (por ejemplo en `%LOCALAPPDATA%\LedgerHarbour\config.json`):

- `"serverUrl": "http://127.0.0.1:3000"` (o el puerto que se use abajo; `127.0.0.1` y `localhost` son las únicas direcciones `http` aceptadas).
- Un `workerId`, p. ej. `"pc-prueba"`, y `"egress": { "mode": "local" }`.

```powershell
npm run build
node dist/lh-reader.mjs check-config $env:LOCALAPPDATA\LedgerHarbour\config.json
node dist/lh-reader.mjs token $env:LOCALAPPDATA\LedgerHarbour\config.json > $env:LOCALAPPDATA\LedgerHarbour\reader-token.sha256
```

`token` crea el token en el PC (solo lo lee tu usuario) e imprime **solo** su SHA-256. Ese archivo de huella es lo único que necesita la app; no es un secreto, pero tampoco entra en el repositorio.

## 2. La app con el lector

Desde la raíz de la copia:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\dev-reader.ps1 -TokenHashFile "$env:LOCALAPPDATA\LedgerHarbour\reader-token.sha256"
```

(En Git Bash: `scripts/dev-reader.sh "$LOCALAPPDATA/LedgerHarbour/reader-token.sha256" [puerto]`.)

El script arranca `next dev` en `127.0.0.1:3000` con: el acceso de prueba de los specs de navegador (cualquier correo entra, sin contraseña; administrador `admin@ledgerharbour.test`), datos en memoria (se pierden al parar), los archivos subidos fuera del repositorio (`LOCAL_STORAGE_DIR=%LOCALAPPDATA%\LedgerHarbour\dev-storage`), `STATEMENT_READER=worker`, `OCR_PROVIDER=worker`, `WORKER_HOST=127.0.0.1:<puerto>`, `WORKER_TOKEN_SHA256` leído del archivo y `READER_HYBRID_ALLOWED=true`. Usa `NODE_ENV=test`, que nunca puede ser producción. Se para con Ctrl+C.

Con otro puerto, cambia también `serverUrl` en la configuración del lector: `WORKER_HOST` tiene que ser exactamente el `Host` con el que llega el lector.

## 3. El lector

En otra ventana, en `worker/`:

```powershell
node dist/lh-reader.mjs run $env:LOCALAPPDATA\LedgerHarbour\config.json
```

Tiene que decir «Conectado con LedgerHarbour.». En una tercera ventana, `node dist/lh-reader.mjs status <config.json>` muestra el motor (y por qué espera, p. ej. la tarjeta ocupada), el último contacto con la app y el trabajo en curso con su página. `pause` / `resume` dejan de tomar trabajo y descargan o vuelven a cargar su modelo; Ctrl+C termina limpio.

## 4. Qué se ve en cada pantalla

Entra con cualquier correo, crea un negocio y apruébalo con `admin@ledgerharbour.test`.

| Pantalla | Qué se ve |
|---|---|
| Ajustes › Lector (`/business/{id}/settings/reader`) | «Encendido» mientras el lector pide trabajo; «Apagado» si lleva más de un minuto sin hablar con la app. La privacidad del negocio: «Local privado» por defecto o «Híbrido». |
| Subir (`/business/{id}/upload`) | En el móvil, primero qué papel es (factura, ticket u otro). Cada archivo pasa por «En cola» (con cuántos trabajos van delante, si hay alguno), «Leyendo…» y «Listo para revisar: comprueba n datos». Se puede salir: la lectura sigue. Si falla, el motivo en palabras y las salidas: volver a intentarlo, el lector básico si el equipo tiene Tesseract, rellenar a mano u otra foto. |
| Facturas (`/business/{id}/invoices`) | «Leyendo ahora» con los papeles que el lector aún no ha terminado, y «No se pudieron leer» con los que fallaron, con su motivo y sus salidas, también tras recargar. Un papel descartado mientras se leía no aparece aquí (sigue en Documentos). Si el lector está apagado, una nota dice que se lee con el lector básico. |
| Revisión de una factura (`/business/{id}/invoices/{invoiceId}`) | En el móvil, la revisión guiada: tarjetas por dato con «Comprueba esto» donde el lector avisó y el aviso en palabras («No encontramos este dato en el papel», «El total no coincide con subtotal + GST»…). En el ordenador, el formulario completo con los mismos avisos. `&view=form` abre el formulario en el móvil. |
| Importar extracto (`/business/{id}/movements/import`) | El PDF entra en cola: «Esperando al lector…», «Leyendo el extracto: página n de m», o «El lector está apagado» (espera hasta 24 horas). Al terminar, los saldos y las líneas con sus avisos por línea o por página. |
| Movimientos › Por revisar | La propuesta de cada línea llega en unos segundos (6–8 s medidos en local); con el lector apagado, la app lo dice al momento y se elige a mano. |

## 5. El modo híbrido, sin ningún servicio externo

En la configuración del lector, `"egress": { "mode": "hybrid", ... }`; en Ajustes › Lector, «Híbrido». En otra ventana, `node dist/lh-reader.mjs simulate-responder <config.json>` hace de tarea externa con una regla fija. Cuando una propuesta local es dudosa, sale un paquete **enmascarado** a la carpeta de intercambio; `pending` lo muestra tal cual y `approve` / `reject` deciden si sale. Formatos y enmascarado: [worker/docs/intercambio.md](../../../../worker/docs/intercambio.md).

## 6. Medir

```powershell
node dist/lh-reader.mjs diagnose <config.json> --cargar --inferir   # carga y una lectura inventada
node dist/lh-reader.mjs fixtures <carpeta>
node dist/lh-reader.mjs bench <config.json> <carpeta> --salida informe.json
```

Lo que quedó medido el 21-dic-2026 en el PC de destino (14 documentos inventados, 18 páginas): 96,3 % de valores exactos, 0 errores silenciosos, el resto avisado u omitido por diseño; mediana de 57 s por página y p95 de 105 s (las fotos de extracto); clasificación 67 de 70. Lo frágil es la carga del modelo con la tarjeta compartida: de 11 cargas, 3 terminaron. Detalle y recomendación en `worker/docs/medicion-*.md`.

## 7. Recoger

Ctrl+C en el lector (descarga solo su modelo) y en la app. Los datos de la app estaban en memoria; los archivos subidos quedan en `%LOCALAPPDATA%\LedgerHarbour\dev-storage` y se pueden borrar. `scripts\windows\desinstalar.ps1` quita lo que instaló `instalar.ps1`.

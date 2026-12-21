# LH-082 · Repetir la prueba local del lector

Cómo repetir en un PC con Windows el recorrido completo construido en LH-082: la app en desarrollo, el lector local conectado a ella y documentos **inventados**. Es el procedimiento que funcionó el 21-dic-2026 (resultado al final). Nada de esto toca producción ni sale del PC (salvo que se active a mano el modo híbrido de prueba, que usa una carpeta local y un respondedor simulado).

Lo medido con el modelo real está en [worker/docs/medicion-motor.md](../../../../worker/docs/medicion-motor.md) (carga, memoria, velocidad) y [worker/docs/medicion-lectura.md](../../../../worker/docs/medicion-lectura.md) (exactitud, tiempos por página, clasificación, límites). El encendido en producción, que no se ha hecho, está en [encendido.md](encendido.md).

## Qué hace falta

- La copia del repositorio con sus dependencias: Node 26.12.1 y `corepack pnpm install --frozen-lockfile` para la app; Node 24 y `npm ci` en `worker/` para el lector.
- El motor: el lector arranca y para su propio `llama-server` (`runtime.engine: "llama-server"`, el de `config.example.json`), con el `llama-server.exe` firmado y las bibliotecas CUDA que trae la instalación de LM Studio (no hace falta abrir LM Studio), y el modelo con visión medido (Qwen4 35B A3B IQ3_S con su proyector) en `%USERPROFILE%\LedgerHarbour-Models`. LM Studio (`runtime.engine: "lmstudio"`) queda de reserva. Sin modelo se puede probar todo el recorrido salvo la lectura real: el lector espera con el motivo a la vista y la app lo ve apagado.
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

Arranca su `llama-server` (unos 11–13 s con el modelo ya en la caché del disco) y tiene que decir «Conectado con LedgerHarbour.». En una tercera ventana, `node dist/lh-reader.mjs status <config.json>` muestra el motor (y por qué espera, p. ej. la tarjeta ocupada), el último contacto con la app y el trabajo en curso con su página. `pause` / `resume` dejan de tomar trabajo y descargan o vuelven a cargar su modelo; Ctrl+C termina limpio.

### Siempre encendido: la bandeja

En vez de los pasos 2 y 3 a mano, `powershell -NoProfile -ExecutionPolicy Bypass -File worker\scripts\windows\instalar-bandeja.ps1` registra la tarea «LedgerHarbour Bandeja» (al iniciar sesión, 30 s de retraso, sin administrador) y abre un icono junto al reloj que arranca sin ventanas la app local y el lector, los vuelve a arrancar si se caen y hace de interruptor: clic izquierdo pausa (el lector para su `llama-server`: la tarjeta queda libre) o reanuda. La pausa se conserva al reiniciar. Detalles, colores del icono, menú y registros: [worker/README.md](../../../../worker/README.md#bandeja-y-arranque-automático).

Comprobado el 21-dic-2026 en el PC de destino:

- Tras `Start-ScheduledTask` (lo mismo que hace el inicio de sesión, sin el retraso): app arrancando a los 2 s, lector a los 6 s, modelo cargando a los 10 s y «Encendido: listo para leer» a los 22 s. `status`: «En marcha: sí», «Motor: listo en tarjeta gráfica (parcial)», «Último contacto con la app: … correcto». `GET /login` 200. Ni la bandeja ni sus hijos tienen ventana.
- Pausa desde la bandeja: «Pausa: sí», «Motor: parado» y ningún `llama-server.exe` a los 14 s (lo que quedaba de la espera de trabajo en curso). Reanudar: motor listo a los 13 s, con un `llama-server` nuevo hijo del lector.
- Pausa, Salir y volver a abrir: arranca en pausa y no carga el modelo.
- Salir: en 12 s, ninguno de los 15 procesos que había lanzado la bandeja sigue vivo, ningún `llama-server.exe`, el puerto 3000 cerrado y el bloqueo del lector liberado.
- Con el puerto 3000 ocupado por otro programa, «Arrancar la app local» no arranca nada y lo dice.

## 4. Qué se ve en cada pantalla

Entra con cualquier correo, crea un negocio y apruébalo con `admin@ledgerharbour.test`.

| Pantalla | Qué se ve |
|---|---|
| Ajustes › Lector (`/business/{id}/settings/reader`) | «Encendido» mientras el lector pide trabajo; «Apagado» si lleva más de un minuto sin hablar con la app. La privacidad del negocio: «Local privado» por defecto o «Híbrido». |
| Subir (`/business/{id}/upload`) | En el móvil, primero qué papel es (factura, ticket u otro). Cada archivo pasa por «En cola» (con cuántos trabajos van delante, si hay alguno), «Leyendo…» y «Listo para revisar: …» con lo que queda: «falta 1 dato y comprueba 3» si un dato obligatorio quedó vacío, «comprueba n datos» si todo se leyó pero hay que mirarlo, y «se leyó todo» solo si no falta nada ni hay avisos. Se puede salir: la lectura sigue. Si falla, el motivo en palabras y las salidas: volver a intentarlo, el lector básico si el equipo tiene Tesseract, rellenar a mano u otra foto. |
| Facturas (`/business/{id}/invoices`) | «Leyendo ahora» con los papeles que el lector aún no ha terminado, y «No se pudieron leer» con los que fallaron, con su motivo y sus salidas, también tras recargar. Un papel descartado mientras se leía no aparece aquí (sigue en Documentos). Si el lector está apagado, una nota dice que se lee con el lector básico. |
| Revisión de una factura (`/business/{id}/invoices/{invoiceId}`) | En el móvil, la revisión guiada: tarjetas por dato con «Comprueba esto» donde el lector avisó y el aviso en palabras («No encontramos este dato en el papel», «El total no coincide con subtotal + GST»…). En el ordenador, el formulario completo con los mismos avisos. `&view=form` abre el formulario en el móvil. |
| Importar extracto (`/business/{id}/movements/import`) | El PDF entra en cola: «Esperando al lector…», «Leyendo el extracto: página n de m», o «El lector está apagado» (espera hasta 24 horas). Al terminar, los saldos y las líneas con sus avisos por línea o por página. |
| Movimientos › Por revisar | La propuesta de cada línea llega en unos segundos (6–8 s medidos en local); con el lector apagado, la app lo dice al momento y se elige a mano. |

## 5. El modo híbrido, sin ningún servicio externo

En la configuración del lector, `"egress": { "mode": "hybrid", ... }`; en Ajustes › Lector, «Híbrido». En otra ventana, `node dist/lh-reader.mjs simulate-responder <config.json>` hace de tarea externa con una regla fija. Cuando una propuesta local es dudosa, sale un paquete **enmascarado** a la carpeta de intercambio; `pending` lo muestra tal cual y `approve` / `reject` deciden si sale. Formatos y enmascarado: [worker/docs/intercambio.md](../../../../worker/docs/intercambio.md).

## 6. Con papeles propios y un navegador aparte

La prueba del 21-dic-2026 se hizo así: la app con `scripts/dev-reader.ps1`, el token creado con `lh-reader token`, el lector con `lh-reader run` y el motor `llama-server`, y un **guion de Chrome externo** (fuera del repositorio) que entra en la app en un Chrome aparte, sube cada papel, espera a que la pantalla diga «Listo para revisar» y guarda capturas y valores leídos en una carpeta de `%LOCALAPPDATA%`, **fuera del repositorio**. Con documentos reales, esa carpeta y `dev-storage` contienen datos reales: no se copian a ningún sitio, no entran en git y conviene borrarlas al terminar.

## 7. Medir

```powershell
node dist/lh-reader.mjs diagnose <config.json> --cargar --inferir   # carga y una lectura inventada
node dist/lh-reader.mjs fixtures <carpeta>
node dist/lh-reader.mjs bench <config.json> <carpeta> --salida informe.json
```

Lo que quedó medido el 21-dic-2026 en el PC de destino con documentos inventados (14 documentos, 18 páginas; `worker/docs/medicion-*.md`): con el motor `llama-server`, 655 campos exactos, 26 avisados y 1 silencioso de 682 (una fecha en una foto muy borrosa que el modelo lee igual dos veces, también con LM Studio: es del modelo, no del motor), 11,5 s por página de mediana y 28,8 s el p95, banco completo en 6 min. La carga dejó de ser lo frágil: 10 de 10 con `llama-server` frente a 2 de 5 con LM Studio en la misma sesión.

## 8. Recoger

Ctrl+C en el lector (descarga solo su modelo) y en la app; con la bandeja, «Salir» en su menú. Los datos de la app estaban en memoria; los archivos subidos quedan en `%LOCALAPPDATA%\LedgerHarbour\dev-storage` y se pueden borrar. `scripts\windows\desinstalar.ps1` quita lo que instaló `instalar.ps1`.

## Resultado de la prueba del 21-dic-2026

Con el procedimiento de arriba y papeles reales del operador, solo en modo local. Ningún valor de esos papeles se copia aquí.

- **Cuatro fotos de papeles** (una nota de recogida, una factura y dos tickets): cada una leída en modo local en **15–29 s**, **sin ningún valor incorrecto sin aviso**.
- Un **total escrito a mano** no se leyó: quedó vacío, para rellenarlo. Aquí apareció el fallo de la pantalla de subida, que decía «Listo para revisar: se leyó todo»; corregido en este lote (ahora dice cuántos datos faltan y cuántos hay que comprobar).
- Un **papel con dos resguardos** dio como total la suma de ambos, **con aviso**.
- **Un extracto real de 6 páginas con capa de texto.** Primera pasada: **413 s, 70 filas, 27 avisos y saldos sin cuadrar**. Tras el lector por posiciones y tres rondas de ajuste: **85 movimientos, 0 avisos, saldos que cuadran al penique, periodo y saldos leídos, ~10 s**.
- **Modo híbrido**: probado **solo con datos inventados** y el respondedor simulado: propuesta local con segunda opinión pendiente → paquete enmascarado aprobado a mano → respuesta → «ayuda externa».
- **Nada de los documentos reales salió del equipo ni entró en el repositorio.**
- **Motor**: **10 de 10** cargas con `llama-server` frente a **2 de 5** con LM Studio (`worker/docs/medicion-motor.md`).

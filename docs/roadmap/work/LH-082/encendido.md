# LH-082 · Encender el lector local en producción

**Hecho el 21-dic-2026, con el «sí» del operador en la conversación de esa fecha.** PC del lector: el del operador, en Jersey (fila nueva en `data-location.md`). Migraciones 0027 y 0028 aplicadas con ensayo y copia previos y huella registrada para el publicador; `main` publicado y verificado; entrada solo para `/api/worker/` por Tailscale con la cabecera Host intacta (la entrada pública responde 404); `WORKER_TOKEN_SHA256`, `WORKER_HOST` y `STATEMENT_READER=worker` en el entorno de producción y `OCR_PROVIDER=worker` en su Compose, con copias de los dos archivos antes del cambio; el lector del PC apunta a producción y arranca con Windows desde la bandeja. `READER_HYBRID_ALLOWED` sigue sin poner: el híbrido está apagado en producción. Pendiente: la primera lectura de prueba con un documento inventado desde una cuenta real (paso 8). Los pasos de abajo quedan como guía para repetirlo en otro PC o servidor.

Es la fase D de [plan.md](plan.md), puesta al día con lo construido. Cada paso pide su «sí» del operador, por separado y por escrito en la ficha, antes de hacerlo. Un paso sin su «sí» no se hace, aunque el anterior haya salido bien. Los nombres de equipo, de host y de token de este documento son ejemplos (`reader.example.ts.net`, `pc-lector`): los reales no entran en el repositorio.

## Antes de empezar: lo que tiene que estar decidido

| Pregunta | Quién | Si no hay respuesta |
|---|---|---|
| ¿En qué país está el PC del lector? Tiene que estar en Jersey, el Reino Unido o el EEE (SEC-4). | Operador | No se enciende. |
| ¿El motor del PC es fiable? Hoy la carga del modelo se atasca a menudo con la tarjeta compartida ([medicion-lectura.md](../../../../worker/docs/medicion-lectura.md), punto 6). | Operador, con la medición | No se enciende para facturas ni extractos de clientes. |
| ¿Se permite el modo híbrido en este servidor? | Operador | `READER_HYBRID_ALLOWED` sin poner: todo se queda en el PC. |
| ¿Cuánto espera una factura al lector? | Operador | 24 horas (`INVOICE_READ_TIMEOUT_SECONDS` sin poner). Era 1 hora hasta el 24-dic-2026. |

## Los pasos

### 1. Dónde está el PC · «sí» del operador

El operador dice el país y se anota como fila nueva en `docs/roadmap/work/self-service/data-location.md` («lector local en el PC del negocio»). Fuera de Jersey, el Reino Unido o el EEE, se para aquí.

En el PC: disco cifrado con BitLocker, una cuenta de Windows para el lector y el token en un archivo que solo esa cuenta lee (lo crea `lh-reader token`).

Lo que el PC guarda (por eso el cifrado): el token; en la carpeta de datos, `estado.json`, el bloqueo de instancia, la bandera de pausa y un registro sin contenido (identificadores, tiempos, páginas y códigos); los borradores de `read` (lecturas completas, cifradas con DPAPI de esa cuenta, caducan a los 30 días); y, solo en modo híbrido, el registro de salida y las carpetas `outbox/` e `inbox/`. Los documentos que llegan de la app se leen en memoria y no se escriben en el disco del PC; lo que el PC conserva de ellos es solo lo de los borradores de `read`, que son lecturas hechas a mano en el propio PC.

### 2. El tope de 20 páginas · «sí» del operador

El tope de 20 páginas por PDF tiene que estar blindado antes de encender cualquier lector (pendiente de LH-080). Se comprueba que está en `main`.

### 3. Migraciones 0027 y 0028 en la base de producción · «sí» del operador

Van **antes** de publicar el código, como pide [production-activation.md](../../../production-activation.md#migraciones-y-rollback): el código de LH-082 lee y escribe estas tablas y `db:check` (`checkAllMigrations`) falla mientras falte alguna. Las dos solo añaden: la versión publicada de la app funciona igual con ellas aplicadas.

1. Copia de la base y ensayo de las dos migraciones sobre la copia.
2. Aplicar, en orden y con el runner (`pnpm db:migrate`) o con su SQL y su fila de `ledgerharbour_schema_migrations` en la misma transacción:
   - `src/db/migrations/0027_worker_jobs.sql`: la tabla `worker_jobs` (la cola). Vuelta atrás: `src/db/migrations/rollback/0027_worker_jobs_down.sql`.
   - `src/db/migrations/0028_worker_reader_signals.sql`: la columna `worker_jobs.result` y la tabla `worker_readers`, para que varios procesos de la app vean lo mismo. Vuelta atrás: `src/db/migrations/rollback/0028_worker_reader_signals_down.sql` (se deshace antes que 0027).
3. Dar al rol con el que corre la app `SELECT`, `INSERT` y `UPDATE` sobre `worker_jobs` y `worker_readers`. No `DELETE`: la app nunca borra filas.
4. Comprobar con `pnpm db:check` que las dos están registradas, con sus tablas, la columna y el índice único de trabajo activo.

Qué guardan:

- `worker_jobs`: tipo de trabajo, a qué se refiere, estado, intentos, plazo y página, y un código fijo cuando falla. Mientras un trabajo de **propuesta de línea** está activo (40 s como mucho), `payload` lleva su entrada: fecha, descripción e importe de la línea del extracto, la nota del dueño y las opciones entre las que elegir; se vacía al terminar. `result` lleva la respuesta de esa propuesta (la opción, un motivo corto, el texto de la regla y de dónde salió) desde que termina hasta que la petición que la espera la recoge, dos minutos como mucho. Facturas y extractos nunca dejan su documento ni su lectura en la tabla.
- `worker_readers`: el identificador de cada lector y la última vez que habló con la app.

### 4. Publicar el código · «sí» del operador

Solo con el paso 3 hecho. `main` en verde con la verificación de lote. Con las variables de los pasos 6 y 7 sin poner, nada cambia para quien usa la app: las rutas `/api/worker/v1/*` responden 404 y la pantalla «Lector» de Ajustes dice «Sin configurar».

**El lector se actualiza junto con la app.** El contrato gana dos campos opcionales en la entrada de una propuesta de línea (`privateNames` y `scope` en `lineProposalInputSchema`): un lector anterior no los conoce y rechaza esas propuestas. Un lector nuevo acepta también los trabajos de la app anterior, así que el orden seguro es actualizar el programa del PC (paso 6) antes de publicar, o en la misma ventana con el lector en pausa (`lh-reader pause`) hasta que la app nueva esté arriba.

Varios procesos de la app (más de una instancia de `next start` sobre la misma base) pueden compartir la cola con PostgreSQL: el estado del lector, las esperas de «Por revisar» y los finales de cada trabajo se apoyan en la base (0028), y de dos finales a la vez solo uno escribe. Con `PERSISTENCE_MODE=memory` (solo desarrollo) todo vive en un proceso.

### 5. La red · «sí» del operador

- El PC solo abre conexiones salientes hacia la app, por el tailnet. La app nunca llama al PC.
- Publicar el puerto de la app en el tailnet con un nombre propio (en el ejemplo, `reader.example.ts.net`).
- Bloquear `/api/worker/` en la entrada pública (Cloudflare). Aunque llegara, la app solo responde a esas rutas cuando la petición entra por el host de `WORKER_HOST` y trae el token.
- **La cabecera `Host` tiene que llegar intacta a la app.** La app compara el `Host` de la petición con `WORKER_HOST` (no mira `X-Forwarded-Host`, que escribe quien llama). Si entre el tailnet y la app hay un proxy (`tailscale serve`, Caddy), tiene que conservar el `Host` con el que llegó el lector, puerto incluido si no es el de por defecto. Si lo reescribe a otro valor, las rutas responden 404 como si no existieran.
- Una regla del tailnet deja al PC llegar solo a ese puerto de la app.

### 6. Instalar el programa en el PC · «sí» del operador

En el PC, desde `worker/` ([README](../../../../worker/README.md)):

1. `npm ci` y `npm run check`. El lector arranca y para su propio `llama-server` en `127.0.0.1` (`runtime.engine: "llama-server"`, el del ejemplo; usa el ejecutable firmado que trae LM Studio, sin abrir LM Studio). LM Studio con `runtime.engine: "lmstudio"` queda como alternativa. Detalles en el README del lector («Motor local»).
2. `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\instalar.ps1 -WhatIf`, y después sin `-WhatIf` (con `-TareaInicio` si debe arrancar con la sesión).
3. En `%LOCALAPPDATA%\LedgerHarbour\config.json`: `serverUrl` con `https://reader.example.ts.net` (el nombre real del paso 5), un `workerId` y `egress.mode: "local"`. Comprobar con `node dist/lh-reader.mjs check-config <config.json>`.
4. `node dist/lh-reader.mjs token <config.json>`: crea el token en el PC e imprime **solo** su SHA-256. Esa huella es lo único que viaja a la app.
5. `node dist/lh-reader.mjs diagnose <config.json> --cargar --inferir`: tiene que decir «Carga correcta: sí» e «Inferencia verificada: sí» con la factura inventada.

### 7. Las variables de la app · un «sí» por bloque

En `production.env` de la VPS, nunca en el repositorio. La comprobación de producción (`src/modules/config/production-gate.ts`) no deja arrancar la app con `worker` si falta o está mal formado alguno de los dos primeros.

| Variable | Valor | Para qué |
|---|---|---|
| `WORKER_TOKEN_SHA256` | La huella del paso 6.4: 64 caracteres hexadecimales en minúsculas. Una sola: con dos, una versión anterior de la app no arranca. | Abre las rutas del lector a quien traiga el token. La app nunca ve el token. |
| `WORKER_TOKEN_SHA256_NEXT` | Solo mientras se cambia de token sin parar el lector: poner aquí la huella nueva y reiniciar la app, cambiar el token en el PC, pasar la huella nueva a `WORKER_TOKEN_SHA256` y quitar esta. | Las rutas aceptan los dos tokens mientras dura el cambio. |
| `WORKER_HOST` | El host exacto por el que llega el lector, p. ej. `reader.example.ts.net` (con `:puerto` si no es el de por defecto), en minúsculas. | Las rutas solo responden a peticiones que entran por ese host. |
| `STATEMENT_READER` | `worker` | Extractos en PDF y propuestas de «Por revisar» por el lector. Excluye `vertex`: uno u otro, nunca los dos. |
| `OCR_PROVIDER` | `worker` | Facturas por la cola del lector; si el lector lleva más de 24 horas sin dar señal al subir, lee Tesseract. |
| `INVOICE_READ_TIMEOUT_SECONDS` | Opcional, de 10 a 604800 (7 días); 86400 (24 horas) si no se pone. | Lo que espera una factura en cola, todos los intentos incluidos. Después falla limpia y el dueño elige. |
| `READER_HYBRID_ALLOWED` | Sin poner (o `true` solo con su «sí» aparte). | Con `true`, cada negocio puede elegir «Híbrido» en Ajustes › Lector; el PC sigue teniendo la última palabra con su `egress.mode`. |

`LOCAL_STORAGE_DIR` **no se pone en producción**: solo sirve en desarrollo para guardar los archivos subidos fuera de la copia del repositorio. Producción usa R2 (`STORAGE_MODE=r2`).

Orden recomendado: primero `WORKER_TOKEN_SHA256` y `WORKER_HOST` (las rutas se abren, pero nada se envía al lector); comprobar el paso 8; después `STATEMENT_READER=worker` y `OCR_PROVIDER=worker`, cada uno con su «sí».

### 8. Primera conexión · «sí» del operador

En el PC, `node dist/lh-reader.mjs run <config.json>` tiene que decir «Conectado con LedgerHarbour.» y `status <config.json>` mostrar el motor listo y el último contacto con la app. En la app, Ajustes › Lector dice «Encendido».

### 9. Primera lectura real · «sí» del operador

Con un extracto y una factura **inventados** (`lh-reader fixtures` los genera): subirlos en la app, ver «En cola», «Leyendo… página n de m» y «Listo para revisar», y que el resultado pase por la revisión del dueño. Ningún documento de un cliente hasta que esto salga bien.

### 10. Mirar las pantallas · «sí» del operador

A 390 px y a 1280 px, con el lector apagado, en cola y leyendo: «Importar extracto», Subir, la lista de facturas («Leyendo ahora» y «No se pudieron leer») y la revisión de una factura con avisos.

### 11. La medición sobre documentos reales · «sí» del operador

`lh-reader bench` con documentos reales autorizados por el operador, en el PC y sin que salgan de él. La tabla va a la ficha. Con ella se decide si se mantiene el modelo, si hace falta un segundo lector y si las facturas pueden pedir menos revisión (hoy toda lectura local lleva confianza 0,79 y pide revisión humana).

## Cómo se apaga

**Antes de volver a una versión anterior de la app**, mirar `production.env`: `WORKER_TOKEN_SHA256` tiene que llevar una sola huella (sin comas), y tiene que ser la del token que el PC usa ahora. Si se estaba cambiando de token y el PC ya lleva el nuevo, pasar la huella de `WORKER_TOKEN_SHA256_NEXT` a `WORKER_TOKEN_SHA256` primero: una versión anterior no mira `WORKER_TOKEN_SHA256_NEXT`, así que arranca igual, pero rechazaría al lector.

Quitar `STATEMENT_READER=worker` y `OCR_PROVIDER=worker` (o volver a `local-tesseract`) y reiniciar la app: las facturas vuelven a Tesseract y los extractos en PDF se ocultan como antes. Quitar además `WORKER_TOKEN_SHA256` y `WORKER_HOST` cierra las rutas (404). En el PC, `lh-reader pause` deja de tomar trabajo y descarga el modelo; `scripts\windows\desinstalar.ps1` quita lo instalado (el token, los borradores y el registro de salida se quedan salvo con `-BorrarTodo`). Las tablas `worker_jobs` y `worker_readers` pueden quedarse: con todos los trabajos terminados, `payload` está vacío y `result` se vacía en dos minutos, así que solo quedan identificadores, tiempos y códigos.

# Lector local de LedgerHarbour

Programa de Windows que lee facturas y extractos bancarios con un modelo local (LM Studio en `127.0.0.1`) y propone la categoría de cada línea. Trabaja de dos maneras:

- **Con la app** (`run`): el PC pide trabajo a LedgerHarbour por una conexión saliente, lo lee en memoria y entrega el resultado validado. La app conserva la autoridad: nada se contabiliza sin que el dueño lo confirme.
- **Sin la app** (`read` y el menú de `Lector.cmd`): lee un archivo del escritorio y guarda un **borrador cifrado** para revisarlo.

Requisitos: Node 24 y npm. Desde esta carpeta:

```powershell
npm ci
npm run check            # lint, tipos, pruebas con datos inventados y build
node dist/lh-reader.mjs --help
```

`npm run check` no necesita tarjeta gráfica, modelo ni red: todo se simula con documentos inventados y un servidor falso en `127.0.0.1`.

## Configuración: un solo archivo

Copia `config.example.json` (o usa `scripts\windows\instalar.ps1`, que lo copia a `%LOCALAPPDATA%\LedgerHarbour\config.json`). Las rutas relativas parten de la carpeta del archivo. Compruébalo con `check-config`, que no abre conexiones ni lee el token.

| Campo | Qué es |
| --- | --- |
| `serverUrl` | Dirección de la app. `https://…`, o `http://127.0.0.1:<puerto>` / `http://localhost:<puerto>` solo para pruebas en este equipo. Sin ruta. |
| `workerId` | Nombre del lector ante la app: minúsculas, cifras y guiones (3 a 40). |
| `tokenFile` | Archivo del token. Lo crea `token`; nunca se imprime ni se registra. |
| `dataDir` | Estado (`estado.json`), bloqueo de instancia única (`lector.lock`), bandera de pausa (`paused`) y registro sin contenido (`registro.log`). |
| `kinds` | Tipos de trabajo que acepta: `line_proposal`, `invoice_read`, `statement_read`. |
| `roles.reader` | Servidor del modelo (solo `127.0.0.1`/`localhost`), nombre del modelo, si ve imágenes y opciones del cuerpo de la petición. |
| `runtime` | Cómo se gestiona el modelo. Con `manage: true` el lector carga **su propia instancia** en LM Studio con un identificador aleatorio, comprueba que el servidor solo escucha en `127.0.0.1` y la descarga al terminar; nunca descarga otras. `minFreeVramMb` y `fullGpuFreeVramMb` deciden carga completa o parcial en la tarjeta. Con `allowCpu: false` (por defecto) una tarjeta ocupada significa **esperar** con el motivo visible, no pasar a la CPU. |
| `egress` | Qué puede salir del equipo. Ver abajo. Sin esta sección: solo local. |

## Privacidad: modo local y modo híbrido

- **Local** (`egress.mode: "local"`, por defecto): nada sale del PC. Lectura, validación y clasificación se hacen con la tabla local de conceptos y el modelo local. No se crea ningún archivo en la carpeta de intercambio.
- **Híbrido** (`egress.mode: "hybrid"`): solo para la propuesta de una línea de extracto, solo si la petición de la app también dice `privacy: "hybrid"` (doble llave) y solo cuando la respuesta local es dudosa. Sale una consulta **enmascarada** (sin cifras, sin nombres, sin cuentas, sin fechas) a la carpeta de intercambio `outbox/`; la respuesta se lee de `inbox/`. Con `approval: "each"` (por defecto) cada paquete espera a que lo apruebes con `approve`. Todo lo que sale queda en el registro de salida (`egress-log`). Leer documentos es **siempre** local.

Detalles, formatos, enmascarado y el texto para la tarea programada externa: [docs/intercambio.md](docs/intercambio.md). Rellena `egress.privateNames` con el nombre del negocio, del dueño, familiares, clientes y proveedores sensibles.

## Órdenes

Todas aceptan `--help`. Los mensajes son en español; los resultados que un script puede leer salen por la salida estándar y los avisos por la de error.

| Orden | Qué hace |
| --- | --- |
| `run <config.json>` | Conecta con la app (comprueba versión y token), purga borradores caducados y trabaja hasta Ctrl+C. Instancia única por `dataDir`. Ctrl+C termina limpio y descarga solo el modelo del lector. En híbrido recoge respuestas cada 30 s y antes de cada propuesta. |
| `status <config.json>` | Estado sin contenido: motor (y por qué espera, p. ej. tarjeta ocupada), último contacto con la app, trabajo en curso (tipo y página), modo de privacidad y consultas externas pendientes. Código 1 si no está en marcha o la app no responde. |
| `pause` / `resume <config.json>` | Crea o quita `dataDir\paused`. En pausa no toma trabajo y descarga su modelo. |
| `token <config.json> [--rotar]` | Crea el token (32 bytes aleatorios en base64url) con permisos solo para tu usuario e imprime **solo** su SHA-256: el valor de `WORKER_TOKEN_SHA256` en la app. No sobrescribe uno existente sin `--rotar`. |
| `pending <config.json>` | Muestra **exactamente** los paquetes enmascarados que esperan aprobación. |
| `approve` / `reject <config.json> <id>` | Aprueba (sale a `outbox/` y se anota) o rechaza (no sale; no se vuelve a preguntar por esa línea). |
| `egress-log <config.json>` | Todo lo que ha salido, con hora, motivo, aprobación, paquete y huella. Señala líneas dañadas. |
| `simulate-responder <config.json> [--una-vez]` | **Simulación** de la tarea externa con una regla fija, para probar el modo híbrido sin ningún servicio. |
| `read invoice\|statement <config.json> <original> [carpeta]` | Lee un PDF o JPEG en este equipo y guarda un borrador cifrado (por defecto en `%LOCALAPPDATA%\LedgerHarbour\Borradores`). Espera si la tarjeta está ocupada. |
| `show-draft <borrador.lhdraft>` | Descifra un borrador y lo muestra en pantalla. |
| `inspect <archivo.pdf>` | Páginas y páginas con texto. Máximo 10 MiB y 20 páginas. |
| `check-config <config.json>` | Valida la configuración. |
| `diagnose [config.json] [--solo-tamanos] [--cargar] [--inferir]` | Inventario de `%USERPROFILE%\LedgerHarbour-Models\manifest.json` (tamaños, o huellas sin `--solo-tamanos`), tarjeta gráfica, RAM y versión de LM Studio. `--cargar` carga el modelo configurado; `--inferir` además lee una factura inventada dibujada en memoria y descarga la instancia. Separa «descargado», «carga correcta» e «inferencia verificada». |
| `fixtures [carpeta]` | Genera los documentos inventados del banco de pruebas (por defecto en la carpeta temporal). |
| `bench <config.json> [carpeta] [--simulado] [--salida informe.json]` | Mide la lectura con esos documentos. Con el modelo real cada cifra va marcada `[medido]`; con `--simulado` el modelo responde lo esperado y todo va marcado `[simulado]`. Los umbrales (`fixtures/bench.thresholds.json`, «por acordar») se fijan por huella antes de medir. Código 1 si el veredicto no pasa. |
| `windows` | El menú de `Lector.cmd`. |

## Borradores cifrados

`read` y el menú guardan cada borrador con DPAPI del usuario de Windows (`.lhdraft`): solo esa cuenta, en ese equipo, puede abrirlo con `show-draft`, y una manipulación se detecta. Caducan a los `egress.draftTtlDays` días (30 por defecto); `run` borra los caducados al arrancar. El borrador conserva la lectura completa (importes e identificadores), las propuestas por fila y el estado `pending_review`. Revísalo frente al original antes de usarlo. No se guarda en la base de datos ni genera asientos.

## Menú de Windows (`Lector.cmd`)

Abre `Lector.cmd`: leer una factura o un extracto (con la tarjeta gráfica, que espera si está ocupada, o con la CPU si lo eliges), ver un borrador y diagnóstico. Si existe `%LOCALAPPDATA%\LedgerHarbour\config.json`, además: conectar con LedgerHarbour (`run`), estado y consultas externas pendientes.

## Probar contra la app en este equipo (`http://127.0.0.1:3000`)

1. En una copia de la configuración (por ejemplo en `%LOCALAPPDATA%\LedgerHarbour\config.json`): `"serverUrl": "http://127.0.0.1:3000"`, un `workerId` (p. ej. `"pc-prueba"`) y `egress.mode` en `"local"`.
2. `node dist/lh-reader.mjs token <config.json>` y copia la huella.
3. Arranca la app con estas variables (en su `.env.local` o en la consola):
   - `WORKER_TOKEN_SHA256=<la huella>`
   - `WORKER_HOST=127.0.0.1:3000` (el `Host` exacto con el que llega el lector; con `localhost` en `serverUrl`, `localhost:3000`)
   - `STATEMENT_READER=worker` (extractos y propuestas de línea por el lector)
   - `OCR_PROVIDER=worker` (facturas por el lector, con Tesseract cuando está apagado)
   Sin las dos primeras, las rutas del lector responden 404 como si no existieran.
4. `node dist/lh-reader.mjs run <config.json>`. Debe decir «Conectado con LedgerHarbour.». En otra ventana, `status <config.json>`.
5. Sube un extracto o una factura inventados en la app y mira cómo `status` muestra el trabajo y la página.

Para probar el modo híbrido sin ningún servicio externo: pon `egress.mode: "hybrid"`, ejecuta `simulate-responder <config.json>` en otra ventana y aprueba lo que salga con `pending` / `approve`.

## Instalar y desinstalar en Windows

`scripts\windows\instalar.ps1` crea, para el usuario actual y sin permisos de administrador, la carpeta de datos, la configuración a partir del ejemplo y, con `-TareaInicio`, una tarea programada que ejecuta `run` al iniciar sesión. Anota lo que crea en `instalacion.json`. `scripts\windows\desinstalar.ps1` quita solo eso; el token, los borradores y el registro de salida se conservan salvo con `-BorrarTodo`. Ninguno toca Defender, el cortafuegos ni otros programas. Los dos aceptan `-WhatIf`:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\instalar.ps1 -WhatIf
```

## Contrato

`src/contract.ts` es copia de `../src/modules/worker/contract.ts`. Tras cambiar el de la app, ejecuta `node scripts/sync-contract.mjs` desde esta carpeta y prueba los dos lados.

## Lo que no hace

- No sube documentos a ningún proveedor de IA. El modelo trabaja sin herramientas ni acceso externo y el contenido del documento se trata como dato no fiable.
- No escribe contenido de documentos (textos, importes, nombres, respuestas del modelo) en registros ni en `estado.json`: solo identificadores, tiempos, páginas y códigos.
- No cambia el modo de privacidad por un error o por falta de memoria: un fallo se entrega como fallo.

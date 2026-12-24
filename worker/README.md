# Lector local de LedgerHarbour

Programa de Windows que lee facturas y extractos bancarios con un modelo local (un `llama-server` que el propio lector arranca y para en `127.0.0.1`; LM Studio como alternativa) y propone la categoría de cada línea. Trabaja de dos maneras:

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
| `dataDir` | Historial cifrado (`historial\`), historial de auditoría sin contenido (`auditoria\`, no se borra solo), modelos elegidos (`modelos.json`), huellas de sus archivos (`huellas-modelos.json`), dirección de la página local (`panel.json`), estado (`estado.json`), bloqueo de instancia única (`lector.lock`), bandera de pausa (`paused`) y registro sin contenido (`registro.log`). Dentro de tu carpeta de usuario solo la abre tu cuenta; en otro disco, `run` cierra a las demás cuentas la carpeta que crea y avisa si ya existía abierta. |
| `kinds` | Tipos de trabajo que acepta: `line_proposal`, `invoice_read`, `statement_read`. |
| `roles.reader` | Servidor del modelo (solo `127.0.0.1`/`localhost`), nombre del modelo, si ve imágenes y opciones del cuerpo de la petición. `requestTimeoutSeconds`: lo más que puede tardar una pregunta (180 si falta; lo normal son menos de 30 s). |
| `runtime` | Cómo se gestiona el modelo (ver «Motor local» abajo). `engine: "llama-server"` (el del ejemplo y el recomendado, medido) o `"lmstudio"` (de reserva; es el valor si falta el campo, por compatibilidad). Con `allowCpu: false` (por defecto) una tarjeta ocupada significa **esperar** con el motivo visible, no pasar a la CPU. |
| `independentReader` | Opcional, apagado si falta. Otro modelo (PaddleOCR-VL, solo copia texto) que confirma lo leído en fotos y escaneados: `model` y `mmproj` (GGUF); con valores por defecto `contextLength` (8192), `vramMb` (2400) y `vramMarginMb` (400); `executable` y `libraryDirs` son los del motor principal si no se dan. Exige `runtime.engine: "llama-server"`. Ver «Lectura independiente». |
| `secondReader` | Opcional, apagado si falta. Segundo modelo (Muse Glimmer 1.5) que vuelve a leer cada factura cuando el principal ha terminado; no caben juntos, así que uno sale de la tarjeta antes de que entre el otro. `model`, `mmproj`, `vramMb` (lo que ocupa entero, medido) y `vramMarginMb`; por defecto `contextLength` 8192. Con `layers` y `vramPerLayerMb`, si la tarjeta está ocupada carga solo parte de sus capas (al menos el 60 %); sin ellos, entero o nada. Exige `runtime.engine: "llama-server"`. Ver «Doble lectura». |
| `matcher` | Opcional. Modelo pequeño (Gemma 4 E2B) que empareja las dos lecturas: `model`; por defecto `device: "cpu"` (no usa memoria de la tarjeta) y `contextLength` 4096. Sin él empareja solo el programa. |
| `egress` | Qué puede salir del equipo y quién contesta (`egress.responder`: `none` por defecto o `codex`). Ver abajo. Sin esta sección: solo local. |

## Motor local

**`llama-server` gestionado por el lector (el motor de la configuración de ejemplo, `runtime.engine: "llama-server"`).** Medido en el PC de destino: 10 de 10 cargas en 11–13 s frente a 2 de 5 con LM Studio en la misma sesión, y 11,5 s por página de mediana frente a 57 s. El lector arranca su propio proceso `llama-server` y lo para al terminar (`stop`, Ctrl+C, error o pausa). Usa el `llama-server.exe` firmado que trae LM Studio (`runtime.llamaServer.executable`, con sus bibliotecas CUDA en `libraryDirs`): el de `llama-b13552` lo bloquea el control inteligente de aplicaciones de Windows. No hace falta abrir LM Studio. Garantías:

- Escucha solo en `127.0.0.1`, en un puerto libre elegido en cada arranque, con una clave aleatoria por arranque que va en el entorno del proceso (no en la línea de órdenes) y que el cliente envía; nunca se registra. Antes de enviarle nada comprueba que en ese puerto solo escucha **su** proceso y solo en `127.0.0.1`. Sin interfaz web, sin `/slots`, sin caché de indicaciones, sin red (`--offline`), una sola ranura.
- Reparto **medido**, no automático (`--fit off`): atención y pesos compartidos en la tarjeta (`-ngl all`) y, de los expertos, el mayor de cuatro repartos fijos (28, 20, 12 o ninguna de las 40 capas) que quepa en la memoria libre medida con `nvidia-smi` menos `vramMarginMb`, a razón de `vramBaseMb` + `vramPerLayerMb` por capa; el resto en RAM (`--n-cpu-moe`). No «tantas como quepan»: con otro número de capas el modelo lee distinto la misma foto (medido). El segundo lector va por capas enteras, que solo cambian el tiempo: si le falta memoria espera hasta 20 s con el motivo «vram» y luego carga como quepa. Tras arrancar mide otra vez: si no queda el margen, arranca una vez más con menos capas. Con menos de `vramBaseMb + vramMarginMb` libres (y por debajo de `minFreeVramMb`) espera con el motivo «vram».
- Listo = `/health` correcto + 1 token por la API con la clave (+ medición de velocidad si `minTokensPerSecond > 0`, con la cuenta del propio motor y repetida una vez; por debajo las dos veces, espera 5 min con el motivo «slow»). Si una carga falla en menos de un minuto se intenta una vez más.
- Un motor que dice estar bien (`/health`) pero no contesta una lectura se para y se arranca de nuevo antes de la siguiente (`engine_restarted`). Si aun así falla un trabajo tras otro, el lector descansa (30 s, 1 min… hasta 5) en vez de gastar la cola. Tras una suspensión del PC se le pide un token antes de darle otro documento.
- Su salida se lee línea a línea solo para reconocer códigos (puerto ocupado, sin memoria, fallo de carga); no se guarda ni se registra ninguna línea.
- Sin huérfanos: el proceso es hijo del lector y se mata si el lector sale; si el lector muere de golpe, el siguiente arranque lo encuentra por su archivo en `%LOCALAPPDATA%\LedgerHarbour\Motor\` y lo mata solo si el lector que lo lanzó ya no existe y el proceso tiene la misma ruta de programa **y** la misma hora de creación. Nunca toca otros procesos (tampoco los `llama-server` del propio LM Studio).
- `runtime.args` solo admite opciones de velocidad de una **lista permitida** (hilos, lotes, `-fa`, tipos de caché, `--mlock`, `--no-mmap`, `--load-mode`…), con valores cortos sin rutas ni direcciones; cualquier otra (`--rpc`, `--host`, el modelo, el reparto, registros) se rechaza al cargar la configuración.

`runtime.llamaServer`: `executable`, `libraryDirs`, `model` (primera parte GGUF), `mmproj` (proyector de visión), `contextLength` (32768), `expertLayers` (40), `vramBaseMb` (5100), `vramPerLayerMb` (370), `vramMarginMb` (2500). Las rutas pueden empezar por `~/` (tu carpeta de usuario). Mediciones y por qué de cada valor: [docs/medicion-motor.md](docs/medicion-motor.md).

**LM Studio (de reserva, `runtime.engine: "lmstudio"`).** El lector carga **su propia instancia** con un identificador aleatorio (`runtime.lmstudio`), comprueba que el servidor de LM Studio solo escucha en `127.0.0.1` y la descarga al terminar; nunca descarga otras. Con este motor `minFreeVramMb` debe ser 20000: con menos memoria libre la carga se atasca (medido).

## Si algo va mal

- **Un documento hostil o roto**: cada documento se abre en un proceso aparte, sin red, sin credenciales y con tope de tiempo y memoria. Si se pasa sale como ilegible y el lector sigue atendiendo. Límites y medidas: [docs/aislamiento-documentos.md](docs/aislamiento-documentos.md).
- **Windows no deja abrir documentos** (el antivirus, una norma del equipo o un archivo que falta): el lector lo prueba con una página suya al arrancar y tras el primer tropiezo. Mientras no se pueda, no toma ningún trabajo, lo dice en `status`, en la página local y en el icono, y lo prueba otra vez cada 2 minutos. Nunca abre un documento sin aislar.
- **Un corte de red**: la descarga se repite dentro del mismo intento (1, 2 y 4 s). Un resultado que no se pudo entregar se guarda en memoria hasta 30 minutos, se ofrece otra vez en cuanto hay red y, si la app devuelve el mismo trabajo con el mismo archivo, se entrega sin volver a leerlo. No se escribe en disco: si el lector se cierra, se lee de nuevo.
- **Un archivo cambiado por el camino**: si la app manda la huella (`X-Content-SHA256`), se comprueba y se pide otra vez si no coincide; con el resultado va la de lo que se leyó (`X-Input-SHA256`). Con una app que no las usa, todo sigue igual.
- **El PC se suspende**: al despertar se pregunta a la app si el trabajo sigue siendo nuestro antes de darlo por bueno.
- **Un modelo o el motor cambia en el disco** (otro programa lo actualizó): se ve en `status` y en la página local. El modelo pasa la prueba de carga antes de usarse y, si es uno elegido en la página y falla, sigue el predeterminado. La huella de cada archivo se calcula la primera vez, sin trabajo en marcha, y solo se repite si cambian su tamaño o su fecha.

## Cómo lee

- **Facturas y fotos**: el modelo local, con una segunda lectura del mismo modelo (no es independiente: repite sus propios errores) de los importes y cada valor comprobado contra la página; lo que no está impreso o no cuadra sale con aviso por campo. Más de una factura en el archivo (otro número con su etiqueta, hojas con totales distintos, o una foto en la que algún modelo cuenta varios papeles) también se avisa, y que falten hojas («Page 1 of 3» en un archivo de una, «Carried forward» al final) o líneas (más de las 20 que admite la app, o que no suman). El GST que el texto de un PDF imprime y ningún lector vio entra en la lectura si los importes lo prueban, y con aviso si no (`taxPrinted`). A un papel que no es factura y quedó sin número ni fecha se le preguntan aparte los suyos, y a cada foto cuántos papeles muestra; dicho en la pregunta de la factura, los modelos leían peor las facturas (medido). Con texto, lo que el papel rotula manda sobre lo que los dos lectores digan igual y mal: número, fecha, vencimiento, nº de GST, cliente en vez de proveedor y cada línea contra su fila; la duda sale con aviso. Un valor que leyó un solo lector nunca desaparece porque el otro no viera nada: queda en duda. Una moneda que no es de las conocidas se entrega como está impresa; nunca se deja vacía.
- **Extractos en PDF con capa de texto**: primero el **lector por posiciones** (`src/pipelines/statement-layouts.ts`), sin modelo: lee las columnas de fecha, concepto, pagos, cobros y saldo por la posición de cada palabra (o una sola columna de importe con signo, si los saldos cuadran; el movimiento cuyo signo no comprueba ningún saldo ni total impreso sale con aviso, y un extracto de tarjeta también, porque su saldo es lo que se debe), arrastra el día entre páginas, comprueba el saldo de cada día y omite las páginas sin tabla cuyos saldos cierran sin ellas. **El modelo queda de reserva por página**: solo va a él una página que no se entiende así (fotos, PDF sin texto, fechas partidas en dos filas, coma decimal). Un movimiento que el modelo copia sin su día toma el de arriba; sin aviso solo si el texto de la página demuestra que no trae uno propio. Una página que no cuadra se lee otra vez, con tope de tokens y no de segundos, y se queda la lectura con menos avisos. El nombre del banco es una pregunta corta al modelo. Medido con un extracto real de 6 páginas: ~10 s, 85 movimientos, 0 avisos y los saldos cuadran al penique (`docs/medicion-lectura.md`).
- **Nada se corta en silencio**: el motor va con `--no-context-shift`; una respuesta que llega al límite (8192 tokens) o una petición mayor que el contexto es un fallo (`cut_off`), nunca una lectura corta. Con texto, el lector parte la página en dos y vuelve a leer (como mucho 4 veces por documento); una imagen que no cabe falla y espera a una persona. Medidas en [docs/medicion-motor.md](docs/medicion-motor.md).
- **Lectura independiente** (`independentReader`): en cada foto o página escaneada, PaddleOCR-VL copia el texto en su propio `llama-server`, y cada valor leído por Qwen tiene que estar en ese texto (en un extracto, la fecha en la fila de su descripción y los importes y saldos en el orden de los movimientos). Si falta algo, mira la página otra vez en dos mitades. Lo que no aparece sale con el aviso `readers_disagree`; nunca se corrige ni se rellena un valor. Si el texto impreso habla de un pago o un abono, la factura no sale como «sin pagar», y si muestra otra moneda no cuenta como probada. Arranca con la primera foto y solo si su memoria está libre; si no cabe o falla, la foto se lee como siempre y queda sin probar (`independentReading: false`), a la espera de una persona. Los archivos se indican así:

  ```json
  "independentReader": {
    "model": "~/LedgerHarbour-Models/PaddleOCR-VL-1.8-GGUF/PaddleOCR-VL-1.8-GGUF.gguf",
    "mmproj": "~/LedgerHarbour-Models/PaddleOCR-VL-1.8-GGUF/PaddleOCR-VL-1.8-GGUF-mmproj.gguf"
  }
  ```
- **Doble lectura** (`secondReader`): empieza el modelo que ya está cargado y luego lee el otro, y el resultado es el mismo empiece quien empiece. El cambio tarda unos 11 s (medido); por eso se toman hasta 3 facturas a la vez, cada una con su reserva: las leen todas con un modelo y luego todas con el otro, y se entregan según acaban. La pregunta que espera una persona no espera a la tanda: entra en cuanto acaba la lectura en curso, aunque haya que cambiar de modelo; la de una línea importada, que no espera nadie, cuando le toca al principal. Una factura que ya falló una vez se lee sola. Si el segundo no cabe o falla, el principal sigue solo y el segundo descansa 5 minutos. Mientras se lee un extracto, las facturas esperan a que acabe. El lector escribe él mismo las indicaciones de Muse y de Gemma (`src/model/prompt-format.ts`): con las plantillas que traen, el esquema de la respuesta no se cumple.

  ```json
  "secondReader": { "model": "~/…/Muse-Glimmer-1.5-30B-Q4_K_M.gguf", "mmproj": "~/…/mmproj-Muse-Glimmer-1.5-30B-INT4.gguf",
                    "vramMb": 17800, "vramMarginMb": 700, "layers": 52, "vramPerLayerMb": 300 },
  "matcher": { "model": "~/…/gemma-4-E2B-it-Q4_K_M.gguf" }
  ```

  Con la 2.89 del motor, el proyector F16 de Muse falla en la tarjeta; usa el INT4.
- **Qué prueba los valores**: un extracto lleva `textEvidence` (todas las páginas tienen capa de texto y todo se encontró en ella) y, si tiene páginas en imagen y hay lector independiente, `independentReading`; una factura, `checks.evidence` y, con imágenes, `independentReading`. El nombre del proveedor también tiene que estar escrito en el texto, como palabras enteras: si solo está en un logotipo, o el modelo puso el nombre legal de un nombre comercial, se avisa (`not_in_document` en `supplier`), `checks.evidence` es falso y la factura espera al dueño con el nombre leído. Son campos opcionales: una app que no los anuncia no los recibe.
- **Salida a la app**: en un extracto, periodo y fechas como `AAAA-MM-DD` e importes y saldos como decimal con punto, sin separadores (la única forma que la app acepta); lo mismo los importes de las líneas de una factura, salvo los que llevan el signo de otra moneda; lo que no se puede interpretar va tal cual, para que la app lo marque.

En la app, la cola es la tabla `worker_jobs` (migración 0027); la 0028 le añade la respuesta de una propuesta de línea (`result`, como mucho dos minutos) y la tabla `worker_readers` (id del lector y última hora de contacto), para que todos los procesos de la app vean lo mismo del lector. Ninguna está aplicada en una base real.

## Privacidad: modo local y modo híbrido

- **Local** (`egress.mode: "local"`, por defecto): nada sale del PC. Lectura, validación y clasificación se hacen con la tabla local de conceptos y el modelo local. No se crea ningún archivo en la carpeta de intercambio.
- **Híbrido** (`egress.mode: "hybrid"`): el PC saca el texto, **quita** los nombres de personas, las direcciones y los números de cuenta (también tarjetas, correos, teléfonos y documentos de identidad) y pone un código en su lugar (`[PERSONA_1]`, `[CUENTA_1]`…); Codex interpreta el resto, con comercios, servicios, precios y fechas reales; al volver, el PC repone los datos y comprueba todo contra el original. Vale para facturas, extractos y líneas de extracto. Hacen falta las dos llaves (la configuración y `privacy: "hybrid"` en la petición) y el ámbito opaco del negocio (`scope`). La tabla de códigos vive en memoria: ni sale del PC ni se guarda. La imagen y el archivo tampoco salen: solo texto. El de una foto lo copia siempre el lector principal, sea cual sea el modelo que esté en la tarjeta, para que la respuesta de fuera no dependa de eso; en una tanda, las fotos esperan a su turno. Los documentos necesitan además `responder.kind: "codex"` y `approval: "auto"`; con `"each"` (por defecto) se leen en local y las líneas esperan a `approve`. Qué se tapa lo decide el modelo local en cada papel, con unas reglas fijas como segunda red; no hace falta ninguna lista de nombres. Si algo falla (no se pudo limpiar, queda un dato sensible, Codex no contesta o contesta mal), se lee en local. En las líneas, si Codex y el modelo local no coinciden se propone lo de Codex, sin acuerdo: decides tú. Todo lo que sale queda en el registro de salida (`egress-log`). El limpiador **reduce, no elimina**, el riesgo de que salga un nombre (límites en [docs/intercambio.md](docs/intercambio.md)). Al volver a `local`, `run` retira de `outbox/` lo que seguía allí y lo anota.

Quién contesta: con `egress.responder: { "kind": "codex" }` el propio lector llama a la CLI de Codex (`codex.exe`, con la sesión de ChatGPT del dueño) para cada consulta de `outbox/` y cada parte de un documento; el texto limpio va a OpenAI y cuenta en su cuota. Por defecto `{ "kind": "none" }`: nadie contesta desde el lector (a mano, o `respond`/`simulate-responder` para probar). Una tarea programada de ChatGPT no sirve: corre en los servidores de OpenAI y no ve las carpetas del PC. Detalles, formatos, limpieza, cómo encender y apagar el respondedor y el texto para contestar a mano: [docs/intercambio.md](docs/intercambio.md). La app manda por su cuenta el nombre del negocio, de sus miembros (según su correo) y de sus contactos que parecen personas. `egress.privateNames` es opcional: nombres que quieras tapar siempre, los reconozca o no el modelo.

## Órdenes

Todas aceptan `--help`. Los mensajes son en español; los resultados que un script puede leer salen por la salida estándar y los avisos por la de error.

| Orden | Qué hace |
| --- | --- |
| `run <config.json>` | Conecta con la app (comprueba versión y token), purga borradores caducados y trabaja hasta Ctrl+C. Instancia única por `dataDir`. Ctrl+C termina limpio y para solo el motor (o la instancia de LM Studio) del lector. En híbrido recoge respuestas cada 30 s y antes de cada propuesta. |
| `status <config.json>` | Estado sin contenido: motor (y por qué espera, p. ej. tarjeta ocupada), último contacto con la app, trabajo en curso (tipo y página), modo de privacidad, consultas externas pendientes y respondedor (con su último fallo, si lo hubo). Código 1 si no está en marcha o la app no responde. |
| `pause` / `resume <config.json>` | Crea o quita `dataDir\paused`. En pausa no toma trabajo y descarga su modelo (con `llama-server`, para su proceso; al reanudar arranca uno nuevo). Si estaba esperando trabajo, la pausa llega al terminar esa espera (como mucho 25 s). |
| `stop <config.json>` | Detiene el `run` en marcha como Ctrl+C (termina limpio y descarga solo su modelo) creando `dataDir\detener`, y espera a que suelte el bloqueo (hasta 2 min). Para procesos sin consola, como el de la bandeja. |
| `token <config.json> [--rotar]` | Crea el token (32 bytes aleatorios en base64url) con permisos solo para tu usuario e imprime **solo** su SHA-256: el valor de `WORKER_TOKEN_SHA256` en la app. No sobrescribe uno existente sin `--rotar`. |
| `pending <config.json>` | Muestra **exactamente** los paquetes limpios que esperan aprobación. |
| `approve` / `reject <config.json> <id>` | Aprueba (sale a `outbox/` y se anota) o rechaza (no sale; no se vuelve a preguntar por esa línea). |
| `egress-log <config.json>` | Todo lo que ha salido, con hora, motivo, aprobación, paquete y huella. Señala líneas dañadas. |
| `audit <config.json> [--desde AAAA-MM-DD] [--hasta AAAA-MM-DD] [--csv archivo] [--json archivo]` | Historial de auditoría: qué se hizo con cada documento, qué se tapó y qué salió. Lo muestra o lo exporta a un archivo nuevo. Código 1 si hay daños. Ver [docs/auditoria.md](docs/auditoria.md). |
| `audit-check <config.json>` | Comprueba que al historial de auditoría no le falta ni le cambia nada y que coincide con el registro de salida. Código 1 si hay daños. |
| `respond <config.json> [--una-vez]` | El respondedor Codex a solas, para diagnóstico: contesta lo que haya en `outbox/`, recoge la respuesta y dice cuántas y el último fallo, sin contenido. Se niega si hay un `run` en marcha. |
| `simulate-responder <config.json> [--una-vez]` | **Simulación** del respondedor con una regla fija, para probar el modo híbrido sin ningún servicio. |
| `read invoice\|statement <config.json> <original> [carpeta]` | Lee un PDF o JPEG en este equipo y guarda un borrador cifrado (por defecto en `%LOCALAPPDATA%\LedgerHarbour\Borradores`). Espera si la tarjeta está ocupada. |
| `show-draft <borrador.lhdraft>` | Descifra un borrador y lo muestra en pantalla. |
| `inspect <archivo.pdf>` | Páginas y páginas con texto. Máximo 10 MiB y 20 páginas. |
| `check-config <config.json>` | Valida la configuración. |
| `diagnose [config.json] [--solo-tamanos] [--cargar] [--inferir]` | Inventario de `%USERPROFILE%\LedgerHarbour-Models\manifest.json` (tamaños, o huellas sin `--solo-tamanos`), tarjeta gráfica, RAM y versión del motor configurado (llama-server o LM Studio). `--cargar` carga el modelo configurado; `--inferir` además lee una factura inventada dibujada en memoria y para el motor. Separa «descargado», «carga correcta» e «inferencia verificada». |
| `fixtures [carpeta]` | Genera los documentos inventados del banco de pruebas (por defecto en la carpeta temporal). |
| `bench <config.json> [carpeta] [--simulado] [--salida informe.json]` | Mide la lectura con esos documentos. Con el modelo real cada cifra va marcada `[medido]`; con `--simulado` el modelo responde lo esperado y todo va marcado `[simulado]`. Los umbrales (`fixtures/bench.thresholds.json`, «por acordar») se fijan por huella antes de medir. Código 1 si el veredicto no pasa. |
| `constancia <config.json> <carpeta> --salida informe.json [--repeticiones 3] [--solo id,id] [--categorias] [--minutos 7] [--respuestas archivo]` | Lee varias veces los documentos inventados (los del banco, los difíciles y sus fotos) con los mismos pasos que `run` y dice qué cambia entre repeticiones, qué está mal sin aviso, qué entraría solo y dónde se va el tiempo. Solo en local. Suelta la tarjeta cada `--minutos` y no empieza si hay otro `llama-server`. Con el mismo `--salida` sigue donde se quedó: bórralo o cámbialo para medir otra vez. |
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

Para dejarlo siempre encendido con un interruptor en la bandeja, `scripts\windows\instalar-bandeja.ps1` (ver «Bandeja y arranque automático»). `scripts\windows\instalar.ps1` crea, para el usuario actual y sin permisos de administrador, la carpeta de datos, la configuración a partir del ejemplo y, con `-TareaInicio`, una tarea programada que ejecuta `run` al iniciar sesión. Anota lo que crea en `instalacion.json`. `scripts\windows\desinstalar.ps1` quita solo eso; el token, los borradores y el registro de salida se conservan salvo con `-BorrarTodo`, que además lee `config.json` para borrar la carpeta de salida (`egress.stateDir`) y las subcarpetas `outbox\` e `inbox\` de la de intercambio (`egress.exchangeDir`) aunque estén fuera de la carpeta de datos. Ninguno toca Defender, el cortafuegos ni otros programas. Los dos aceptan `-WhatIf`:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\instalar.ps1 -WhatIf
```

## Historial y modelos

Mientras `run` está en marcha sirve una página solo para este PC (`127.0.0.1`, puerto libre, con una clave nueva en cada arranque y en cada apertura: la dirección que queda en el historial del navegador deja de servir al minuto). Se abre desde la bandeja («Historial y modelos…») o con el acceso directo del escritorio «LedgerHarbour - Historial y modelos», que crea `instalar-bandeja.ps1` y que arranca la bandeja si estaba cerrada. Si el lector se reinicia, hay que volver a abrirla de una de esas dos formas. Si la página no puede arrancar, el lector trabaja igual.

- **Arriba, lo que hace ahora**: qué lee, por qué página va y cuánto lleva; si está listo, en pausa, esperando a la tarjeta gráfica o sin conexión, y qué hacer en cada caso. Cuántos documentos esperan no lo sabe el lector: se ve en LedgerHarbour. El botón «Pausar» / «Reanudar» es el mismo interruptor que la bandeja y que `pause` / `resume`: termina el trabajo en curso y suelta la tarjeta.
- **Historial**: por días, qué se procesó, a qué hora, cuánto tardó, cómo acabó y, al abrirlo, **lo que se leyó** y con qué modelo. Se busca por proveedor, importe o modelo. «Con problemas» enseña lo que falló o no llegó a la app, salvo si otro intento del mismo trabajo salió bien. Son datos de clientes: se guardan en `dataDir\historial\` cifrados con AES-256-GCM, con una clave que DPAPI protege para este usuario de Windows, y se borran solos a los 90 días. Se pueden borrar uno a uno o todos; eso no toca nada en LedgerHarbour. Los trabajos anteriores a esta función salen de `registro.log`, sin contenido. Si se pierde la clave (otro usuario u otra instalación de Windows), el historial guardado no se puede recuperar.
- **Auditoría**: qué se hizo con cada documento, sin su contenido, el estado del historial y su descarga en CSV. No se borra solo ni desde la página: [docs/auditoria.md](docs/auditoria.md).
- **Modelos**: un modelo para facturas, otro para extractos y otro para propuestas. Se ofrecen los `.gguf` completos de `~\LedgerHarbour-Models` y `~\.lmstudio\models`; el de `config.json` es el predeterminado, y la página lo llama «recomendado». Solo funciona con `runtime.engine: "llama-server"` y `manage: true`.
  - Un modelo sin probar se prueba antes, entre dos trabajos; hasta que pasa, sigue el anterior. La prueba mide que carga, responde y su velocidad, **no la calidad**: para eso, `bench` con ese modelo en una copia de la configuración.
  - Si el elegido no carga, el trabajo se hace con el predeterminado. Si la causa es la tarjeta ocupada, se vuelve a intentar más tarde; si es el modelo, queda marcado como fallido.
  - El lector independiente (`independentReader`) acompaña al modelo que esté cargado, sea cual sea, y no se puede elegir como principal. Al cambiar de modelo o pausar se para también; vuelve con la siguiente foto si cabe.
  - En la tarjeta cabe un modelo principal a la vez: con modelos distintos hay una carga en cada cambio, y la app espera una propuesta 40 s como mucho. Entre las páginas de un extracto solo se atienden trabajos que usen su mismo modelo.
  - La memoria de los modelos que no son el predeterminado se **estima** por lo alto a partir del archivo (`src/model/catalog.ts`).

## Bandeja y arranque automático

Para dejar el lector **siempre encendido** en este PC, con un interruptor junto al reloj:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\instalar-bandeja.ps1 [-WhatIf] [-NoArrancar] [-RetrasoSegundos 30]
```

Requiere lo de «Probar contra la app en este equipo» (configuración, token y su huella en `reader-token.sha256`). Sin administrador, crea:

- `%LOCALAPPDATA%\LedgerHarbour\bandeja.json` (si no existe): `appLocal` (por defecto `true`: la bandeja arranca también la app local), `puerto` (3000), `config`, `huellaToken`, `nodeLector` (Node 24) y `rutaApp` (carpetas que se anteponen al `PATH` de la app: Node 26 y `corepack`). Admite `%VARIABLES%`.
- La tarea programada **«LedgerHarbour Bandeja»**: al iniciar sesión este usuario, con 30 s de retraso, solo con la sesión iniciada y sin elevación, ejecuta `wscript.exe scripts\windows\bandeja.vbs`, que abre `bandeja.ps1` (PowerShell 5.1 + `NotifyIcon`) **sin ninguna ventana**. Queda anotada en `instalacion.json`.
- El acceso directo del escritorio **«LedgerHarbour - Historial y modelos»** (`bandeja.vbs historial`).
- Y abre la bandeja ahora (salvo `-NoArrancar`).

**Qué hace la bandeja.** Una sola por sesión (mutex con nombre). Arranca sin ventana la app local (`scripts\dev-reader.ps1`, solo `127.0.0.1`; si el puerto ya lo usa otro programa no la arranca y lo dice) y, en cuanto la app abre su puerto, el lector (`lh-reader run`). Si uno de los dos se cae, lo vuelve a arrancar con espera creciente (5 s, 10 s… hasta 5 min) y lo dice en el icono. La pausa es la bandera del lector, así que **sobrevive a reinicios**: si lo dejaste en pausa, vuelve en pausa.

| Icono | Estado (tooltip) |
| --- | --- |
| Verde ✓ | Encendido: listo para leer |
| Azul ≡ | Leyendo página n de m (extracto, factura o propuesta) |
| Gris ‖ | En pausa: la tarjeta gráfica queda libre («liberando…» mientras para su `llama-server`) |
| Ámbar (reloj) | Arrancando, cargando el modelo o esperando la tarjeta (con el motivo: «la tarjeta gráfica está ocupada»…) |
| Ámbar ! | Sin conexión con la app (o la app local arrancando) |
| Rojo ✕ | Lector caído (con el código y cuándo reintenta) o detenido |

- **Clic izquierdo**: interruptor. Pausa o reanuda al momento (`pause` / `resume`) con un globo: «Lector en pausa: la tarjeta gráfica queda libre» / «Lector encendido».
- **Clic derecho**: «Pausar lector» / «Reanudar lector», «Estado…» (la salida de `status` y lo de la bandeja), «Historial y modelos…» (la página local, ver abajo), «Abrir LedgerHarbour» (`http://127.0.0.1:3000`), «Arrancar / Parar la app local», «Arrancar con Windows» (activa o desactiva la tarea), «Abrir carpeta de datos» y «Salir».
- **Salir** pide `stop` al lector, espera a que descargue **su** modelo (si en 150 s no ha terminado, cierra el árbol de procesos que lanzó la bandeja) y para la app local si la arrancó ella. Nunca toca otros procesos.
- Desde un script, la misma función que el menú: `bandeja.ps1 -Orden pausar|reanudar|alternar|arrancar-app|parar-app|salir|historial` (deja la orden en `bandeja\orden`, espera a que la bandeja la tome e imprime `bandeja\estado-bandeja.json`).

Registros, en `%LOCALAPPDATA%\LedgerHarbour\bandeja\` (cada uno hasta ~5 MB más una copia `.1`): `bandeja.log` (hora y código de cada evento), `lector-salida.log` (los mensajes del lector y sus líneas de registro: códigos, tiempos y páginas) y `app-local.log` (la salida de `next dev`: rutas y tiempos). Ninguno lleva contenido de documentos ni el token.

**La app local con `next dev`, no `next build` + `next start`.** `next build` fija `NODE_ENV=production`, y el acceso de prueba de `dev-reader.ps1` solo existe con `NODE_ENV=test`: con un build, no se podría entrar. Medido en este PC: la app responde en ~18 s la primera vez (con la caché de `.next`, menos) y el lector queda «Encendido» unos 20–30 s después de abrir la bandeja; tras iniciar sesión, ~1 min contando el retraso de 30 s. Los datos de la app siguen en memoria: se pierden al pararla (los archivos subidos quedan en `dev-storage`).

**Quitarla**: «Arrancar con Windows» desmarcado solo desactiva la tarea; `scripts\windows\desinstalar.ps1` cierra la bandeja (lector limpio y su app), quita la tarea, el acceso directo y los registros; `bandeja.json` se conserva salvo con `-BorrarTodo`.

## Contrato

`src/contract.ts` es copia de `../src/modules/worker/contract.ts`. Tras cambiar el de la app, ejecuta `node scripts/sync-contract.mjs` desde esta carpeta y prueba los dos lados.

## Lo que no hace

- No sube documentos a ningún proveedor de IA. El modelo trabaja sin herramientas ni acceso externo y el contenido del documento se trata como dato no fiable.
- No escribe contenido de documentos (textos, importes, nombres, respuestas del modelo) en registros ni en `estado.json`: solo identificadores, tiempos, páginas y códigos. Sí guarda, a propósito: el historial cifrado, los borradores cifrados de `read` y, en modo híbrido y en la carpeta privada `stateDir`, las consultas limpias, la caché de respuestas externas y el registro de salida.
- No cambia el modo de privacidad por un error o por falta de memoria: un fallo se entrega como fallo.

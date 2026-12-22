# Medición del motor local (Qwen4 35B A3B IQ3_S)

> Desde el 21-12-2026 el motor por defecto es un `llama-server` que gestiona el
> propio lector: ver «Motor nuevo» al final. Lo que sigue hasta allí mide LM
> Studio, que queda como alternativa.

Mediciones hechas el 21-12-2026 en el equipo de destino del lector, con
documentos inventados únicamente. Cada cifra está marcada como **medido** (lo
vimos con nuestros ojos, con la orden indicada) o **supuesto** (deducción que
no pudimos comprobar del todo).

## Equipo y versiones

| Pieza | Valor |
|---|---|
| Tarjeta | NVIDIA RTX 4090, 24 GB (24 564 MB), controlador 610.88 |
| RAM | 128 GB |
| LM Studio | CLI commit 07b7252, motor `llama.cpp-win-x86_64-nvidia-cuda12-avx2@2.89.0` |
| Modelo | `qwen4-35b-a3b-uncensored`, IQ3_S, 2 partes GGUF (≈31,1 GB) + proyector de visión F16 (0,9 GB); `lms` lo da como 31,99 GB |
| Uso ajeno de la tarjeta | 1,8–2,7 GB de otros programas; uno de ellos mantenía el motor 3D al ~100 % (≈220 W) incluso en reposo |

## Hallazgos sobre la carga

1. **`--gpu` no hace nada con este motor (medido).** El servidor que arranca LM
   Studio (`llama-server`) recibe siempre `--fit on --fit-ctx 16384` y ningún
   `-ngl`: el motor reparte capas según la memoria libre por su cuenta y deja
   ≈1 GB. Con `--gpu off`, `0.15`, `0.3`, `0.8` y `max` la tarjeta quedó igual:
   de ≈21 000 MB libres a 640–840 MB, ≈20,1–20,3 GB ocupados por el proceso.
   `lms load --estimate-only` da 29,79 GB «en GPU» para todos los valores
   (confianza LOW): no sirve.
2. **`lms ps` lista la instancia como IDLE a los 1,4 s**, mucho antes de que
   responda (medido). Estar en la lista no significa estar listo.
3. **Con `--parallel 1` la carga no termina (medido).** LM Studio respeta
   entonces el contexto pedido (8192, 32768, 65536 o 131072) y el servidor se
   queda con la tarjeta ocupada al 85–100 % a ≈125 W sin avanzar. El indicador
   de `lms load` es una curva que se frena (89 % a 49 s, 95 % a 108 s, 98 % a
   243 s, 99 % a 409 s) y a los ≈600 s LM Studio aborta («llama-server did not
   become healthy … 503 Loading model»), `lms load` sale con código 1 y la
   instancia desaparece. Matar `lms load` antes **no** detiene la carga: la
   instancia sigue cargándose en el servicio de LM Studio hasta que se descarga.
4. **Sin `--parallel` la carga termina en 13–15 s (medido, 7 cargas).** LM
   Studio ignora entonces `--context-length` y el motor elige ≈128k de contexto
   (128 256 con 4 ranuras; 133 376 con `--parallel 2`). `lms ps` muestra el
   contexto pedido mientras carga y el real al terminar.
5. **Con poca memoria libre también se atasca (medido).** Con ≈13,2 GB libres
   (otras instancias ocupando la tarjeta) la carga no terminó en 120 s; terminó a
   los ≈175 s sólo porque se liberó memoria, y la instancia resultante no
   devolvió 120 tokens en 200 s. Lo mismo pasó con cargas atascadas que
   terminaron justo al descargar otra instancia.
6. **Causa probable (supuesto).** El ajuste automático del motor coloca pesos
   hasta dejar ≈1 GB libre; si después (proyector de visión, búferes, memoria de
   otros programas) falta memoria, Windows reparte la memoria de vídeo con la del
   sistema y el servidor avanza a paso de tortuga. Un contexto pequeño deja más
   sitio a pesos que se tocan en cada paso, lo que explicaría por qué
   `--parallel 1` (contexto fijo pequeño) se atasca y el contexto grande elegido
   por el motor no. Un modelo pequeño (4,4 GB) cargó en segundos y dio 93 tok/s
   con la misma tarjeta compartida: la tarjeta funciona.

## Velocidad

| Situación | Carga | VRAM del motor | Texto | Visión (ticket 1 página) |
|---|---|---|---|---|
| ≈21 GB libres, sin `--parallel` | 13–15 s (medido) | ≈20,1–20,3 GB, 0,5–0,8 GB libres después (medido) | 10,6–11,3 tok/s, 120 tokens, 4 medidas (medido) | 2094 tokens de entrada + 58–79 de salida en 43,8–45,5 s (medido); cabeceras a 0,03 s y primer fragmento a 38,9 s con `stream` (medido) |
| ≈13 GB libres | no termina en 120 s (medido) | — | 120 tokens no terminan en 200 s (medido) | — |
| `--parallel 1`, cualquier contexto | no termina; aborta a ≈600 s (medido) | ≈20 GB | — | — |

«Frío/caliente»: todas las cargas fueron con el archivo ya en la caché del
sistema (128 GB de RAM); no pudimos vaciarla sin tocar el sistema, así que la
carga en frío desde disco **no está medida** (supuesto: más lenta, del orden del
tiempo de leer 32 GB del disco).

## Calidad con razonamiento apagado (medido, abierto)

Con `reasoning_effort: "none"` el modelo lee proveedor, número, fechas,
descripciones y cantidades, pero devuelve **todos los importes a null** en la
factura inventada de `diagnose` (15–21 s) y en `invoice-simple.jpeg-clean.jpg`.
Con `"low"` la factura de `diagnose` sale bien (131 s) pero la lectura completa
de `read invoice` se corta por longitud (`cut_off`) tras 330 s. Es un problema
de modelo/indicaciones, no de carga; queda abierto.

## Órdenes reales (configuración temporal copiada de `config.example.json`)

| Orden | Resultado | Tiempo |
|---|---|---|
| `diagnose <config> --cargar --inferir` | carga sí, inferencia `wrong_answer` (importes null) | 65,6 s |
| igual con `reasoning_effort: "low"` | carga sí, inferencia sí | 179 s |
| `read invoice <config> invoice-simple.jpeg-clean.jpg <carpeta>` | borrador cifrado guardado; importes null con aviso `readers_disagree` | 145 s |
| igual con `"low"` | `cut_off` | 330 s |
| `show-draft` del borrador | se descifra y muestra | <1 s |

Tras cada orden `lms ps` quedó vacío: el lector descargó su instancia `lh-*`.

## Recomendación de configuración para este equipo

| Clave | Valor | Por qué |
|---|---|---|
| `runtime.minFreeVramMb` | 20000 | Con ≈21 GB libres carga en 13–15 s; con ≈13 GB se atasca. Por debajo, el lector espera con el motivo «vram». |
| `runtime.fullGpuFreeVramMb` | 20000 | El modelo (32 GB) nunca cabe entero en 24 GB; el estado sale de la medición («gpu_partial»). |
| `runtime.gpuOffload` | sin efecto | El motor lo ignora; se conserva por compatibilidad. |
| `runtime.minTokensPerSecond` | 5 | Bueno ≈11 tok/s; atascado ≈0. Una instancia más lenta se descarga y el lector espera 5 min con el motivo «slow». |
| `runtime.startTimeoutSeconds` | 120 | Una carga buena tarda ≈15 s; esperar más no la arregla y retiene la tarjeta. |
| `roles.reader.requestTimeoutSeconds` | 600 | Una página de imagen tarda ≈45 s sin razonamiento; con razonamiento, minutos. |
| `runtime.lmstudio.contextLength` | 8192 | Ahora es el mínimo exigido: LM Studio da ≈128k y se acepta cualquier contexto igual o mayor. |
| Programa que ocupa el motor 3D | — | Si es posible, que no tenga la tarjeta al 100 % mientras lee el lector (no lo hemos tocado). |

---

# Motor nuevo: `llama-server` gestionado por el lector (21-12-2026)

Misma sesión, mismo equipo y mismo modelo que arriba; documentos inventados
de `lh-reader fixtures` únicamente. Otros programas ocupaban ≈3,3 GB de la
tarjeta y uno la mantenía al 100 % de uso todo el rato (no se tocó ninguno).
**medido** = visto con la orden indicada; **supuesto** = deducción.

## Qué `llama-server` y por qué

- **El `llama-server` de llama.cpp b13552 no arranca en este equipo (medido).**
  Todos sus ejecutables salen con `0xC0E90002`: el control inteligente de
  aplicaciones de Windows bloquea `ggml-base.dll` (sin firma), según el
  registro de integridad de código. No se cambió ningún ajuste de Windows.
- **Se usa el `llama-server.exe` que trae LM Studio** (motor
  `llama.cpp-win-x86_64-nvidia-cuda12-avx2@2.89.0`, «version 1.2.0-dev,
  commit b4db4eb»), firmado por Element Labs, con las bibliotecas CUDA de su
  carpeta `vendor/win-llama-cuda12-vendor-v2` en el `PATH` **solo del proceso
  hijo** (medido: sin ellas sale con `0xC0000135`, falta una DLL). Es el mismo
  motor que LM Studio arranca por dentro, pero con los argumentos del lector:
  LM Studio no interviene ni hace falta abrirlo.
- Opciones comprobadas en `--help` de esa versión: `--no-webui`, `--no-slots`,
  `--api-key` (y la variable `LLAMA_API_KEY`, que es la que usa el lector para
  que la clave no aparezca en la línea de órdenes), `--offline`,
  `--cache-ram 0`, `--fit off`, `-ngl`, `--n-cpu-moe`, `--log-verbosity`.
  `--log-prompts-dir` existe y **no** se usa; `runtime.args` lo rechaza.
- **Razonamiento (medido):** el servidor acepta en la petición el mismo
  `reasoning_effort` que LM Studio. Con `"none"`, 0 caracteres de
  razonamiento y 4 tokens para «17*23»; con `"low"`, 4 caracteres; sin nada,
  14. `chat_template_kwargs.enable_thinking: false` hace lo mismo que `"none"`.
  Por eso `extraBody`/`thinkingLowBody` no cambian.
- **Qué escribe (medido):** con el nivel por defecto registra la ruta del
  modelo, avisos de carga y tiempos por petición (tokens y ms), nunca el texto
  de la indicación ni de la respuesta. El lector además pone
  `--log-verbosity 2` (avisos y errores), lee la salida línea a línea solo
  para reconocer tres códigos (puerto ocupado, sin memoria, fallo de carga) y
  no guarda ni registra ninguna línea.

## Reparto entre tarjeta y RAM (medido)

El modelo es de mezcla de expertos (40 capas). Dos formas de no meterlo entero
en la tarjeta, medidas una a una con la tarjeta compartida (≈20,8 GB libres),
contexto 8192, una ranura, proyector de visión, `--fit off`, y la factura
inventada `invoice-simple.jpeg-clean.jpg` (1400 tokens de imagen):

| Reparto | VRAM del motor | Carga | Texto | Visión: lectura de la imagen | Visión: escritura |
|---|---|---|---|---|---|
| `-ngl 16` (capas enteras) | 8,4 GB | 7,2 s | 9,6 tok/s | 208 tok/s | 9,4 tok/s |
| `-ngl 24` | 11,7 GB | 8,2 s | 13,4 tok/s | 279 tok/s | 12,9 tok/s |
| `-ngl all --n-cpu-moe 40` (todos los expertos en RAM) | 4,4 GB | 5,7 s | 20,7 tok/s | 199 tok/s | 20,2 tok/s |
| `-ngl all --n-cpu-moe 30` | 8,4 GB | 7,2 s | 25,4 tok/s | 258 tok/s | 24,7 tok/s |
| `-ngl all --n-cpu-moe 24` | 10,5 GB | 7,7 s | 29,8 tok/s | 297 tok/s | 28,7 tok/s |
| `-ngl all --n-cpu-moe 20` | 12,0 GB | 8,2 s | 33,0 tok/s | 358 tok/s | 31,3 tok/s |
| `-ngl all --n-cpu-moe 16` | 13,4 GB | 9,3 s | 36,4 tok/s | 389 tok/s | 35,1 tok/s |
| `-ngl all --n-cpu-moe 10` | 15,5 GB | 10,3 s | 45,9 tok/s | 538 tok/s | 43,5 tok/s |
| `-ngl all --n-cpu-moe 6` | 17,0 GB | 10,3 s | 56,9 tok/s | 674 tok/s | 52,0 tok/s |
| `-ngl all --n-cpu-moe 3` | 18,0 GB | 11,8 s | 65,8 tok/s | 833 tok/s | 58,0 tok/s |
| `--n-cpu-moe 6` + `--load-mode none` | 17,0 GB | 9,3 s | 57,0 tok/s | 1082 tok/s | 52,2 tok/s |
| `--n-cpu-moe 6` + contexto 16384 | 17,2 GB | 10,8 s | 53,6 tok/s | 503 tok/s | 47,2 tok/s |

Conclusiones:

1. **Con la misma memoria, dejar en RAM solo expertos es 2,5–2,6 veces más
   rápido que dejar capas enteras** (8,4 GB: 25,4 frente a 9,6 tok/s). Por eso
   el lector pone siempre `-ngl all` (explícito) y decide cuántas capas de
   expertos van a la tarjeta (`--n-cpu-moe` = 40 − capas).
2. **La memoria crece en línea recta (medido):** ≈4,4 GB con todos los
   expertos en RAM y ≈356–374 MB por capa de expertos en la tarjeta. El lector
   usa `vramBaseMb` 4700 y `vramPerLayerMb` 370 (un poco por encima, para el
   contexto de 16384 y los búferes de visión): capas = ⌊(libre − margen − 4700)
   / 370⌋, como mucho 40. Con 20,8 GB libres y 2500 de margen salen 36 capas.
3. **Incluso con todos los expertos en RAM va a ≈20 tok/s**, el doble que LM
   Studio con 20 GB en la tarjeta. Por eso el umbral para esperar es la memoria
   (`vramBaseMb + vramMarginMb` = 7,2 GB libres), no la velocidad;
   `minTokensPerSecond` 5 sigue de red de seguridad.
4. **`--load-mode none`** copia a RAM los expertos que no van a la tarjeta
   (con `mmap` se leen del archivo): la imagen se lee un 60 % más deprisa y la
   carga es 1 s más corta. Con 128 GB de RAM sobra; va en `runtime.args`.
5. **Contexto 16384, no 8192.** Una lectura puede pedir hasta 4096 tokens de
   salida, más hasta 2116 de imagen (límite del proyector), el texto de la
   página, las instrucciones y el esquema; con razonamiento «low» el
   razonamiento cuenta dentro de la salida. 8192 queda justo para un extracto
   denso con capa de texto (**supuesto**: no se midió un corte). 16384 cuesta
   ≈200 MB y ≈6 % de velocidad (medido); con una sola ranura no se usa más.

## Fiabilidad de la carga (medido)

Orden: `ensureReady` del lector (arranque, salud, 1 token, medición de
velocidad) y `stop`, diez veces seguidas, con la tarjeta tal como estaba.

| Motor | Cargas que terminan | Tiempo hasta listo | Libre antes → con el modelo | Velocidad de la prueba |
|---|---|---|---|---|
| `llama-server` del lector | **10 de 10** | 11,0–13,2 s | 20,8 GB → 2,9 GB (36 capas de expertos) | 44,8–49,5 tok/s |
| LM Studio (`lms load`), misma sesión | **2 de 5**; las otras 3 agotan los 120 s | 26,6–27,6 s las que terminan | 20,9 GB → 0,6 GB | 9,2–10,0 tok/s |

«Velocidad de la prueba» incluye leer la indicación; escribir solo va más
rápido (tabla anterior). Tras cada `stop` la memoria volvió al valor de antes
y no quedó ningún `llama-server.exe` (comprobado con `tasklist`).

**Con la tarjeta más ocupada** (otra copia del modelo, lanzada por nosotros,
haciendo de «otros programas»):

| Libre antes | Resultado | Capas de expertos | Libre con el modelo | Velocidad de la prueba |
|---|---|---|---|---|
| 13,6 GB | listo en 12,5–13,7 s (2 de 2) | 17 | 2,5 GB | 24,7–24,9 tok/s |
| 10,1 GB | listo en 13,7–15,0 s (2 de 2) | 7 | 2,5 GB | 18,2–19,7 tok/s |
| 6,5 GB | espera con el motivo «vram» en 0,1 s, sin arrancar nada | — | — | — |

El margen de 2,5 GB se cumplió en todos los arranques: nunca hizo falta bajar
capas y reintentar (esa rama se prueba con procesos simulados).

**Huérfanos (medido).** Matando el lector de golpe (`taskkill /F`) en mitad de
una lectura, `llama-server.exe` murió con él: Node mete a sus hijos en un
objeto de trabajo de Windows que los cierra con el padre. Quedó solo el archivo
PID, que el siguiente arranque borró. Un huérfano «de verdad» (un servidor
lanzado aparte, con un archivo PID que apunta a un lector muerto) fue
detenido por el siguiente arranque (`orphan_stopped`) tras comprobar ruta del
programa y hora de creación; luego arrancó con la memoria liberada.

## Lecturas reales con el motor nuevo (medido)

`read` completo (arrancar Node, cargar, leer con segunda lectura, cifrar el
borrador, parar el motor), documentos inventados:

| Orden | Tiempo total | LM Studio (arriba) |
|---|---|---|
| `read invoice` de `invoice-simple.jpeg-clean.jpg` (foto) | 36 s; todos los campos y líneas iguales a la verdad | 145 s, importes `null` (antes de la corrección de esquema) |
| `read invoice` de `invoice-receipt.jpeg-clean.jpg` (foto de recibo) | 34 s | — |
| `read invoice` de `invoice-simple.pdf` | 27 s | — |
| `read statement` de `statement-A.pdf` (3 páginas) | 82 s | — |
| `read statement` de `statement-B.jpeg-clean.jpg` (foto) | 51 s | — |

## Banco medido (`bench`, 14 documentos inventados, 18 páginas)

| | LM Studio (informe anterior) | `llama-server` del lector |
|---|---|---|
| Campos exactos / avisados / silenciosos / omitidos | 657 / 24 / 0 / — | 655 / 26 / **1** / 0 (de 682) |
| Segundos por página p50 / p95 | 57 / 105 | **11,5 / 28,8** |
| VRAM pico (todo el equipo) | — | 21,3 GB (límite 22,5) |
| Banco completo | — | 6 min (con carga y parada) |

El error silencioso es la **fecha de factura de `invoice-simple.jpeg-degraded`**
(foto muy borrosa; impresa «01/08/2026», leída «01/09/2026» por las dos
lecturas, así que no salta aviso). **No lo causa el motor (medido):** el mismo
documento, en la misma sesión, con LM Studio (`engine: "lmstudio"`, la
configuración de siempre) da el mismo error silencioso (y tarda 77 s frente a
9,5 s). Con `llama-server` sale igual con `-fa on`, con `--threads 12` (lo que
pasa LM Studio), con `mmap` y con 5, 19 o 36 capas de expertos en la tarjeta.
La plantilla de chat es la misma byte a byte (la que LM Studio escribe en un
archivo temporal frente a la del GGUF que sirve `/props`). Así que no se ha
cambiado nada de la lectura; queda abierto como problema del modelo con fechas
borrosas (una segunda lectura con el mismo modelo no es independiente).

El veredicto global del banco sale «NO PASA» solo por «clasificación externa»
(10 % sin revisión), que es **simulada** y sale igual con `bench --simulado`:
no depende del motor.

## Configuración recomendada (motor nuevo)

| Clave | Valor | Por qué |
|---|---|---|
| `runtime.engine` | `"llama-server"` | 10 de 10 cargas en 11–13 s frente a 2 de 5 con LM Studio en la misma sesión; 4–5 veces más rápido por página. |
| `runtime.args` | `["--load-mode", "none"]` | Lectura de imagen un 60 % más rápida; usa RAM en vez de la caché de archivos. |
| `runtime.minFreeVramMb` | 7200 | = `vramBaseMb` + `vramMarginMb`; por debajo espera con «vram». Con LM Studio vuelve a 20000. |
| `runtime.minTokensPerSecond` | 5 | Red de seguridad; el mínimo medido (todos los expertos en RAM) es ≈18 tok/s. |
| `runtime.startTimeoutSeconds` | 120 | Carga de 11–15 s con el archivo en caché; margen para la carga en frío (no medida). |
| `runtime.llamaServer.contextLength` | 32768 | Ver «Contexto» al final (antes 16384). |
| `runtime.llamaServer.vramBaseMb` / `vramPerLayerMb` | 5100 / 370 | Tabla de arriba, redondeado hacia arriba, con 32768 de contexto (antes 4700). |
| `runtime.llamaServer.vramMarginMb` | 2500 | Lo que necesitan los otros programas (≈3,3 GB ya ocupados aparte) para crecer y los búferes de visión (+120 MB en la primera imagen); con él nunca se llenó la tarjeta. |
| `runtime.llamaServer.expertLayers` | 40 | Capas del modelo (`blk.0`–`blk.39`; `blk.40` es la cabeza MTP que el motor no usa). |

# Contexto: 32768 (22-12-2026)

Uso real de tokens que da el propio motor (`usage`), con documentos inventados
grandes. Con 16384 el contexto no se llegó a llenar; lo que fallaba era el tope
de **salida** de 4096 tokens: una página de extracto con más de unos 58
movimientos se cortaba y se perdía el extracto entero (`cut_off`). Un movimiento
o una línea de factura ocupa de 60 a 75 tokens de salida.

| Caso | Entrada | Salida | Con 16384 / tope 4096 | Con 32768 / tope 8192 |
|---|---|---|---|---|
| Propuesta, 40 opciones de 50 caracteres | 1223 | 71–78 | bien | bien |
| Propuesta, 200 opciones de 70 caracteres | 6385 | 86 | bien | bien |
| Propuesta, 200 opciones de 200 caracteres (máximo del contrato) | 11 141 | 66–88 | bien | bien |
| Factura con texto, 150 líneas (3 bloques) | 3831 | 3616 | bien, `too_many_lines` | bien, `too_many_lines` |
| Factura en foto, 45 líneas | 1706 | 3085 | bien, `too_many_lines` | bien, `too_many_lines` |
| Extracto con texto, 65 movimientos en una página | 3371 | 4321 | **`cut_off`** | 65 de 65 |
| Extracto con texto, 90 movimientos en una página | 4553 | 6802 | **`cut_off`** | 90 de 90 |
| Extracto en foto, 65 movimientos | 1578 | 5100 | **`cut_off`** | 65 de 65 |
| Extracto de 6 páginas de 45 movimientos | ≈2400 por página | ≈3500 por página | bien (página a página) | no repetido |

- **Peor caso medido: 11 355 tokens.** Peor caso posible con los topes: unos
  12 700 (página de texto densa más 8192 de salida). 32768 deja más del doble.
- **Coste en memoria (medido):** con 20 GB libres, 34 capas de expertos con
  16384, 33 con 32768 y 31 con 65536. 65536 no aporta nada a estos casos.
- **Propuestas:** cada línea del banco es un trabajo propio; no hay lotes que crezcan.
- **Lo que no cabe:** el texto se parte en dos y se vuelve a leer (hasta 4 veces
  por documento); una imagen falla con `cut_off`. El motor va con
  `--no-context-shift`, así que nunca descarta el principio de un documento, y una
  petición mayor que el contexto es `cut_off`, no una respuesta inválida.
  Pruebas: `test/context-limits.test.ts`.
- **No comprobado:** LM Studio (de reserva) tiene su propia política cuando algo no
  cabe; estas garantías son del `llama-server` del lector.

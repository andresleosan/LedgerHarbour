# Medición del motor local (LM Studio + Qwen4 35B A3B IQ3_S)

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

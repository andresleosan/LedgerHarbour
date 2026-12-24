# LH-082 · Diseño: el lector local en el PC con la RTX 4090

Estado: propuesto el 20-dic-2026, pendiente de la aprobación de Luis. Nada se construye ni cambia en producción hasta su «sí». El plan de construcción está en [plan.md](plan.md).

Fuentes:
- El pedido de Luis del 17-dic («un modelo de ia local bueno para pdf, otro para foto, otro para voz») y del 20-dic (el PC con Windows, RTX 4090 y 128 GB, con una cola de trabajo).
- Los diseños de [LH-080](../LH-080/diseno.md) y [LH-081](../LH-081/diseno.md), que ya dejaron la IA como pieza cambiable.
- El código de `main` en `5959f2c`: `src/modules/ai/`, `src/modules/bank/statement-pdf.ts`, `src/modules/jobs/`, `src/modules/invoices/`.
- Las fichas del modelo leídas el 20-dic-2026 (al final).

## Cambios respecto al plan

Añadido el 21-dic-2026, tras construirlo y probarlo en el PC de destino. Donde este documento y lo construido no coinciden, manda lo construido; el resto del texto se deja como se escribió.

- **Facturas asíncronas.** Ya no hay espera síncrona de 30 s (`INVOICE_WAIT_MS`). Con el lector encendido, subir la factura la pone en la cola y responde al momento; la pantalla pregunta a `GET /api/documents/{id}/reading` (en cola con cuántos trabajos van delante, leyendo, lista, falló). La factura espera como mucho `INVOICE_READ_TIMEOUT_SECONDS` (24 horas por defecto); después falla con su motivo y el dueño elige: volver a intentarlo, rellenarla a mano o el lector básico si el equipo lo tiene. Un papel que falló sigue en la lista de facturas («No se pudieron leer»). Si el lector lleva más de 24 horas sin dar señal al subir, lee Tesseract (L11).
- **Fotos.** Un JPEG de hasta 10 MB y 50 megapíxeles va al lector tal cual, sin sus metadatos (se conserva la orientación) y sin ImageMagick; el lector lo reduce a 1400 px por su cuenta. Las demás fotos (HEIC, PNG, TIFF, o un JPEG mayor) necesitan ImageMagick en el servidor; sin él, el dueño lo oye antes de encolar.
- **Modo híbrido por carpeta de intercambio.** Nuevo respecto al diseño, que solo preveía lectura local. Solo para la propuesta de una línea dudosa de «Por revisar», nunca para leer documentos. Hacen falta tres llaves: el servidor lo permite (`READER_HYBRID_ALLOWED=true`), el negocio elige «Híbrido» en Ajustes › Lector (un dato fechado de su perfil, «Local privado» por defecto) y el PC tiene `egress.mode: "hybrid"`. Sale una consulta enmascarada a una carpeta local `outbox/`, que por defecto espera la aprobación de cada paquete, y la respuesta vuelve por `inbox/`. Ver `worker/docs/intercambio.md`. **Lo que el enmascarado garantiza y lo que no** (corregido el 21-dic-2026 tras la revisión de seguridad): ninguna cifra sale (importes, fechas, cuentas, tarjetas, referencias y teléfonos se sustituyen y el esquema rechaza cualquier dígito); en una transferencia (TFR, FPI, BACS, DD, STO, CHQ, Bizum, PayPal, recibo, nómina…) solo sale el tipo de operación y palabras de un vocabulario cerrado; los nombres que conocen el PC (`privateNames`) y la app (negocio, miembros, contactos que parecen personas) se sustituyen. **No** garantiza que nunca salga un nombre de persona: en un pago con tarjeta se conserva el comercio a propósito, y un nombre sin marca de transferencia ni de pago que no esté en esas listas puede salir. Por eso `approval: "auto"` exige `privateNames` y lo recomendado es aprobar cada paquete. La respuesta externa nunca sustituye al modelo local: si no coinciden, manda la local.
- **Avisos por campo.** El lector comprueba cada valor contra la página y entrega avisos con campo y código, que la app enseña en palabras: en facturas `not_in_document`, `sum_mismatch`, `readers_disagree` y `too_many_lines`; en extractos, por página o línea, `not_in_document`, `balance_mismatch` y `readers_disagree`. Un código desconocido cae a un texto general. Una segunda lectura independiente comprueba los importes.
- **`llama-server` arrancado por el lector, con el ejecutable de LM Studio.** ~~LM Studio en lugar de `llama-server`.~~ Corregido el 21-dic-2026: el lector arranca y para su propio `llama-server` (`runtime.engine: "llama-server"`), tomando el `llama-server.exe` firmado y sus bibliotecas CUDA de la instalación de LM Studio, porque el control inteligente de aplicaciones de Windows bloquea el de llama.cpp. Escucha solo en `127.0.0.1` con una clave por arranque, sin interfaz web ni caché de indicaciones, y solo admite opciones extra de velocidad de una lista permitida. LM Studio (`lms`) queda como alternativa (`runtime.engine: "lmstudio"`). El modelo medido es Qwen4 35B A3B en IQ3_S con su proyector de visión (no Q4_K_M, L5): unos 32 GB que no caben enteros en los 24 GB de la tarjeta. Por eso el reparto es **medido**: atención y pesos compartidos en la tarjeta y, de las capas de expertos, tantas como quepan en la memoria libre (medida con `nvidia-smi`, menos un margen para los otros programas); el resto en RAM (`--n-cpu-moe`), con 16384 de contexto. Medido: 10 de 10 cargas en 11–13 s (con LM Studio, 2 de 5 en la misma sesión), 45–50 tokens por segundo y 11,5 s por página de mediana con documentos inventados (`worker/docs/medicion-*.md`). La configuración de ejemplo y la recomendada usan `llama-server`; si falta el campo `runtime.engine`, el lector usa LM Studio, como antes.
- **Ajuste por negocio.** Cada negocio elige su privacidad del lector en Ajustes › Lector («Local privado» o «Híbrido»); la pantalla dice además si el lector está encendido. El PC tiene la última palabra: si allí está en local, no sale nada.
- **Instalación sin usuario aparte.** `scripts/windows/instalar.ps1` instala para el usuario actual, sin permisos de administrador, y la tarea opcional arranca al iniciar sesión; no crea un usuario sin privilegios como decía el diseño. `desinstalar.ps1` quita solo lo que instaló.
- **Origen del modelo: decisión del operador, con sus riesgos.** El modelo configurado no es el de la ficha oficial: es un **ajuste comunitario de terceros** (`qwen4-35b-a3b-uncensored`, variante «AtomicChat AD-IQ3_S» según `ARQUITECTURA-LOCAL.md`) **cuantizado a 3 bits** (IQ3_S), y el ejecutable del motor se toma de la instalación de LM Studio, no se compila ni se descarga de llama.cpp. Riesgos que acepta el operador al elegirlo: **cadena de suministro** (pesos y ejecutable de terceros que nadie de LedgerHarbour ha auditado; se fijan por huella en `manifest.json` y `diagnose` las comprueba, pero una huella solo dice que no cambió, no que sea de fiar) y **menor resistencia a instrucciones inyectadas** en un documento (un ajuste «sin censura» y una cuantización fuerte obedecen peor las instrucciones del sistema y leen peor). Las defensas **no dependen del modelo**: el modelo no tiene herramientas ni red; cada valor se comprueba contra la evidencia de la página; los importes y saldos se suman y cuadran; las respuestas son de forma fija y, en «Por revisar», de una lista cerrada de opciones; la app vuelve a validar todo como entrada no fiable, las lecturas llevan confianza 0,79 y nada entra en los libros sin la revisión y la confirmación del dueño, salvo que el negocio active el registro automático (ver la nota del 21-dic-2026 al final): aun así, solo entra lo que pasa todas las comprobaciones automáticas, que no dependen del modelo. Un modelo engañado puede, como mucho, proponer algo equivocado que el dueño ve antes de aceptar o, con el registro automático, algo que cuadra en todas las comprobaciones y que el dueño puede corregir después.
- **El PC sí guarda algo (corrige L13).** Procesa los trabajos de la app en memoria y no registra contenido, pero guarda: los borradores de `read` (cifrados con DPAPI, caducan a los 30 días), y en modo híbrido, en su carpeta privada, las consultas enmascaradas pendientes, la caché de respuestas externas (14 días por defecto) y el registro de lo que salió. En la app, la tabla `worker_jobs` guarda en `payload` la entrada de una propuesta (descripción de la línea y opciones) mientras el trabajo está activo.
- **Extractos leídos por posiciones; el modelo, de reserva por página.** En un PDF con capa de texto y tabla de columnas (fecha, concepto, pagos, cobros, saldo), el lector lee las filas por la posición de cada palabra en la página (`worker/src/pipelines/statement-layouts.ts`), arrastra el día de una página a la siguiente, comprueba el saldo de cada día y omite las páginas sin tabla cuyos saldos cierran sin ellas. Solo una página que no entiende así va al modelo, página a página. Con un extracto real de 6 páginas: de 413 s, 70 filas y 27 avisos a ~10 s, 85 movimientos, 0 avisos y saldos que cuadran al penique. Siguen yendo al modelo las fotos, los PDF sin texto y las disposiciones que aún no lee (una sola columna de importe con signo, «DR/CR», coma decimal): `worker/docs/medicion-lectura.md`.
- **Salida a la app en su forma.** Al final de la lectura, el lector entrega periodo y fechas de fila como `AAAA-MM-DD` e importes y saldos como decimal con punto sin separadores, que es lo único que la app acepta; lo que no se puede interpretar va tal cual, para que la app lo marque.
- **Frontera endurecida y la cola con varios procesos** (21-dic-2026, tras la revisión de seguridad): de una transferencia solo sale el tipo de operación; la caché de respuestas externas se separa por negocio (`scope`); la propuesta local manda sobre la externa; un resultado tardío no resucita un trabajo cancelado. La **migración 0028** (aditiva, solo PGlite) añade a `worker_jobs` la columna `result` (solo la respuesta de una propuesta de línea, como mucho dos minutos) y la tabla `worker_readers` (id del lector y última hora de contacto), para que todos los procesos de la app vean lo mismo del lector.
- **Lo que no cambia:** L1–L4, L6–L9, L10 (confianza 0,79 y revisión humana), L12, L14–L16, la tabla `worker_jobs` (migración 0027, ampliada por la 0028), los límites por negocio y día, y que nada entra en los libros sin la confirmación del dueño salvo con «Registrar sola» (Ajustes › Lector; encendido por defecto, cada negocio puede apagarlo, AUT-4): una lectura que pasa todas las comprobaciones automáticas entra sola, en nombre de quien subió el papel y marcada como del lector en la actividad, y todo lo dudoso sigue esperando al dueño. Encendido en producción desde el 21-dic-2026: ver [encendido.md](encendido.md).

## Qué es

Un programa pequeño, el **lector local**, que corre en el PC de Luis. Pide trabajo a la app por el tailnet, lee el documento con un modelo que corre en la tarjeta gráfica y devuelve el resultado. La app comprueba ese resultado igual que hoy comprueba el de cualquier lector.

Sustituye a la IA de Google (Vertex) como lector de extractos y como IA de «Por revisar», y mejora la lectura de facturas que hoy hace Tesseract.

## Lo que ve el dueño

1. **Extracto en PDF.** Sube el PDF como en LH-080. La pantalla dice en qué va: «En cola», «Leyendo, página 3 de 12» o «El lector está apagado; se leerá cuando vuelva».
2. **«Por revisar».** Escribe qué es un pago y la propuesta llega en unos segundos. Si el lector está apagado, la app lo dice al momento y el dueño elige a mano.
3. **Facturas.** Sube la foto o el PDF como hoy. Si el lector está encendido, los campos llegan mejor leídos y con las líneas. Si está apagado, el papel espera a que vuelva y el dueño puede pedir ya el lector básico; si lleva más de 24 horas sin dar señal, lee Tesseract.
4. **Solo entra solo lo que no deja dudas, y el dueño puede apagarlo.** Todo sigue pasando por su confirmación, salvo con «Registrar sola» (Ajustes › Lector; encendido por defecto, cada negocio puede apagarlo, AUT-4): una lectura que pasa todas las comprobaciones automáticas entra sola, en nombre de quien subió el papel y marcada como del lector en la actividad, y todo lo dudoso sigue esperando al dueño.

## Decisiones

| N.º | Decisión | Motivo |
|---|---|---|
| L1 | El PC pide el trabajo a la VPS; la VPS nunca llama al PC. | El PC no abre ningún puerto y puede estar apagado. |
| L2 | La conexión va solo por el tailnet. La entrada pública rechaza `/api/worker/`. | Postura de Luis: nada expuesto a internet. |
| L3 | La cola es una tabla nueva de PostgreSQL, `worker_jobs`. Sin Redis ni servicios nuevos. | La app ya guarda sus colas en PostgreSQL. |
| L4 | Tres tipos de trabajo, por prioridad: propuesta de una línea, lectura de factura, lectura de extracto. | En los dos primeros hay una persona esperando. |
| L5 | Un solo modelo al principio: Qwen4-35B-A3B en Q4_K_M. Un segundo lector entra después, si la medición lo justifica. | Es el único cuantizado con una prueba publicada en una 4090. |
| L6 | El programa habla con el modelo por una dirección local compatible con OpenAI. No depende de llama.cpp ni de Ollama. | Cambiar de modelo o de motor es cambiar la configuración. |
| L7 | En un PDF con texto, se lee el texto, no la imagen. La imagen queda para escaneados y fotos. | Los dígitos del texto son exactos; los de una imagen se pueden leer mal. |
| L8 | Los extractos se leen página a página. | Cabe en poco contexto, se reintenta una página y se ve el avance. |
| L9 | El PC comprueba cada página antes de enviarla: los importes están impresos en la página y el saldo cuadra. Si no, la relee una vez. | Corrige la mayoría de los errores sin molestar al dueño. La app repite D9 de todos modos. |
| L10 | Las facturas leídas por el lector llevan confianza 0,79, como las de Tesseract. | Regla vigente: toda lectura local pide una revisión humana. Subirla se decide con la medición. Desde el 21-dic-2026 la confianza no sube, pero un negocio con el registro automático encendido aprueba sola la factura verificada (ver la nota al final). |
| L11 | Si el lector está apagado: la propuesta falla al momento, y la factura y el extracto esperan hasta 24 horas. Si no dio señal en las últimas 24 horas (`READER_EXPECTED_BACK_MS`), la factura la lee Tesseract. Cambiado el 24-dic-2026: antes bastaba un minuto sin señal. | Un PC que duerme o carga el modelo vuelve pronto y lee mejor que Tesseract; mientras, el dueño puede pedir el lector básico. |
| L12 | Un intento se cuenta cuando el PC toma el trabajo, no mientras espera. Tres intentos como máximo. | Un PC apagado no gasta intentos. |
| L13 | El PC no guarda nada: procesa en memoria, borra los temporales y no registra contenido. *(Corregido: ver «El PC sí guarda algo» arriba.)* | El documento solo vive en la app. |
| L14 | `STATEMENT_READER` vale `vertex` o `worker`, nunca los dos. No hay cambio automático de uno a otro. | Cada uno trata los datos en un lugar distinto; lo elige el operador. |
| L15 | Lo que devuelve el PC es una entrada no fiable: la app lo valida con el mismo rigor que una respuesta de Vertex. | Un PC comprometido no debe poder escribir en los libros. |
| L16 | El programa vive en el mismo repositorio, en `worker/`, con sus propias dependencias. | El contrato y las pruebas viajan juntos. |

## Piezas

```
Dueño ──► App (VPS, Alemania) ──► worker_jobs (PostgreSQL)
                 ▲                        │
                 │ resultado              │ trabajo (solo por el tailnet)
                 │                        ▼
          Lector local (PC, Windows) ──► modelo en 127.0.0.1 (RTX 4090)
```

### En la app

- **La cola.** `worker_jobs` guarda el tipo, a qué se refiere, el estado, los intentos y hasta cuándo lo tiene tomado el PC. No guarda el documento. *(Corregido: sí guarda en `payload` la entrada de una propuesta de línea —descripción y opciones— mientras el trabajo está activo; se borra al terminar.)*
- **La puerta del lector**, bajo `/api/worker/v1/`:
  - `claim`: toma el siguiente trabajo. Espera hasta 25 segundos si no hay ninguno.
  - `jobs/{id}/input`: descarga el archivo del trabajo que tiene tomado.
  - `jobs/{id}/heartbeat`: avisa de que sigue en ello y por qué página va.
  - `jobs/{id}/result`: entrega el resultado o el motivo del fallo.
- **El acceso.** Un token de 256 bits que solo está en el PC; la app guarda su huella. Además, la app solo responde si la petición llega por el nombre del tailnet. Sin esos dos valores en el entorno, las rutas responden 404.
- **Los tres usos:**
  - Extractos: al subir el PDF, la lectura entra en la cola. El resultado pasa por el mismo camino que hoy: cifrado del número, D9 y auditoría.
  - «Por revisar»: la petición espera hasta 40 segundos a que el PC responda.
  - Facturas: ~~la petición espera hasta 30 segundos~~. Cambiado el 21-dic-2026, tras el ensayo en Chrome: el lector real tarda de 1 a 3 minutos por factura en imagen, así que la espera síncrona caía siempre a Tesseract. Ahora, con el lector encendido, subir la factura la pone en la cola y responde al momento; la pantalla consulta `GET /api/documents/{id}/reading` (en cola, leyendo, lista, falló) y el resultado se asienta al llegar (`worker/settle.ts`). La factura espera como mucho `INVOICE_READ_TIMEOUT_SECONDS` (24 horas por defecto); después falla limpia con «el lector no terminó a tiempo» y el dueño elige: volver a intentarlo, rellenarla a mano o el lector básico si el equipo lo tiene. Descartarla mientras se lee cancela el trabajo y un resultado tardío no la resucita. Si el lector lleva más de 24 horas sin dar señal al subir, lee Tesseract; si no está instalado, el dueño lo lee en palabras claras.
- **Lo que no cambia:** los límites (200 preguntas por negocio y día, 20 páginas; las lecturas de extractos son 60 al día con el lector local y 10 con Vertex), D9, la lista cerrada de opciones y la confirmación del dueño, salvo con «Registrar sola» (Ajustes › Lector; encendido por defecto, cada negocio puede apagarlo, AUT-4): una lectura que pasa todas las comprobaciones automáticas entra sola, en nombre de quien subió el papel y marcada como del lector en la actividad, y todo lo dudoso sigue esperando al dueño.

### En el PC

- **El programa** (Node 24, TypeScript). Un bucle: tomar, leer, entregar. Un trabajo a la vez.
- **El motor del modelo.** `llama-server` de llama.cpp, que el programa arranca y vigila. Escucha solo en `127.0.0.1`.
- **La preparación del documento.** Texto del PDF con su disposición, o la página como imagen si no hay texto. Las fotos llegan ya giradas y convertidas a JPEG desde la app.
- **Las tres lecturas** (extracto, propuesta, factura), cada una con su forma de respuesta fija.
- **La instalación.** Un script de PowerShell crea un usuario sin privilegios, la tarea que arranca con Windows, las carpetas y los permisos.

## Cómo se usa bien el modelo

- **Memoria.** Q4_K_M ocupa unos 22 de los 24 GB con 32K de contexto. El contexto se fija en 16K para dejar sitio a Windows y al lector de imágenes.
- **Sin desborde silencioso.** Antes de cargar, el programa mira la memoria libre de la tarjeta. Después mide la velocidad con una frase de prueba. Si es menor que el mínimo configurado, avisa: es la señal de que parte del modelo se fue a la CPU.
- **Respuesta con forma fija.** Cada llamada lleva un esquema JSON. El modelo no puede devolver otra cosa.
- **Copiar, no razonar.** Temperatura 0 y el razonamiento apagado para copiar. Solo se enciende en bajo al releer una página que no cuadra.
- **Una sola carga.** El mismo modelo hace las tres tareas, así que no hay que cambiar de modelo entre trabajos.
- **Prioridad a quien espera.** Entre página y página de un extracto, el programa mira si hay una propuesta o una factura y la atiende antes de seguir.
- **La tarjeta también es de Luis.** `pausa` deja de tomar trabajo y descarga el modelo; `reanudar` lo vuelve a cargar.
- **Sin modelo no se toma trabajo.** El programa no pide nada hasta que el modelo está cargado. Si la tarjeta está ocupada, espera y la app lo ve como apagado: no se gasta ningún intento.

## Seguridad y datos

- **Dónde se tratan los datos.** Los documentos de clientes llegan al PC. Es un lugar nuevo de `data-location.md` y tiene que estar en Jersey, el Reino Unido o el EEE (SEC-4). **Luis tiene que decir dónde está el PC.**
- **En el PC:** disco cifrado con BitLocker, el programa bajo un usuario sin privilegios, el token en un archivo que solo ese usuario lee.
- **En la red:** el PC solo abre conexiones salientes hacia la VPS, por el tailnet. La regla del tailnet deja al PC llegar solo a ese puerto.
- **El documento como dato hostil.** Un PDF puede traer instrucciones escritas para el modelo. No tienen efecto: la respuesta tiene forma fija, el modelo no tiene herramientas ni red, y la app comprueba cada valor.
- **El tope de 20 páginas** se blinda antes de encender cualquier lector, también este. Ya está anotado en LH-080.
- **Registros.** Solo identificadores, tiempos, páginas y códigos de fallo. Nunca texto del documento ni respuestas del modelo.

## Lo que no entra

- **Voz.** La app no tiene hoy ninguna función de voz. Whisper queda como candidato para cuando exista.
- **Otros papeles** (préstamos, compras de activos, licencias, nóminas, cuentas anteriores). Hoy se guardan sin leer. Leerlos es una función nueva.
- **Un segundo lector especializado** (PaddleOCR-VL, GLM-OCR, MinerU, dots.mocr, Chandra). Entra solo si la medición muestra que hace falta. El programa ya queda preparado para añadirlo como otro papel en la configuración.
- **Subir la confianza de las facturas** por encima de 0,79.
- **Varios PC a la vez.** La cola lo admite, pero no se prueba.

## Lo que hay que comprobar en el PC antes de construir (fase 0)

Se hace a la vez que los cimientos y antes del resto. La lista completa, con qué cambia si algo falla, está en el plan.

1. El modelo carga entero en la tarjeta con 16K de contexto y el lector de imágenes.
2. La memoria libre de la tarjeta con Windows abierto, la velocidad y lo que tarda en cargar en frío.
3. La lectura de imágenes funciona con el archivo GGUF. Las fichas no lo confirman.
4. La respuesta con esquema JSON funciona con el razonamiento apagado.
5. El modelo y Tailscale funcionan desde una tarea que arranca con Windows, sin sesión abierta.

Si la lectura de imágenes falla, los PDF con texto siguen funcionando (no usan imagen) y para fotos y escaneados se prueba otro motor. Si el modelo no cabe o va lento, se elige otro antes de construir.

## Cómo se elige el modelo (el criterio de LH-082)

Un banco de pruebas con documentos inventados y su respuesta correcta: extractos en cuatro disposiciones, digitales y con aspecto de escaneado, y facturas en PDF y como foto. El programa los lee y saca una tabla: importes exactos, fechas exactas, líneas encontradas, páginas que cuadran y segundos por página. Se repite con cada modelo candidato cambiando una línea de la configuración.

## Lo que pide un «sí» aparte

1. Aprobar este diseño y el plan.
2. La migración 0027 en producción, con copia y ensayo antes.
3. Los valores nuevos en `production.env`.
4. Abrir el puerto de la app en el tailnet y bloquear `/api/worker/` en la entrada pública.
5. Instalar el programa en el PC.
6. La primera lectura real, con un extracto inventado.

## Preguntas abiertas

| Pregunta | Si no hay respuesta |
|---|---|
| ¿En qué país está el PC? | No se enciende en producción. |
| ¿Estará siempre encendido? | Se construye para que pueda no estarlo (L11). |
| ¿Windows directo o WSL2? | Windows directo. |
| ¿Quién usa la tarjeta además del lector? | El programa trae `pausa`, que descarga el modelo. |

## Fuentes del modelo, leídas el 20-dic-2026

- Ficha oficial: huggingface.co/Qwen/Qwen4-35B-A3B. Apache 2.0; texto, imagen y vídeo; 35B con 3B activos, más una tabla de 20B que no ocupa memoria de la tarjeta.
- Archivos GGUF: huggingface.co/bartowski/Qwen4-35B-A3B-GGUF. Q4_K_M 37,31 GB; Q5_K_M 43,15 GB.
- Medición en una RTX 4090: computingforgeeks.com/run-qwen4-35b-a3b-locally. Q4_K_M con 32K de contexto: 21,9 GB de VRAM y unos 158 tokens por segundo. Ninguna página mide Q5_K_M en una 4090.
- Ajuste de Ollama: leanopstech.com/blog/run-qwen4-35b-a3b-locally. Sus valores por defecto desbordan los 24 GB y la velocidad cae a unos 21 tokens por segundo.
- Ninguna de las fichas publica una medición de lectura de documentos.

## Nota del 21-dic-2026: registro automático opcional (AUT-4)

El dueño decidió que una lectura sin ninguna duda no necesita su confirmación, si el negocio lo elige. En Ajustes › Lector hay un ajuste nuevo, «Registrarla sola» (por defecto; al principio lo era la otra) o «Esperar a que yo la revise», guardado como dato fechado del perfil (`reader_auto_accept`, sin migración) y auditado al cambiar. Con él encendido:

- **Cuándo están comprobados los valores** (cambiado el 22-dic-2026; hasta entonces esperaban todas las fotos y todos los extractos). El lector manda dos señales opcionales nuevas, y una sola regla por tipo de papel las mira. Extracto (`statementProven`, `src/modules/bank/statement-pdf.ts`): `textEvidence` (todas las páginas tienen texto y cada valor se encontró en él) o `independentReading` (un segundo modelo, distinto, encontró cada valor en todas las páginas de imagen). Factura (`valuesProven`, `src/modules/invoices/reader-paper.ts`): `checks.evidence` o `independentReading`. Un lector antiguo que no dice nada no prueba nada: el papel espera, y la pantalla explica que no se pudo confirmar con una segunda lectura. Medido con 157 papeles inventados nuevos: con estas señales, ningún valor mal leído en los papeles aceptados; sin ellas, 7 de 29 fotos de extractos que cuadraban tenían un valor mal. `independentReading` no cubre las cantidades de las líneas de una factura ni la moneda.
- **Extracto:** con los valores comprobados, entra solo si cuadra (D9 sin problemas), el lector no dejó ningún aviso, exactamente una cuenta bancaria activa tiene su número y todas las líneas caen en un ejercicio abierto. Pasa por la misma confirmación que la del dueño (duplicados, periodos cerrados, reglas, el PDF como justificante).
- **Factura:** entra sola, siempre como no pagada. El lector tiene que haber visto justo eso en el papel (`paper`: `kind: "invoice"` y `payment: "unpaid"`); un abono, un recibo, otro papel, algo ya pagado, `unsure` o un lector antiguo que no lo dice esperan al dueño. `paper` se guarda con la factura (en el JSON de confianza, sin migración) y la revisión dice «Parece una nota de crédito…» o «Parece ya pagada…». Además, entra solo si el lector no dejó avisos y dice que comprobó las sumas y los valores (`checks.sums` y la regla de arriba; `checks.secondReader` solo no basta, porque son dos lecturas del mismo modelo y pueden repetir el error, medido: 1 de 16), la moneda es libras (GBP) y lo dice el papel (nada convierte: otra moneda o ninguna espera), tiene todos los datos obligatorios, el proveedor ya es conocido con categoría y tratamiento de IVA que cubren el total, no hay ningún motivo de revisión (`reviewReasons`), la fecha cae en un ejercicio abierto y en un periodo sin cerrar, no parece repetida (mismo proveedor y mismo número, o mismo total el mismo día) y ningún movimiento ya colocado en una categoría parece su pago (mismo importe y sentido, entre 31 días antes y 365 después de la factura): registrarla sumaría el gasto otra vez. Entra como «sin pagar todavía»: queda como deuda y se ofrece después contra los movimientos del banco. Es la misma aprobación que la del dueño; solo se salta la puerta de confianza 0,8, que el lector nunca alcanza (L10 sigue igual para todo lo demás). Todas estas dudas se vuelven a mirar dentro de la transacción que la aprueba, sobre la factura tal como está entonces.
- **Por qué espera** (22-dic-2026): todo lo que espera dice su motivo en la revisión. Con el ajuste encendido o apagado, porque aprobarlo a mano sería igual de malo: que no está claro si la factura ya se pagó (`payment: "unsure"`) o qué papel es (`kind: "unsure"`), que falta la moneda (junto a su campo) y que puede estar repetida (la misma regla que frena el registro automático, `src/modules/invoices/reader-doubts.ts`; se mira en cada consulta, para cualquier factura sin aprobar) y que su pago puede estar ya en los libros (`paper_payment_filed`, igual). Solo con el ajuste encendido: que el proveedor aún no es conocido. Un extracto con movimientos fuera de un ejercicio abierto lo dice en la propia lectura (`failure: "outside_open_year"`), calculado al mostrarla y sin guardarlo, así que desaparece al abrir el ejercicio. Un lector antiguo que no manda `paper` sigue sin decir nada del papel.
- **Extracto, una duda más:** si alguna línea quedaría fuera, el extracto no entra solo: porque cae en un periodo cerrado (bloqueado) o porque se da por ya registrada (un extracto que se solapa con otro, o un movimiento apuntado a mano). Confirmarlo la dejaría fuera en silencio. Tampoco entra solo si alguna línea nueva puede ser una de antes escrita de otra forma: la cuenta ya tiene otra del mismo día e importe, o un extracto importado cubre ese día (`may_be_in_books`). Dos pagos iguales el mismo día dentro del mismo extracto sí entran. La importación automática es de todo o nada (`wholeOrNothing`): dentro de su transacción rechaza el extracto entero y no escribe nada, tampoco el nombre del banco en la cuenta. En esa misma transacción se vuelve a mirar que el ajuste siga encendido y que la cuenta siga siendo la única con ese número, y se escriben el justificante, el fin de la lectura y su auditoría. El dueño puede seguir confirmándolo a mano: ve cuántos movimientos entraron y cuántos quedaron fuera por un periodo cerrado.
- **Líneas que quedan en «Por revisar» (tercer camino):** al importar un extracto (PDF confirmado por el dueño o por el lector, o CSV) en un negocio con el ajuste encendido y el lector local configurado, cada línea nueva que ninguna regla colocó recibe un trabajo `line_proposal` automático, sin palabras del dueño (`ownerText: ""`). Va en la cola de siempre, sin migración: su `subject_id` es `auto:` y el id del movimiento (uno activo por línea), su `payload` guarda aparte de la entrada del lector quién importó, la versión de la línea y qué opciones son categorías (el lector solo recibe la entrada), dura 24 horas (la privacidad se vuelve a mirar al entregarlo) y se toma **después** de todo lo demás (una pregunta del dueño, facturas y extractos van antes). Una línea que puede pagar algo pendiente (o cobrarlo) no se pregunta, y se vuelve a mirar dentro de la transacción que la coloca (`src/modules/bank/open-item-doubt.ts`): por importe y fecha, sin pedir el nombre porque el banco lo abrevia, o porque nombra a alguien con algo pendiente (un pago a plazos o de varias facturas no se reconoce por el importe). «Por revisar» lo dice. No se enlaza nada solo. Límites propios, aparte de las 200 preguntas del dueño: 100 líneas por importación y 300 al día por negocio; el resto espera al dueño. Una línea con más de 200 opciones (el máximo del contrato) no se pregunta, ni sola ni a petición del dueño: antes se recortaba la lista en silencio y se perdían primero los préstamos y los traspasos. Si el dueño pregunta, la pantalla le dice que hay demasiadas opciones y que elija a mano (`AI_TOO_MANY_OPTIONS`). Al terminar, la línea se coloca solo si se cumple todo: el ajuste sigue encendido; la respuesta es una **categoría** (factura, dinero del dueño, préstamo o traspaso esperan siempre al dueño); `agreement` es `table` o `external` (`two_pass`, el mismo modelo de acuerdo consigo mismo, no basta); el importe no pasa de £1.000 (`AUTO_CLASSIFY_MAX_PENCE`; una línea mayor ni se pregunta); la categoría es de ingresos o gastos corrientes, por su grupo y por la cuenta de los libros a la que va (bienes, deudas, préstamos y sus intereses, y dinero del dueño le esperan: `ownerJudges`); la línea sigue en «Por revisar» y sin cambios desde que se pidió (misma `updatedAt`); la categoría sigue usable y el ejercicio abierto y el periodo sin cerrar. Pasa por la misma escritura que la elección del dueño (`codeStatementMovement`), que comprueba dentro de su transacción, con la línea bloqueada, que siga esperando y sin cambios y que el ajuste siga encendido: la elección de una persona siempre manda. En esa transacción va también la auditoría, en nombre de quien importó, `review_proposal_accepted` y `{ kind, by: "reader", agreement, headingId, lineUpdatedAt }` (`lineUpdatedAt` es la versión exacta en que quedó la línea, para saber si sigue como la dejó el lector), pero **no crea regla**: las reglas solo se aprenden de una decisión del dueño. Si el lector está apagado, el trabajo caduca sin tocar nada; uno tardío no toca una línea que el dueño ya movió. «Por revisar» dice qué líneas está clasificando el lector y muestra las «Clasificadas automáticamente», cada una con «Cambiar», que la devuelve a la lista para elegir como siempre; la actividad la marca «Automático».
- **Las sugerencias no aprenden del lector:** una categoría que solo decidió el lector no cuenta como costumbre del dueño, ni en los botones rápidos ni en las sugerencias por descripción (`src/modules/bank/reader-filed.ts`). Cuenta desde que una persona coloca esa línea.
- Lo que no cumple algo espera al dueño exactamente como antes, y un rechazo nunca hace fallar el trabajo del lector. Cada registro automático se audita en nombre de quien subió el papel con `by: "reader"`, la actividad lo muestra como «El lector, en nombre de …» y las pantallas dicen «Leído y registrado automáticamente» con un enlace para abrirlo. Llevan esa marca todos los sucesos que deja el lector (importación, cada movimiento, la categoría), no solo el principal. La lectura de un extracto es del lector, pero no se marca «Automático», porque leer no registra nada. Después, una línea del banco admite otra categoría; una factura solo admite decir cómo se pagó o anularla, como cualquier factura aprobada.

## Nota del 24-dic-2026: subir muchos papeles y no perder ninguno

Sin migraciones y compatible con el lector ya instalado.

- **Una petición por papel.** La subida deja el papel en la cola y, si es un extracto, lo guarda y empieza a leerlo (`detectStatement=start`). Los límites dejan pasar una tanda (ver `docs/rate-limiting.md`) y un 429 dice cuándo seguir.
- **Turnos.** Dentro de cada prioridad los negocios se alternan (`src/modules/worker/turns.ts`), y un extracto que lleva 30 minutos esperando va con las facturas. Lo automático sigue al final.
- **Reintentos.** Si falla el PC o el modelo (`model_unavailable`, `internal`), el segundo intento espera 30 segundos y el tercero 5 minutos. Una respuesta algo tardía vale si nadie ha retomado el trabajo.
- **Dudas nuevas que frenan el registro automático:** un total de más de £1.000 y de más del triple de la mayor factura de ese proveedor aprobada por una persona (`paper_unusual_total`), y una moneda que la app no lleva (`paper_jersey_pounds`, `paper_other_currency`). La lectura no se pierde.
- **Categoría lista.** Una factura que espera al dueño pide su categoría al terminar de leerse, al final de la cola. Se guarda como propuesta en el JSON de la factura (`readerHeadingId`), nunca como su categoría; la del proveedor va primero.
- **Lo que se lee es lo que se subió.** La huella del archivo se comprueba antes de entregarlo y viaja en `X-Content-SHA256`. Un lector puede devolverla en `X-Input-SHA256`.
- **Foto de un extracto.** Llega al lector dentro de un PDF de una página.

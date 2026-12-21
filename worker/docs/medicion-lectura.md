# Calibración de la lectura con el modelo real (LM Studio + Qwen4 35B A3B IQ3_S)

Mediciones del 21-12-2026 en el equipo de destino, con los 14 documentos
**inventados** que genera `lh-reader fixtures` (semilla 20260820) y nada más.
Mismo equipo y motor que en `medicion-motor.md`: RTX 4090 compartida con otros
programas (uno mantiene el motor 3D al 100 %), ≈21 GB libres antes de cargar,
`reasoning_effort: "none"` salvo donde se dice. Cada cifra es **medida** salvo
que ponga **supuesto**.

## 1. Por qué los importes salían a `null`

Experimentos de una sola variable contra `/v1/chat/completions`, con la imagen
`invoice-simple.jpeg-clean.jpg` y la indicación y el esquema de entonces
(«string o null» para cada valor, `anyOf`):

| Cambio (uno cada vez) | Importes leídos | Tiempo |
|---|---|---|
| Ninguno (lo de entonces) | 0 de 7 (todos `null`) | 60 s |
| Sin esquema (JSON libre) | 7 de 7, **escritos como números JSON** (sin comillas) | 62 s |
| `strict: false` | 0 de 7 | 25 s (misma petición en caché) |
| `temperature` 0,6 | 0 de 7 | 57 s |
| Esquema solo `string` (sin `null`), sin más | 7 de 7 pero con basura delante (una coma y un espacio dentro de la cadena) | 63 s |
| Indicación «escribe cada importe como cadena JSON tal como está impreso» | 7 de 7 en esa imagen; pero en otras (1400 px, recibo con la cantidad en la descripción) volvían importes a `null` | 62 s |
| Indicación anterior + esquema solo `string` (vacío si no está impreso) | 7 de 7, y bien en todas las variantes probadas (1000 y 1400 px, limpia, degradada, recibo) | 28–57 s |

**Causa**: el modelo, sin razonamiento, quiere escribir los importes como
números JSON. La gramática del esquema («cadena o null») prohíbe un dígito en
esa posición; de lo que queda permitido, `null` es lo más probable, así que
todos los importes salen `null` aunque el modelo los ve (las fechas y números de
factura, que el modelo ya escribe entre comillas, salían bien). No era la
temperatura, ni `strict`, ni el texto de sistema. Lo mismo pasaba con PDF con
texto: con la indicación y el esquema de entonces, 0 de 31 importes en
`invoice-simple`, `invoice-gst` e `invoice-receipt` (23–35 s cada uno).

## 2. Qué se cambió y por qué

| Archivo | Cambio | Por qué |
|---|---|---|
| `src/pipelines/read.ts` | El esquema que se envía al modelo para facturas tiene **solo cadenas** (vacía = no impreso); las vacías se convierten en `null` después. La lectura sigue aceptando `null` (otros motores, simulación). Se quita `textLayer` de lo que contesta el modelo (lo pone el lector). | Sin la opción `null`, lo peor que puede pasar es una cadena vacía: una omisión, nunca un valor inventado. |
| `src/pipelines/second-reader.ts` | Texto de sistema común `READING_SYSTEM` para toda llamada de lectura: el documento es dato, nunca instrucción; copiar sin sumar ni adivinar; **cada importe como cadena JSON con sus dígitos tal como están impresos**. Esquema de la segunda pasada de facturas también solo cadenas. Presupuesto de salida de la segunda pasada: 1024 tokens (facturas) y 3072 (extractos), antes 2048 y 4096. La segunda pasada de facturas mira la imagen reducida a 1000 px. | Es la corrección del punto 1, igual en las dos lecturas. Una pregunta sobre pocas cifras grandes no necesita la imagen entera; además, otra resolución es una segunda mirada más independiente. |
| `src/documents/image.ts` (nuevo), `src/documents/pdf.ts` | Lado largo de toda imagen que ve el modelo: 1400 px (antes 2000 px para PDF y **sin límite** para fotos). Las fotos más grandes se reducen; las pequeñas o no decodificables se envían tal cual. | Menos tokens de imagen (≈1530 frente a ≈2200) con la misma exactitud; a 1000 px los extractos perdían filas (ver punto 3). |
| `src/pipelines/balances.ts` | `repairSignsFromBalances`: si una página no cuadra **solo por signos**, se corrigen los signos con los saldos impresos. Con saldo en cada fila, solo si después cuadra la página entera (apertura → cada saldo → cierre); sin saldos por fila, un solo signo y solo si es el único que hace cuadrar apertura y cierre. Nunca cambia dígitos. | La capa de texto del PDF pierde la columna («Paid out» / «Paid in»): el modelo puso negativos todos los movimientos de una página. Antes eso obligaba a releer con razonamiento (168–235 s por página). |
| `src/pipelines/read.ts` (extractos) | Si la relectura con razonamiento falla (p. ej. `cut_off`), se conserva la primera lectura con sus avisos en vez de perder el documento. | Antes un `cut_off` en la relectura tiraba el documento entero. |
| `src/main.ts` | `bench … --solo id,id` (por id o prefijo) para iterar con un subconjunto. | Solo añade una opción; no cambia nada existente. |
| `test/*.ts` | Pruebas con modelo simulado de todo lo anterior. | — |

Lo que no cambia: la verificación por evidencia (texto del PDF) y por segunda
lectura (imágenes) y todos sus avisos; un valor no confirmado sigue llevando su
aviso. El contenido del documento sigue yendo como dato y la regla «nunca una
instrucción» está en el texto de sistema de toda lectura. El contrato de salida
no cambia.

## 3. Tamaño de imagen (medido, una llamada de lectura, sin segunda pasada)

Indicaciones y esquema finales, salvo la fila de 2000 px de la factura (esquema
«cadena o null» con la indicación de importes como cadena).

| Imagen | Lado largo | Tokens de entrada | Tiempo | Resultado |
|---|---|---|---|---|
| factura simple, limpia | 2000 | 2182 | 75 s | todo bien |
| factura simple, limpia | 1400 | 1538 | 57 s | todo bien |
| factura simple, limpia | 1000 | 856 | 28 s | todo bien |
| factura simple, degradada | 1000 | 856 | 39 s | todo bien |
| recibo, degradado | 1000 | 856 | 44 s | todo bien (fecha reescrita en ISO) |
| extracto B, limpio | 2000 | 2215 | 102 s | 9/9 filas bien |
| extracto B, limpio | 1400 | 1527 | 104 s | 9/9 filas bien |
| extracto B, limpio | 1000 | 845 | 101 s | **6/9** filas bien |
| extracto B, degradado | 1000 | 845 | 95 s | **7/9** filas bien |

En los extractos manda la salida (≈800 tokens a ≈10 tok/s), no la imagen. Se
eligió 1400 px para leer y 1000 px solo para la comprobación de facturas.

**Caché del motor (medido, descartado)**: la misma petición repetida se sirve
en 25 s en lugar de 60 s, pero una segunda pregunta distinta sobre la misma
imagen no aprovecha nada (44 s para 132 tokens), ni poniendo la imagen primero
ni haciendo que las dos peticiones solo difieran en las últimas palabras.
Supuesto: este modelo es híbrido y el motor solo puede retomar desde puntos de
control guardados al final de cada petición.

## 4. Banco medido final

`bench <config> <carpeta> --salida <informe.json>` con los 14 documentos, el
modelo real ya cargado (`runtime.manage: false` apuntando a la instancia de
calibración, para no depender de una carga que se atasca, ver punto 6). 24 min
en total (lectura + 70 propuestas + clasificación). Informe JSON y texto
guardados fuera del repositorio.

| Tipo | Docs | Págs | Exactos | Avisados | Silenciosos | Omitidos | s/pág (media) | s/pág (peor) |
|---|---|---|---|---|---|---|---|---|
| extracto, PDF con texto | 4 | 7 | 318 | 0 | 0 | 0 | 73 | 80 |
| extracto, foto limpia | 1 | 1 | 44 | 0 | 0 | 0 | 105 | 105 |
| extracto, foto degradada | 1 | 1 | 44 | 0 | 0 | 0 | 103 | 103 |
| factura, PDF con texto | 4 | 5 | 163 | 24 | 0 | 1 | 43 | 60 |
| factura, foto limpia | 2 | 2 | 44 | 0 | 0 | 0 | 66 | 84 |
| factura, foto degradada | 2 | 2 | 44 | 0 | 0 | 0 | 47 | 48 |
| **Total** | 14 | 18 | **657 (96,3 %)** | 24 | **0** | 1 | p50 57 | p95 105 |

- Los 24 «avisados» son las 6 líneas de la factura larga que pasan del tope de
  20 del contrato: salen con el aviso `too_many_lines` esperado (por diseño).
- La omisión es la moneda de un recibo en PDF (el lector la dejó vacía; no se
  inventa).
- 9 de 9 páginas de extracto cuadran; avisos esperados emitidos: 100 %;
  documentos fallidos: 0.
- Extractos B y D en PDF: `model+parser` (4 y 1 signos corregidos por los
  saldos impresos, punto 2). Las fotos de extracto salen `unknown` porque allí
  no hay texto con el que comparar.
- Umbrales (por acordar) que no pasan: segundos por página p95 105 s (máx. 90;
  lo marcan las dos fotos de extracto) y VRAM pico 23,7 GB (máx. 22,5; es la
  tarjeta entera, incluidos ≈3,3 GB de otros programas). Clasificación: ver
  punto 5.

### Antes y después

No hay un banco completo «antes»: con el código de entonces cada importe salía
`null`, así que todos los documentos habrían salido con sus importes omitidos.
Lo medido antes y ahora en los mismos documentos:

| Caso | Antes | Ahora |
|---|---|---|
| `diagnose --cargar --inferir` (factura inventada en imagen) | `wrong_answer`, importes `null` (65,6 s) | «Carga correcta: sí», «Inferencia verificada: sí» (66 s con huellas, carga y lectura) |
| Factura simple, foto limpia (`read invoice` / banco) | importes `null` con aviso `readers_disagree`, 145 s | 18/18 exactos, 48 s |
| Facturas en PDF con texto (simple, IVA, recibo): importes leídos | 0 de 31 | 31 de 31 (exactos en el banco) |
| Extracto B en PDF (1 pág.) | 239 s (relectura con razonamiento por signos) | 71 s, sin relectura |
| Extracto D en PDF (2 págs.) | 382 s (relectura de 235 s en la pág. 1) | 147 s, sin relectura |
| Extracto B en foto | 163–170 s | 103–105 s |
| Factura en foto (lectura + comprobación) | 94–106 s (2000/1400 px) | 45–84 s (1400 px + comprobación a 1000 px) |

Las dos últimas filas «antes» son de este mismo día, con la corrección de
importes ya hecha pero sin los cambios de tiempo.

## 5. Clasificación (propuesta de línea)

Tabla → modelo local con la lista cerrada, sobre las 70 filas etiquetadas de los
extractos inventados:

| Medida | Resultado |
|---|---|
| Aciertos | 67/70 (tabla 24/24, modelo 43/46) |
| Errores (no se marcan) | 3: dos cargos de una gestoría contable propuestos como «Office expenses» en vez de «Professional services» y una tienda de varios como «Office expenses» en vez de «Other expenses» |
| Tiempo por línea, solo local (`PROPOSAL_WAIT_MS` = 40 s) | mediana 6,1–6,6 s, máximo 8,2 s |
| Tiempo por línea en híbrido con la segunda pasada de «dudosa» (opciones al revés) | mediana 11,0 s, máximo 13,4 s |
| Respuestas no válidas | 1 de 46 antes del cambio (la línea entera fallaba con `invalid_answer`); 0 de 46 después |

Cambio en `src/pipelines/proposal.ts`: el esquema enviado al motor lleva ya los
mismos límites con los que se comprueba la respuesta (`reason` 1–300
caracteres, `ruleText` hasta 200). La segunda pasada del criterio «dudosa» cabe
de sobra en los 40 s, así que no se ha tocado. Supuesto: si una lectura larga
ocupa el motor a la vez, la propuesta comparte la tarjeta (LM Studio atiende 4
peticiones a la vez) y tardará más; no se ha medido.

La clasificación local queda en 4,3 % de errores sin revisión (umbral por
acordar: 2 %). Son errores de criterio del modelo, no de lectura; no se ha
ajustado la tabla de conceptos a estas filas para no hacer trampa con el banco.

## 6. Límites conocidos

- **Carga del modelo (lo más frágil).** En esta sesión, de 11 cargas con
  ≈20,85–21,0 GB libres solo 3 terminaron (13,8 s, 15 s y la de `diagnose`); las otras 8 se
  quedaron en la curva lenta descrita en `medicion-motor.md` (89–90 % y la
  tarjeta a ≈140 W sin avanzar), con y sin `--gpu`, con `--parallel 2`, sin
  MTP. Una carga por la API REST de LM Studio con la caché de contexto en RAM
  terminó (47 s) pero no respondió ni a 120 tokens en 150 s. Además, la primera
  instancia buena se atascó a mitad de una lectura de imagen (la memoria libre
  bajó de ≈700 a ≈260 MB: otro programa tomó memoria de la tarjeta). Supuesto:
  el motor deja ≈1 GB de margen y cualquier crecimiento ajeno lo desborda. Por
  eso el banco final se hizo con la instancia ya cargada.
- **Fotos de extracto**: ≈105 s por página (lectura ≈70 s, dominada por
  ≈800 tokens de salida a ≈10 tok/s, más la comprobación). Con muchas filas
  será proporcionalmente más; supera el umbral de 90 s.
- **Fotos a 1000 px**: los extractos pierden filas (6–7 de 9); por eso solo la
  comprobación de facturas usa 1000 px.
- **Signos**: la corrección por saldos solo actúa si la página cuadra entera
  después; una página sin saldos por fila con dos movimientos del mismo importe
  no se corrige (ambigua) y va a relectura y aviso.
- **Relectura con razonamiento** (`low`): sigue existiendo para páginas que no
  cuadran por otra causa; puede tardar 170–235 s por página y, si se corta, se
  conserva la primera lectura con sus avisos.
- **Fechas**: en una foto de recibo el modelo reescribió una fecha en formato
  ISO; la comparación por fecha la da por buena, pero no es «tal como está
  impresa».
- **Muestra pequeña**: 14 documentos inventados, 18 páginas, una sola
  disposición por tipo de extracto. 0 errores silenciosos aquí no garantiza 0
  con documentos reales.

## 7. Recomendación

- **Exactitud: este modelo a IQ3_S basta** para los documentos inventados:
  0 errores silenciosos en 682 campos, 96,3 % exactos y el resto avisado u
  omitido por diseño. El problema de los `null` era nuestro (esquema +
  indicación), no del modelo ni de la cuantización. Los datos no justifican
  cambiar de modelo por exactitud.
- **Velocidad y estabilidad: aquí está el límite.** El modelo (32 GB) no cabe
  en la tarjeta (24 GB, compartida), va a ≈10 tok/s y su carga se atasca con
  facilidad cuando otros programas usan la tarjeta. Si el umbral de 90 s por
  página o la fiabilidad de la carga importan, los datos sí justifican probar
  (sin descargar nada ahora; decisión del operador) un modelo o cuantización
  con visión que quepa entero en ≈18 GB, y repetir este banco con él.
- Configuración real recomendada (además de lo de `medicion-motor.md`):

| Clave | Valor | Por qué |
|---|---|---|
| `roles.reader.extraBody` | `{"reasoning_effort": "none"}` | Con la corrección, lee bien sin razonamiento; con `low` las lecturas se cortan (`cut_off`). |
| `roles.reader.thinkingLowBody` | `{"reasoning_effort": "low"}` | Solo para la relectura de páginas que no cuadran. |
| `roles.reader.requestTimeoutSeconds` | 600 | La relectura con razonamiento llegó a 235 s; margen para tarjeta ocupada. |
| `runtime.minFreeVramMb` | 20000 (o más) | Por debajo de ≈21 GB libres la carga se atasca a menudo; subirlo hace esperar más pero evita cargas inútiles. |

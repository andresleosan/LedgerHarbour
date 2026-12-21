# LedgerHarbour · Arquitectura local de Windows

**Guía de relevo para diseño e implementación · 20 de diciembre de 2026 · LH-082**

> **Nota del 21-dic-2026 (revisión de seguridad).** Esta guía describe el punto de partida. Lo construido después cambia varias afirmaciones de abajo, que se corrigen en su sitio: el motor es un `llama-server` que el lector arranca por su cuenta (el ejecutable se toma de la instalación de LM Studio; LM Studio queda como alternativa), los borradores se guardan **cifrados** con DPAPI, la respuesta externa debe venir **en el mismo orden** que las filas, y el modo híbrido envía la descripción **enmascarada** de una fila (no solo conceptos de una lista cerrada). Lo vigente: [worker/README.md](worker/README.md) y [worker/docs/intercambio.md](worker/docs/intercambio.md).

Abre en el editor la carpeta **LedgerHarbour-avanzar** del escritorio. Aquí están el lector de Windows y sus pruebas. La copia hermana `LedgerHarbour` corresponde a `main`. El punto de partida de esta guía es el commit local `b852fd1` sobre `eefb6c0`, en HEAD separado. Conserva esta copia y sus commits.

**Primer encargo para el agente.** Reproduce el lector con datos sintéticos y construye un diagnóstico de capacidades y un banco de pruebas. Mide Qwen antes de cambiar el recorrido de un documento. El primer hito debe funcionar sin servidor de LedgerHarbour, sin ChatGPT y sin obligar a instalar otro modelo.

## 1. Objetivo y estado de partida

El usuario elige cómo procesar cada documento, revisa las propuestas y confirma qué se incorpora a LedgerHarbour. La aplicación conserva la autoridad sobre el negocio, las cuentas, los permisos y los asientos. El lector de Windows prepara borradores. El libro del contable es opcional.

| Componente | Situación comprobada en esta PC | Trabajo pendiente |
| --- | --- | --- |
| Entrada | [Lector.cmd](worker/Lector.cmd) y [CLI](worker/src/cli.ts) para PDF y JPEG. PDF de hasta 10 MiB y 20 páginas. | Diagnóstico, errores claros, cola y panel. |
| Qwen4 35B A3B | AtomicChat AD-IQ3_S v6 con proyector de visión F16; hoy lo sirve un `llama-server` que arranca el lector (ejecutable tomado de LM Studio), con LM Studio como alternativa. Se probaron factura PDF/JPEG y extracto PDF sintéticos. El adaptador Repair LoRA está descargado e inactivo. | Medir tiempos, memoria y exactitud. La propuesta Q4_K_M de L5 del diseño inicial quedó desactualizada para esta instalación. |
| PaddleOCR-VL 1.8 y PP-DocLayoutV4 | Archivos descargados. | Validar ejecución local, tablas, escaneos y disposición de página. |
| NuExtract3 4B | Archivos descargados. | Validar extracción a JSON y comparar campo por campo con Qwen. |
| Revisión en ChatGPT | Intercambio manual de conceptos y referencias. Se probó con respuesta simulada. | Vista previa y controles de privacidad. No hay integración automática con la suscripción. |
| Resultados | Borrador local cifrado con DPAPI del usuario (antes JSON en texto claro), estado `pending_review`. Se comprueban algunos formatos de extracto y saldos. | Protección en disco, validación más amplia y revisión en la app. |
| Integración | [Contrato v1](src/modules/worker/contract.ts) y configuración del lector disponibles. | API, cola persistente en la app, conector, panel, recuperación e instalación. |

**Entorno observado.** Windows, Ryzen 9 5950X, 128 GB de RAM y RTX 4090 de 24 GB compartida con otras aplicaciones. Modelos en `%USERPROFILE%\LedgerHarbour-Models`, con inventario en `manifest.json`. LM Studio escucha localmente en `127.0.0.1:1234` cuando se usa el lanzador. La memoria libre varía durante el día.

**Bloqueo conocido.** Windows bloqueó la carga de una biblioteca de PyTorch y una biblioteca de la variante CPU de llama.cpp. Mantener las protecciones. Evaluar entornos compatibles y permitidos con un ejemplo sintético aislado. Mostrar «descargado», «carga correcta» e «inferencia verificada» por separado. Si una prueba falla, conservar Qwen vía LM Studio. No descargar más pesos hasta medir la necesidad.

## 2. Recorrido objetivo

```text
Archivo local                         LedgerHarbour (integración futura)
      │                                   │
      │                         El PC solicita trabajo por red privada
      └─────────────────┬─────────────────┘
                        ▼
             Comprobar formato y límites
                        ▼
       Texto PDF por filas o imagen de cada página
                        ▼
      Lectura local → extracción → validación contable
                        ▼
        ┌───────────────┴──────────────────┐
        ▼                                  ▼
 Clasificación local             Paquete mínimo revisable
        │                        → ChatGPT manual opcional
        │                        → validar y unir por referencia
        └───────────────┬──────────────────┘
                        ▼
      Borrador → revisión humana → confirmación en la app
```

Distinguir el origen del documento del lugar de inferencia. Con un archivo abierto desde el escritorio se puede trabajar enteramente en la PC. Con una tarea de la app el servidor de LedgerHarbour ya tiene el documento y recibe la lectura validada. En ambos casos el modo local excluye proveedores externos de IA. Un error o falta de memoria nunca cambia el modo elegido.

### Lectura y gestión de modelos

- Reutilizar [preparación de PDF](worker/src/documents/pdf.ts), [cliente local](worker/src/model/llm-client.ts), [lectura](worker/src/pipelines/read.ts) y [propuestas](worker/src/pipelines/proposal.ts). El contenido del archivo es entrada no fiable. Los modelos trabajan sin herramientas ni acceso externo.
- Conservar la capa de texto cuando sea utilizable. Procesar escaneos y fotos por imagen. Comparar PaddleOCR con la visión de Qwen y NuExtract con la extracción actual sobre los mismos ejemplos. Si aportan mejoras, incorporarlos por tipo de página. Mantener el contrato de salida y la evidencia del origen de cada campo para revisión.
- Empezar con un trabajo de inferencia a la vez. Medir VRAM disponible, comprobar el motor y realizar una inferencia corta antes de tomar trabajo. Liberar únicamente las instancias creadas por el lector. Si falta memoria, esperar o pausar con motivo visible.
- Perfiles propuestos: **equilibrado** para uso diario, **máximo** cuando la GPU esté libre, **trabajo creativo** para reservar recursos o pausar, **nocturno** para lotes en una franja elegida. Fijar umbrales después de medirlos. Ningún perfil altera la privacidad ni cierra otras aplicaciones.

## 3. Privacidad y recuperación de datos

| Modo | Qué puede salir hacia ChatGPT | Qué conserva el lector |
| --- | --- | --- |
| Local privado, predeterminado | Nada. | Lectura completa y clasificación local. |
| Híbrido estricto, manual disponible | Instrucciones fijas, etiquetas de categoría que no necesitan enmascarado, UUID aleatorios por fila, el sentido del importe y la descripción **enmascarada** de la fila (en transferencias, solo el tipo de operación; ver `worker/docs/intercambio.md`). El enmascarado reduce, no elimina, el riesgo de que salga un dato personal. | Originales y vínculo temporal entre cada referencia y su fila. |
| Híbrido avanzado, propuesta desactivada | Solo atributos derivados aprobados para una tarea concreta, tras revisar el paquete exacto. | Datos originales y vínculo local. Definir primero el beneficio y el riesgo de identificación. |

**El intercambio actual se limita a clasificar gastos.** Admite cinco categorías y `unclassified`. El modelo externo carece de originales para verificar cifras, transcribir o reconstruir documentos. Incluso un concepto general puede ser sensible. Ante dudas, elegir local.

1. Construir el mensaje desde cero con una lista permitida. Excluir imágenes, OCR, texto libre, nombres, cuentas, identificadores fiscales, importes, fechas, metadatos y rutas. Un modelo puede sugerir conceptos, pero la validación determinista decide qué puede salir. Bloquear cualquier campo inesperado.
2. Mostrar el mensaje exacto. Solo el usuario decide si lo copia a ChatGPT y pega la respuesta. Mantener separado cualquier futuro proyecto de API con autorización y coste propios. No reutilizar cookies ni credenciales de la suscripción.
3. Reutilizar [review.ts](worker/src/pipelines/review.ts). Asociar cada UUID con la ruta de la fila del borrador local. Aceptar una respuesta por referencia y rechazar el lote entero si faltan filas, hay duplicados, referencias ajenas o campos adicionales. ~~El orden de la respuesta puede cambiar.~~ Lo construido exige el mismo orden que las filas y rechaza la respuesta entera si no. La categoría se añade como propuesta. Nunca sustituir importes o datos identificativos con valores del chat.
4. Ejemplo sintético: la segunda línea se vincula a un UUID y al concepto `power`. Si ChatGPT la devuelve primero como `Utilities`, se añade esa propuesta a la segunda línea. El nombre del proveedor y el total se recuperan de la lectura local. El vínculo actual vive en memoria y se pierde al cerrar.
5. Para una futura reanudación, diseñar una bóveda local opcional que proteja el borrador y la tabla de referencias con cifrado autenticado y claves protegidas por Windows. Vincular negocio, documento, versión, sesión, ruta, tipo y caducidad. Invalidar al consumir, cancelar, editar el documento o vencer. Si falla la integridad o falta la clave, detener la importación. Probar usuarios distintos, reinicio, manipulación y eliminación por caducidad.

**Diferenciar seudonimización y cifrado.** Los UUID son referencias temporales. ~~Hoy el lanzador guarda borradores legibles~~ El lanzador guarda los borradores cifrados con DPAPI del usuario en `%LOCALAPPDATA%\LedgerHarbour\Borradores` y los borra a los `draftTtlDays` días. Evitar documentos reales durante el desarrollo. Para trabajos de servidor, aplicar L13 del diseño de LH-082 y procesar en memoria sin copias persistentes. Reservar la bóveda para el uso interactivo que requiera reanudación. Revisar también los registros y temporales del motor. No incluir contenido, rutas sensibles ni secretos en telemetría.

## 4. Controles contables y revisión

- **Facturas.** Revisar proveedor, número, fechas, moneda, subtotal, impuestos y total. Validar sumas con unidades monetarias exactas. Señalar ausencias, discrepancias y posibles duplicados por negocio. El contrato actual admite 20 líneas. Si se supera, mostrar el límite y evitar el truncado silencioso.
- **Extractos.** Contrastar cifras con la fuente, signos, continuidad entre páginas, saldo inicial más movimientos y saldo final. Reutilizar [balances.ts](worker/src/pipelines/balances.ts). Una relectura acotada y luego revisión si sigue sin cuadrar. No inventar movimientos compensatorios.
- **Clasificación.** Separar gastos, abonos, préstamos y transferencias. Ofrecer solo opciones autorizadas del negocio. Una coincidencia dudosa queda pendiente. Proponer reglas por proveedor únicamente después de confirmación explícita, con historial, edición y revocación por negocio.
- **Pantalla de revisión.** Mostrar original y propuesta lado a lado, página y fila, advertencias y motivo. Permitir corregir, rechazar o confirmar. El servidor revalida permisos, esquema, duplicados y saldos antes de aceptar. Un reintento nunca crea un segundo asiento.

## 5. Conector y operación continua

Seguir el [diseño LH-082](docs/roadmap/work/LH-082/diseno.md) y contrastar cada fase del [plan](docs/roadmap/work/LH-082/plan.md) con el código actual.

- La app mantiene `worker_jobs` en PostgreSQL con referencias, estado, intentos y vencimiento. Evitar duplicar documentos y resultados en la cola. El PC inicia conexiones HTTPS salientes por la red privada. Bloquear rutas del lector en la entrada pública. Sin puertos entrantes desde la red al PC.
- Prioridad del contrato v1: `line_proposal`, `invoice_read`, `statement_read`. Espera de solicitud de hasta 25 s, reserva de 120 s, renovación cada 30 s y hasta tres intentos al tomar el trabajo. Validar versión, identidad, intento vigente, pertenencia al negocio y esquema específico por tipo. Descartar resultados tardíos y hacer idempotente la entrega.
- Si el PC está apagado, prever selección manual para propuestas, Tesseract para facturas según el diseño y espera limitada para extractos. Evitar cambios implícitos a un proveedor de IA externo. Separar la revisión manual en ChatGPT del tiempo de reserva de la cola.
- Panel local de Windows con estado, memoria, modelo, progreso por página, tiempos, alertas sin contenido, modo y controles de pausa, reanudación, cancelación y reintento. Incluir prueba sintética de diagnóstico.
- Instalador reversible, usuario con permisos mínimos, inicio opcional con Windows, comprobación de instancia única y recuperación tras suspensión o reinicio. Verificar que el motor funciona bajo la identidad seleccionada. Guardar configuración y secretos fuera del repositorio. Verificar requisitos de ubicación del equipo, cifrado de disco y acceso antes de habilitar datos reales.

## 6. Orden de construcción y pruebas de aceptación

| Lote | Entrega | Cómo demostrar que está lista |
| --- | --- | --- |
| 1 | Diagnóstico y banco sintético | Inventario por modelo, caso PDF con texto, JPEG y extracto multipágina. Informe reproducible con exactitud por campo, saldos, errores, tiempos de carga y lectura, RAM y VRAM. Separar resultados simulados de inferencia real. |
| 2 | Gestor de recursos y adaptadores | Con GPU ocupada espera sin cerrar aplicaciones. Comparativa con la línea base antes de activar cada modelo. Un modelo bloqueado aparece como no disponible. |
| 3 | Privacidad y bóveda | Pruebas con identificadores señuelo, instrucciones maliciosas, respuestas desordenadas, duplicadas, de otro negocio y vencidas. Comprobar que el paquete y los registros excluyen originales. Verificar que el modo local funciona desconectado. |
| 4 | Validación y reglas | Casos con impuestos, abonos, facturas repetidas, páginas ausentes y saldos incorrectos. Toda discrepancia llega a revisión. Una regla de un negocio no afecta a otro. |
| 5 | Cola y conector | Primero servidor simulado y base de pruebas. Cortar la conexión, vencer la reserva y reintentar. Comprobar una única entrega válida, credenciales inválidas rechazadas y ausencia de publicación automática. |
| 6 | Panel, instalador y recuperación | Arrancar, pausar, suspender, reanudar y desinstalar en entorno de prueba. Mostrar errores accionables y comprobar que no quedan procesos del lector duplicados. |
| 7 | Prueba de volumen | Ampliar a cientos de documentos sintéticos con importes esperados, rotaciones, baja calidad y diseños variados. Comparar exactitud y latencia por tipo, incluidos percentiles 50 y 95. Documentar límites antes de decidir el despliegue. |

La voz queda para una fase posterior de [LH-082](docs/roadmap/tasks/LH-082.json). La ficha seguirá pendiente hasta completar sus criterios. Acordar antes de desplegar los umbrales de calidad, la retención de borradores y qué atributos, si alguno, justificarían el modo avanzado.

## 7. Inicio rápido para el siguiente agente

Lee [AGENTS.md](AGENTS.md), [AVANZAR.md](docs/roadmap/AVANZAR.md), la ficha, el diseño, el plan y el [README del lector](worker/README.md). Los auxiliares de la VPS pueden faltar en Windows. Trabaja con datos inventados, sin cambios en producción ni publicación durante este relevo.

Desde la raíz de la copia de avance, en PowerShell con Node 24 para el lector:

```powershell
git status -sb
git log -2 --oneline
Set-Location worker
node --version
# Si faltan dependencias, ejecutar npm ci antes de la verificación.
npm run check
node dist/lh-reader.mjs check-config config.example.json
```

Referencia previa: 24 pruebas superadas en el lector. La validación de configuración comprueba la forma del archivo. La inferencia se verifica aparte con documentos sintéticos. La app raíz tiene sus propios requisitos de Node y pnpm. Si cambia el contrato, editar la fuente de la app, ejecutar `node scripts/sync-contract.mjs` desde `worker` y probar ambos lados.

**Entrega esperada del primer lote:** resultados comparables por modelo y formato, fallos reproducibles, recomendación de qué activar y lista de decisiones abiertas. Mantener separado lo que se midió de lo que sigue siendo una propuesta.


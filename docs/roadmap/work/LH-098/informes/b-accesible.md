# Accesible: lector de pantalla, teclado, letra grande y Safari (24-12-2026)

Copia `interfaz`, rama `b-accesible`, desde `fe93624`. Datos inventados. Nada subido ni publicado.

## Cómo se miró
- **[demostrado]** App compilada, Chromium a 390 px en español. Un oyente dentro de la página apuntó todo lo que entra en una región viva y cada cambio de foco; en cada paso se leyó además el árbol de accesibilidad (`ariaSnapshot`, y por CDP los nombres de los controles).
- Tareas recorridas: entrar, crear negocio, primer día, subir 4 papeles con el lector simulado, aprobar desde la lista y desde la página, corregir un total dudoso, importar un extracto en PDF y corregir una línea, revisar una línea del banco y deshacerla, crear una venta (hasta el último paso), GST, invitar, añadir un movimiento.
- 38 pantallas del negocio medidas a 320 px, a 1280 px y con la letra del navegador al doble (ajuste real de Chromium, no un estilo). 24 pantallas recorridas con Tab, a 390 y a 1280.

## Qué fallaba y qué se cambió
| # | Qué pasaba | Cómo se vio | Arreglo |
|---|---|---|---|
| 1 | Subir papeles leía una frase por papel: con 8 papeles, 10 frases | [demostrado] | Se anuncia al empezar cada fase y al acabar. Los números siguen cambiando en pantalla, en silencio |
| 2 | En la factura, el teclado se quedaba en ninguna parte al cancelar un dato o elegir categoría | [demostrado] | Vuelve a la línea del dato |
| 3 | Al aprobar, la siguiente factura empezaba desde lo alto de la página | [demostrado] | El foco va a su título |
| 4 | El extracto aparecía leído, y luego importado, sin foco | [demostrado] | Va a «Esto dice el extracto» y después a «Líneas por revisar», solo si el foco se había perdido |
| 5 | El extracto en PDF releía todo el aviso en cada página | [leído] | El avance por página ya no se anuncia |
| 6 | Al pasar de paso en un formulario del móvil solo se oía el nombre de la casilla, no la pregunta | [demostrado] | Se oye «Paso 2 de 3. ¿Qué estás cobrando?» |
| 7 | GST: al cambiar de periodo se perdía el foco y no se decía el periodo nuevo | [demostrado] | Vuelve a la flecha y se anuncia el periodo |
| 8 | Los diálogos decían la pregunta, no la consecuencia | [demostrado] | La explicación va unida al diálogo |
| 9 | Nombres iguales en filas: el menú de un papel solo decía el archivo; 20 botones «Dejar de usar»; «Aprobar» de dos facturas del mismo proveedor | [demostrado] | El menú dice proveedor y archivo; el botón, la categoría; «Aprobar» lleva el importe como descripción |
| 10 | El buscador de categorías no decía cuántas encontraba; «1 categorías» | [demostrado] | «1 resultado», «1 categoría» |
| 11 | «Cuentas y extractos» decía «Cargando…» cinco veces | [demostrado] | Lo dice la página una vez |
| 12 | Letra al doble: 5 pantallas se salían de lado (declaraciones, cierre del año, libros, nóminas, solicitudes); el menú «Más» montaba palabras; «Descartar» se salía de su botón; el nombre del negocio, cortado | [demostrado] | Caben. A tamaño normal no cambia nada visible |
| 13 | El teclado del móvil tapaba el botón fijo | [leído] | En Android la página se acorta y el botón queda encima; con poco alto, la barra de abajo deja de ser fija ([demostrado] solo con una ventana baja) |

Estaba bien y no se tocó: errores unidos a su campo y foco en el primero, un solo h1 por pantalla, foco visible en todo, nada inalcanzable ni atrapado, contraste, «reducir movimiento» (regla general; los desplazamientos por código también la respetan) y nada cortado a 320 px. No existe modo oscuro.

## Safari (todo [leído], sin ejecutar en WebKit)
- **Arreglado.** Safari no da el foco al botón pulsado: al cerrar un diálogo vuelve igual (probado imitándolo en Chromium), y un error ya no mueve «Cancelar» bajo el puntero. En informes y en ventas, en ordenador, cada fila podía abrir la última, porque Safari no trata una fila de tabla como contenedor. Fechas vacías o descentradas en iPhone. Casilla de mes sin ejemplo en Safari de Mac. `100vh` de la portada.
- **Sin problema.** Letra de 16 px en los campos, `dialog`, `:has`, `dvh`, `Intl`. No hay `field-sizing` ni ventanas o descargas tras una espera. El lookbehind que llega al navegador pide Safari 16.4.

**Para probarlo cuando el dueño acepte la descarga:**
```
corepack pnpm exec playwright install webkit
LH_E2E_FAST_PORT=4200 corepack pnpm test:e2e:webkit
```
Usa `playwright.webkit.config.ts` (iPhone 15). Ni las pruebas normales ni la CI lo leen. Sin el motor, avisa y no descarga nada. Delante del servidor de pruebas hay un paso que quita `Secure` a la cookie, porque Safari no la guarda en `http://127.0.0.1`; la app no cambia. Ensayo sin WebKit: `LH_E2E_STAND_IN=chromium`.

## Pruebas
- Nuevas: `tests/e2e/experience/by-ear.spec.ts` (3 recorridos: papeles y aprobación; extracto, venta y GST; letra al doble), vistas fallar con la app de antes. Cada una falló en su primera comprobación; las siguientes del mismo recorrido solo se han visto pasar. Y `tests/unit/e2e/plain-cookies.test.ts`.
- Sin prueba propia: filas 5, 9 (salvo el menú del papel), 11 y 13, y lo de Safari salvo devolver el foco al diálogo.
- Tipos y lint limpios. `tests/unit`: 2.244 bien; después de los últimos retoques, solo `ui`, `upload` y `e2e`: 253 bien.
- E2E, 26 grupos: 494 bien y 2 mal de 496. Uno era un fallo mío (el nombre de la categoría salía dos veces en Ajustes), corregido. El otro, un socket que Windows negó (`ERR_NO_BUFFER_SPACE`). Repetidos junto a `settings`, `tenancy`, `onboarding`, `smoke`, `branding`, `auth-onboarding` y `production`: bien; otro socket negado se repitió solo y pasó.
- `tests/e2e/reader/` con un servidor: 15 bien.
- Ensayo de iPhone con Chromium: 44 bien. Quedan fuera 3 pruebas que usan el menú de cuenta del ordenador.

## Qué queda
- **Decisión: fotos HEIC.** El selector del iPhone puede entregar HEIC, y si el servidor no tiene conversor la lectura falla con un aviso. Se podrían convertir a JPEG en el teléfono, pero entonces el original guardado sería la copia.
- En iPhone el teclado sí tapa el botón fijo: Safari ignora el ajuste. «Intro» o «Hecho» envía el paso.
- VoiceOver en Safari puede no decir «lista, 5 elementos» en listas sin viñetas. No se tocó: son unos 40 archivos y hay que oírlo antes.
- Con las flechas, elegir la segunda categoría sugerida cierra la pregunta; para la tercera hay que reabrirla.
- Al invitar, el lector lee el enlace entero, letra a letra.

## Qué no se comprobó
- Ningún lector de pantalla real (NVDA, VoiceOver, TalkBack), ni WebKit, ni un teléfono con su teclado. Lo que «se oye» es lo que Chromium expone, no una voz.
- La creación final de una venta por teclado: el negocio de prueba no tenía número de GST y la app la rechazó, con su aviso.
- Tareas recorridas de oído solo en español. Las pantallas de administración de la plataforma no se auditaron.

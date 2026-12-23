# Crítica de la interfaz y diseño nuevo, 2026-12-22

Se capturaron las 34 pantallas del negocio en español, a 390 y 1280 px, con un negocio inventado (`tests/e2e/helpers/design-seed.ts`).

## Lo que falla

1. **Lo pendiente está repartido en seis sitios.** Inicio, Bandeja, Movimientos › Por revisar, Facturas, Revisión mensual y Documentos piden cosas distintas, y a veces la misma. No hay un lugar donde terminar.
2. **22 destinos en el menú.** En el ordenador el menú se corta en «Nóminas»; en el móvil hay que saber en qué grupo vive cada página.
3. **La IA pregunta lo que ya sabe.** El registro automático de lo comprobado existe, pero viene apagado y escondido en Ajustes. En las líneas del banco la IA solo propone si el dueño escribe antes qué es y pulsa un botón, línea por línea. Lo que la IA pensó y no era seguro del todo se tira en vez de enseñarse.
4. **Cada aviso ocupa una pantalla.** Un aviso de la Bandeja son 160 px con cuatro frases fijas («Por qué lo preguntamos», «Si lo dejas»). Once avisos son 5.400 px en el móvil.
5. **Botones y textos repetidos por fila.** Movimientos: 21 movimientos, 4.600 px, con «Editar», «Eliminar» y «Manual» en todos. GST: «¿Cómo se calculó esto?» ocho veces.
6. **Formularios de uso raro siempre abiertos**: correcciones de GST, añadir movimiento, añadir cuenta, «lo que piden las hojas».
7. **Subir pregunta qué papel es**, aunque el lector lo reconoce.
8. **Detalles poco cuidados**: la barra de «Aprobar» tapa la categoría a 800 px de alto; «Propietario · Activo» sale dos veces; la cabecera ocupa 88 px; los informes escriben «2003,81 £» y el resto «£2,003.81».

## Reglas del diseño nuevo

- **La app hace, el dueño confirma.** Lo comprobado entra solo y queda dicho y con vuelta atrás. Lo dudoso llega con la respuesta puesta y se confirma con un toque, o todo a la vez. Solo se pregunta lo que la app no puede saber.
- **Un solo sitio para lo pendiente:** «Por revisar».
- **Una fila por cosa**: qué es, cuánto o cuándo, y una acción. Las explicaciones, en un desplegable o en la pantalla de destino.
- **Una acción principal por pantalla.** Lo raro, cerrado detrás de un botón o un desplegable; nada desaparece.
- **Frases cortas**: una como mucho bajo el título, y ninguna si el título basta. Sin tarjetas dentro de tarjetas.
- Se conservan: direcciones de las páginas, permisos, reglas contables, auditoría, zonas táctiles de 44 px, foco visible, textos en español e inglés.

## Mapa nuevo

| Menú | Pestañas (dirección) |
|---|---|
| Inicio | `/` |
| Por revisar (N) | Todo `/inbox` · Líneas del banco `/movements/review` · Repaso del mes `/monthly` |
| Compras | Facturas `/invoices` · Proveedores `/contacts` · Documentos `/documents` |
| Ventas | `/sales` |
| Banco | Movimientos `/movements` · Cuentas y extractos `/bank` |
| Nóminas (si hay) | `/payroll` |
| Impuestos | Fechas `/calendar` · GST `/gst` (si hay) · Declaraciones `/filings` · Cierre del año `/year-end` |
| Informes | Informes `/reports` · Para tu contable `/year` · Libros `/ledger` · Actividad `/activity` |
| Ajustes | Negocio `/profile` · Cuentas · Personas (con solicitudes) · Categorías · Lector · Avanzado |

«Subir» es un botón, no una página del menú. En el móvil: Inicio · Por revisar · Subir · Compras · Más.

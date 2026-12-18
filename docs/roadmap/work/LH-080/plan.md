# LH-080 · Plan de construcción

Diseño aprobado por Luis el 18-dic-2026: [diseno.md](diseno.md). Se construye con el lector falso y queda en local: trae migraciones, y aplicarlas en producción pide su propio «sí».

## Piezas, en orden

1. **D9 en el código** (`accounting/statement-balance-check.ts`). Hecho: cada página cuadra, las páginas se encadenan, el resumen casa, cada saldo por línea, todo al penique.
2. **El lector, en la pieza de IA de LH-081.** Hecho: `readStatement` en el falso (un extracto inventado que cuadra) y en Vertex, apagado; el PDF va una vez dentro de la petición, con respuesta de forma fija que zod vuelve a comprobar, como mucho 20 páginas.
3. **De la lectura a peniques** (`accounting/statement-reading.ts`). Los importes llegan como texto («-12.40») y se pasan con `parsePounds`; uno ilegible cuenta como problema de esa página. Devuelve el banco, la cuenta, las fechas, las páginas y el resultado de D9.
4. **Migración 0026, solo aditiva.**
   - Tabla `statement_readings`: el PDF (`document_id`), su huella, el estado (leyendo, lista, fallida, confirmada, descartada), los intentos, la lectura con sus correcciones y quién las hizo, el motivo de un fallo sin contenido del extracto.
   - En `money_accounts`: `bank_name` y `account_number_encrypted` (con `identifier-crypto`), que se muestra enmascarado.
   - Se actualizan las pruebas que fijan la lista de tablas y el orden de migraciones, el ejecutor y el cargador de PGlite.
5. **Repositorio de lecturas**, en memoria y en PostgreSQL, con las mismas pruebas en los dos.
6. **Una entrada de la importación para líneas ya leídas**: `importStatement` acepta filas (fecha, concepto, peniques) y el periodo con sus saldos, además del CSV. Todo lo demás es el camino de siempre: duplicados, años cerrados, reglas y bandeja.
7. **La lectura en segundo plano.**
   - La petición guarda el PDF y crea la lectura; la lectura corre fuera de la petición.
   - La pantalla pregunta cada pocos segundos. Si el servidor se reinició a mitad, al abrir la pantalla se vuelve a arrancar.
   - Como mucho 3 intentos por lectura y 10 lecturas por negocio y día (limitador de PostgreSQL). Un PDF con la misma huella no se vuelve a leer.
8. **Confirmar.** Elige la cuenta cuyo número descifrado coincide o crea una con el banco y el número; importa las filas con su periodo; liga el PDF al periodo (`statement_periods.document_id`); la lectura queda confirmada. Sin D9 no se puede confirmar.
9. **Corregir una línea** (fecha, concepto o importe): D9 se repite y la corrección queda anotada.
10. **Rutas y pantalla** en «Importar extracto»: la opción de PDF solo aparece si hay lector; «Leyendo el extracto…»; la propuesta con el banco, las fechas, los saldos y las líneas; dónde no cuadra; corregir, confirmar o descartar.
11. **Comprobación.** Pruebas focales primero; navegador a 390 y 1280 px con el lector falso; verificación de lote; una revisión independiente (dinero, datos de personas, migraciones). Nada del extracto va a registros ni a la auditoría: solo «extracto leído, N líneas».

## Fuera de este lote

- Publicar: las migraciones en producción, con copia y ensayo antes, cuando Luis diga «sí».
- La IA real: Google Cloud, production.env y la primera llamada, cada uno con su «sí».

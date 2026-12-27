# LH-098 · Segunda ronda: relevo

**27-12-2026: publicada (`47c86a2c`) con el sí del dueño y comprobada en producción.** Ramas temporales y copias de trabajo borradas.

## Qué queda

1. **Con otro sí del dueño:** medir el lector nuevo con los modelos reales (`cola2.sh`, 4-5 h de tarjeta gráfica, solo en su PC) e instalarlo. El instalado sigue valiendo y está en pausa: la puso él.
2. Las decisiones de abajo.

**No, hasta que diga que sí:** instalar otro lector, quitar la pausa del suyo, migraciones reales, tocar datos de producción.

## Reglas fijas

Commits como Luis Manuel, sin línea de coautoría de Claude. Repositorio público, solo datos inventados. Ni Codex ni producción para probar. No unir nunca la rama local `prueba-real`. No lanzar dos e2e a la vez en la misma copia, y `tests/e2e/reader/` siempre sola.

## Decisiones que son suyas (reunirlas en una lista corta al final)

**Con su contable**
- A. ¿Presentar el GST cierra el trimestre? · B. ¿Con qué fecha entra una factura tardía de un periodo cerrado? · C. ¿Reclamar GST de una línea del banco sin factura? · D. ¿«Cerrar el año» en Movimientos debe cerrar los libros? · E. Regla al cambiar el criterio de GST · F. Cómo anotar la venta de un activo · G. Devolución de GST a los seis meses también en los libros.
- Facturas en otra moneda sin pagar; casilla de una compra inglesa; reparto del GST en devoluciones con tarjeta.

**Suyas**
- ¿Preguntar en el alta desde qué mes se lleva el negocio y no reclamar nada anterior? (preguntada, sin respuesta)
- ¿Avisar de los posibles repetidos que ya haya, con «Es el mismo» y «Son dos»?
- ¿Puede el lector poner solo el saldo inicial al confirmar el primer extracto? ¿Ofrecerlo a cuentas que ya tienen extractos?
- ¿Destruir de verdad un papel privado subido por error? Hoy se oculta y se guarda diez años, como dicen las condiciones.
- ¿El pago exacto de una única factura cuenta como seguro aunque pase de £1.000?
- ¿Dónde va lo que un cliente paga de más? ¿Citar la cookie del idioma en el aviso de privacidad?
- GST solo en los totales: ¿repartirlo entre las líneas? ¿Subir el tope de 20 líneas?
- De la primera ronda, sin respuesta: categorías estándar con el primer papel; nóminas guardadas como «otro papel» visibles para el contable; ¿puede corregir el contable?; ¿soltar la tarjeta gráfica cuando no hay papeles?
- El préstamo: contra qué se apunta lo que ya se debía al empezar (con el contable).

## Entorno

- Órdenes de la app: `. /d/LedgerHarbour-trabajo/tmp/env-union.sh` (Node 26, carpeta temporal en `D:`); cada copia tiene su puerto en `informes/ronda-B.md`. Lector: Node 24 de `~/LedgerHarbour-Models`.
- No lanzar dos e2e a la vez en la misma copia. Con varios ayudantes, 3 procesos de prueba cada uno.
- No borrar las copias a la ligera: en Windows, borrar un `node_modules` enlazado puede llevarse lo de otra.
- No unir nunca la rama local `prueba-real` (copia `velocidad`).
- Capturas, sondas y medidas del lector están solo en el PC: `D:\LedgerHarbour-trabajo\informes\`.

# Unión de la segunda ronda (25-12-2026)

Rama `mejora-ronda-b`. Lleva las seis ramas de la ronda y lo que encontraron dos revisores que no habían escrito el código. Sin migraciones ni configuración nueva. Nada publicado.

## Cómo se unió

Orden: deshacer → compras → libros → pantallas → lector → arreglos de la revisión (nóminas, extractos, cuentas).

- **Un solo turno por negocio.** Aprobar, pagar, corregir, deshacer, anular, casar una línea, nóminas, préstamos y dinero del dueño pasan por `bank.settling`, después de los años del dinero y antes de facturas y permisos (`src/modules/shared/settling.ts`).
- **Pagada desde el banco.** Se une sola a una línea solo si esa línea nombra al proveedor o es la que ya la pagaba. Si no, pregunta.
- **Anular, soltar o corregir.** La línea vuelve entera a «Por revisar» si pagaba solo una parte o eran varias.
- **Nóminas.** `b-libros` no dejaba anular una nómina ya pagada y `b-deshacer` sí. Se quedó: se puede anular y su pago se suelta. Si estaba como «Sueldos», vuelve a «Sueldos». Solo se rechaza si el impuesto o las cotizaciones de ese mes ya están pagados y las demás nóminas no los cubren.
- **Un corte de la app al anular o deshacer** ya no deja apuntes viejos: se quitan al abrir Inicio, pasado un minuto.

## La revisión

| Informe | Encontró | Arreglado | Queda en `MEJORAS.md` |
|---|---|---|---|
| `revision-duenio.md`, un mes de cafetería | 10 | 8 | 8 (préstamo) y 10 (detalles del paquete del contable) |
| `revision-cuentas.md`, ataque a las cuentas | 18 | 15 | 14 y 17; del 11, casar una línea o cambiar un importe |
| `revision-final.md`, otra vez el mes y las pantallas nuevas | 5 | 3 | 3 y 5; del 1, la segunda vía |

El mes de la cafetería cuadra al céntimo: banco £6,523.39, caja £14.50, ventas £7,269.07 y proveedores £105.00. La única diferencia, £0.90, es el GST de una compra sin tique: decisión C.

En el 13 quedan bien las carreras del dinero del dueño y de la nómina. Si dos personas cambian a la vez el pago de la misma factura, los libros se corrigen al abrir Inicio.

## Pruebas

Sobre `8399a77c` (el código de la app es el de `bdf3f9fc`; el último commit solo cambia una prueba) [demostrado]:

| Qué | Resultado |
|---|---|
| Tipos, lint y compilación de producción | limpios |
| Unidades | 2.262 de 2.262 |
| Integración | 1.005 de 1.005, 8 omitidas |
| Seguridad | 249 de 249 |
| Aceptación | 234 de 234 |
| Rendimiento | 5 de 5, 1 omitida |
| Año al azar, en memoria | 40 semillas × 150 pasos |
| Año al azar, en PostgreSQL de pruebas | 12 semillas × 100 pasos |
| Navegador, todas las carpetas | 545 de 545 |
| Lector (`worker/`, igual que en `b-lector`) | 714 pasadas, 9 omitidas |

Las omitidas piden un PostgreSQL instalado o ImageMagick.

## Qué cambia en un negocio con datos

- **Lo que se debe a proveedores** baja: cuentan los pagos a trozos desde el banco.
- **GST recuperado** (casilla 7) puede subir. No cambia en criterio de caja. La hoja de los trimestres presentados no cambia, pero la pantalla recalcula y ahora avisa de la diferencia.
- **Cuenta del GST:** cobrado y recuperado ya no cuentan las correcciones. El total es el mismo.
- **Cierre del año:** el aviso de listas que no cuadran desaparece en quien tiene nóminas o préstamos.
- **Un pago a trozos** ya se puede dar a su factura desde «Por revisar»; antes solo se ofrecía como otra compra.
- **Pasan a esperar** en «Por revisar» los pagos de sueldos, impuesto o cotizaciones mientras haya una nómina sin pagar.
- **No se corrige solo** lo que ya se contó dos veces: compras aprobadas con GST de más, sueldos dobles, cajas editadas y facturas anuladas que siguen unidas a su línea.

## Sin comprobar

- Datos reales, extractos reales de bancos, Safari y un móvil físico.
- El lector nuevo con los modelos de verdad: 4-5 horas de tarjeta gráfica, solo en el PC del dueño.
- La redirección de idioma con el túnel real: se mira al publicar (`b-pantallas.md`).
- Dos personas a la vez se probó en PostgreSQL 17 real, desechable, antes de los tres últimos arreglos, que no tocan los turnos.

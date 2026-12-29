# Mejoras que no bloquean un cierre

Formato: `- [ID] qué mejorar · por qué · fecha`. Cuando no quede nada construible, lo que valga la pena pasa a ser una ficha y el resto se borra.

Repasada el 2026-11-20, dos veces. La primera pasó a LH-035, LH-036, LH-037 y LH-038. La segunda no dejó nada pendiente: lo que quedó sin hacer está anotado en la evidencia de LH-036 y LH-037 y en lo que falta de LH-029 y LH-033.

Repasada el 2026-11-21: la mejora de fotos pequeñas pasó a LH-040.


Repasada el 2026-11-24: la caída de payment.spec pasó a LH-041; lo demás se borró (la pantalla de error queda anotada en la evidencia de LH-039).

Repasada el 2026-11-25: Node 20 en CI pasó a LH-042, el año de 2 cifras a LH-043 y la segunda lectura de fotos grandes a LH-044. El binarizado adaptativo se borró: perdía el total de las fotos reales y su medida queda en la evidencia de LH-040.

Repasada el 2026-12-08: el contador de facturas por revisar del inicio, el nombre repetido en nóminas y los permisos amplios de home-functions.spec.ts pasaron a LH-063; el número de GST que cubre una aprobación, a LH-064; los techos de espera de las pruebas de navegador, a LH-065, que espera a LH-062. Se borraron tres. El aviso que tapa el botón recién pulsado: está donde van estos avisos en un móvil, se cierra con su botón y solo estorba con el puntero quieto encima en una ventana estrecha. El contacto creado fuera de la transacción: como mucho deja un proveedor sin facturas, que se puede fusionar. La factura que sigue como «de lectura dudosa» tras añadir el número del proveedor: solo cambia su orden en la bandeja.

Repasada el 2026-12-11: la página de presentaciones que da por hecha una declaración devuelta a «aprobada» pasó a LH-074. La tarifa de aprendiz se borró: solo cambia un aviso y pediría un campo nuevo con su migración; queda anotada en LH-066.

Repasada el 2026-12-15: no quedaba nada pendiente. Lo que salió de la caída de LH-072 pasó a fichas para el operador: la recuperación del publicador, que reutiliza el entorno que falla, a LH-076; la copia aparte de los documentos subidos, a LH-077.

Repasada el 2026-12-16: no quedaba nada pendiente. Los endurecimientos opcionales que dejó la revisión de LH-076 están anotados, con su motivo, en su evidencia.

Repasada el 2026-12-17: las tres pasaron a fichas. El margen de la prueba de invitaciones, a LH-085; renombrar sin cambiar el nombre al ordenar, a LH-084; las categorías propias que quedaron sin partida en producción, a LH-086, que espera a Luis. Se borró una de la revisión final: en un negocio en español se puede añadir una categoría propia «Ventas» junto a la estándar «Ventas», porque el nombre repetido se busca en el plan («Sales») y no en las partidas; las dos suman cada una en su cuenta y basta renombrar una.

Repasada el 2026-12-19: las dos carreras al colocar una línea (dos pestañas en «Por revisar»; un traspaso contra una asignación) pasaron a LH-088, que pide un plan y claude-fable-5-2; el cuelgue de la verificación de lote, a LH-089; los asientos de traspaso sin lados tras un fallo del manejador, a LH-090; los traspasos de días distintos, a LH-091, que espera al contable; borrar un movimiento que cubre el extracto, a LH-092; las cuatro de la lectura de extractos en PDF, a LH-093, que espera a LH-080. La de la bandeja que borraba la categoría elegida se arregló dentro de LH-080, porque confirmar un PDF recargaba la bandeja también en producción.

- [LH-098] Si solo parte de lo pagado de una factura está archivado como gasto y se marca como pagada entera, no pregunta por esa parte · haría falta un estado «pagada en parte» · 2026-12-27
- [LH-098] Si la app se corta justo al corregir una factura a otras categorías con el mismo total, el apunte viejo no se detecta al abrir Inicio · importes, día y cuenta sí se corrigen solos · 2026-12-27
- [LH-098] Una factura anulada antes del 27-12-2026 cuyo pago respondía a una línea del extracto no recupera esa línea sola · 2026-12-27
- [LH-098] Si un resumen de nóminas sustituye a la nómina del mes y se deja a alguien fuera, su sueldo sale sin avisar · 2026-12-27
- [LH-098] «Cash takings» se guarda en inglés y así sale en Actividad · 2026-12-27
- [LH-098] Factura en euros pagada cuando su mes ya está cerrado: la diferencia de cambio queda como deuda para siempre · caso 17 de `revision-cuentas.md` · 2026-12-25
- [LH-098] Impuesto o cotizaciones pagados y archivados antes de añadir la nómina no se proponen como su pago, y si la nómina se corrige a menos, lo pagado de más no avisa · 2026-12-25
- [LH-098] Un bien cuya factura se anuló con el año ya aprobado no vuelve al registro si se aprueba otra vez con fecha del año abierto · 2026-12-25
- [LH-098] «Es un préstamo» no se ofrece al clasificar la cuota, y el paquete del contable se contradice en algunos detalles · hallazgos 8 y 10 de `revision-duenio.md` · 2026-12-25
- [LH-099] Lo que pide cambios de servidor para que las pantallas nuevas digan más (enlazar categorías ya usadas, cobros en efectivo, avisos por correo y demás) · lista en `docs/roadmap/work/LH-099/SERVIDOR.md` · 2026-12-29
- [LH-099] En un caso raro, como una corrección de GST, el enlace del libro mayor lleva a una revisión de movimientos vacía · `ledger/LedgerClient.tsx` · 2026-12-29
- [LH-099] Nadie mide que el aviso quede por encima de la barra del móvil dentro de un negocio · 2026-12-29

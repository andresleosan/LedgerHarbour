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

- [LH-098] Anular una factura, o borrar un pago a mano, cuando ese pago ya respondió a una línea del extracto deja el banco sin ese dinero · la línea no vuelve a «Por revisar» (caso 14 de `revision-cuentas.md`); toca la decisión 3 de `b-deshacer.md` · 2026-12-25
- [LH-098] Factura en euros pagada cuando su mes ya está cerrado: la diferencia de cambio queda como deuda para siempre · caso 17 de `revision-cuentas.md` · 2026-12-25
- [LH-098] Un corte de la app justo al casar una línea o al cambiar un importe deja el apunte viejo; solo lo dice el cierre · lo anulado y lo deshecho ya se arregla solo al abrir Inicio, esto no: habría que comparar importes (`ledgerGaps`) · 2026-12-25
- [LH-098] Dos personas que cambian a la vez cómo se pagó la misma factura dejan los libros mal hasta que alguien abre Inicio, pasado un minuto · leer y anotar dentro del turno del negocio lo evitaría (`ledger-posting.ts`) · 2026-12-25
- [LH-098] Importar un resumen de nóminas cuando ya hay una nómina calculada de ese mes no pregunta si es la misma · puede contar los sueldos dos veces · 2026-12-25
- [LH-098] Impuesto o cotizaciones pagados y archivados antes de añadir la nómina no se proponen como su pago, y si la nómina se corrige a menos, lo pagado de más no avisa · 2026-12-25
- [LH-098] Un bien cuya factura se anuló con el año ya aprobado no vuelve al registro si se aprueba otra vez con fecha del año abierto · 2026-12-25
- [LH-098] «Es un préstamo» no se ofrece al clasificar la cuota, y el paquete del contable se contradice en algunos detalles · hallazgos 8 y 10 de `revision-duenio.md` · 2026-12-25
- [LH-098] El aviso de una factura de venta cobrada manda a «la página del banco», donde ese cobro no se puede deshacer · `INVOICE_HAS_RECEIPTS` · 2026-12-25
- [LH-098] En las pruebas de aceptación, si coinciden varios `import()`, `vi.mock` da a algunos una base vacía · las de «dos personas a la vez» pueden engañar; el remedio (cambiar el módulo de verdad en la configuración de vitest) está descrito en `revision-cuentas.md` · 2026-12-25
- [LH-098] Borrar en Movimientos el efectivo de una caja y no anular después sus cobros deja la venta sin su dinero, y nadie lo dice · el aviso debería enlazar con los cobros (`MovementsClient.tsx`) · 2026-12-25
- [LH-098] Si el dueño rechaza la propuesta y archiva el impuesto de la nómina como «Sueldos», cuenta dos veces sin aviso · 2026-12-25
- [LH-098] Detalles de pantalla: dos botones verdes en la nómina repetida, título «Pago» vacío en una factura anulada, «1 con problemas» al subir un CSV, y una factura pagada en dos veces dice un solo pago · `revision-final.md` · 2026-12-25
- [LH-098] Un pago a trozos ya archivado como compra, y después «Marcar como pagada» en su factura, apunta el total otra vez sin preguntar · desde «Por revisar» ya se puede elegir la factura; esta otra vía pide un estado «pagada en parte» · 2026-12-25

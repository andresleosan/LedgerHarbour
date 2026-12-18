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
- [LH-081] Aplicar una elección desde «Por revisar» comprueba que la línea espera y después escribe por los caminos de siempre, cada uno en su propia transacción · dos pestañas o dos personas que colocan la misma línea a la vez (categoría y factura) podrían dejarla con las dos cosas; el tray y las sugerencias de hoy tienen la misma forma · 2026-12-18
- [LH-081] Con la VPS cargada, una ejecución de la prueba de compras (PGlite) no terminó: siguió 11 horas al 92 % de CPU hasta que la paré; sola y sin carga pasa en 35 s. La causa probable, sin comprobar, es una consulta de PGlite que sigue tras agotar sus 5 s y bloquea el cierre · la verificación de lote podría colgarse en vez de fallar; un tope de tiempo al cerrar la base de prueba, o correr la verificación con `timeout`, lo evitaría · 2026-12-18
- [LH-081] Traspaso sobre una línea importada: si alguien asigna una factura a la línea justo mientras otra pestaña la marca como traspaso, el enlace no vuelve a mirar las asignaciones dentro de su transacción y la línea quedaría como traspaso con la factura pagada fuera del libro mayor · hace falta que la comprobación de asignaciones viaje dentro del enlace (hoy está en el módulo del banco y el enlace en el de dinero) · 2026-12-18
- [LH-081] Si el manejador del libro mayor falla al deshacer un traspaso de dos líneas del extracto (evento `transfer_unlinked`), ningún movimiento conserva el grupo y ni `backfillLedger` ni `reconcileAccount` anulan ese asiento; tras enlazar, `reconcileAccount` tampoco limpia un asiento propio que haya quedado en una línea cuyo traspaso ya está asentado. Solo pasa si falla un manejador (queda `domain_event_failed` en la auditoría) · el repaso completo debería anular los asientos de traspaso sin lados vivos y los asientos propios de cualquier lado de traspaso · 2026-12-18
- [LH-081] Un traspaso entre dos líneas del extracto solo se empareja si son del mismo día, porque el libro mayor lo asienta en una sola fecha; una transferencia que llega al día siguiente se ordena a mano · emparejar fechas distintas pide asentar cada lado en su fecha con una cuenta de traspasos en curso · 2026-12-18
- [LH-081] Antes de este cambio ya pasaba con cualquier movimiento manual: si la importación de un extracto lo toma por la línea del banco («ya anotado») y después el dueño lo borra, esa línea del banco no queda en ninguna parte hasta que se reimporta el extracto. Para los traspasos con un lado del extracto se bloquea el deshacer; los demás movimientos manuales siguen igual · avisar o bloquear al borrar un movimiento que cubre el extracto de su cuenta · 2026-12-18

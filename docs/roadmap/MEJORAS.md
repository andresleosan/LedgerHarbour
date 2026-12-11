# Mejoras que no bloquean un cierre

Formato: `- [ID] qué mejorar · por qué · fecha`. Cuando no quede nada construible, lo que valga la pena pasa a ser una ficha y el resto se borra.

Repasada el 2026-11-20, dos veces. La primera pasó a LH-035, LH-036, LH-037 y LH-038. La segunda no dejó nada pendiente: lo que quedó sin hacer está anotado en la evidencia de LH-036 y LH-037 y en lo que falta de LH-029 y LH-033.

Repasada el 2026-11-21: la mejora de fotos pequeñas pasó a LH-040.


Repasada el 2026-11-24: la caída de payment.spec pasó a LH-041; lo demás se borró (la pantalla de error queda anotada en la evidencia de LH-039).

Repasada el 2026-11-25: Node 20 en CI pasó a LH-042, el año de 2 cifras a LH-043 y la segunda lectura de fotos grandes a LH-044. El binarizado adaptativo se borró: perdía el total de las fotos reales y su medida queda en la evidencia de LH-040.

Repasada el 2026-12-08: el contador de facturas por revisar del inicio, el nombre repetido en nóminas y los permisos amplios de home-functions.spec.ts pasaron a LH-063; el número de GST que cubre una aprobación, a LH-064; los techos de espera de las pruebas de navegador, a LH-065, que espera a LH-062. Se borraron tres. El aviso que tapa el botón recién pulsado: está donde van estos avisos en un móvil, se cierra con su botón y solo estorba con el puntero quieto encima en una ventana estrecha. El contacto creado fuera de la transacción: como mucho deja un proveedor sin facturas, que se puede fusionar. La factura que sigue como «de lectura dudosa» tras añadir el número del proveedor: solo cambia su orden en la bandeja.

- [LH-066] La tarifa de aprendiz del primer año (10,50 £ para quien empieza un programa aprobado desde el 1-sep-2025, página oficial del salario mínimo) no está en el registro: la nómina de un aprendiz así avisa «por debajo del salario mínimo» sin serlo · solo es un aviso, pero confunde · 2026-12-11
- [LH-067] La página de presentaciones da por hecha una obligación que un aprobador devolvió a «aprobada», porque al retroceder no se borra filedOn (rows.ts mira la fecha antes que el estado) · el cierre del año y la bandeja ya miran el estado · 2026-12-11

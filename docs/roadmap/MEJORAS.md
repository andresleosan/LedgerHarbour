# Mejoras que no bloquean un cierre

Formato: `- [ID] qué mejorar · por qué · fecha`. Cuando no quede nada construible, lo que valga la pena pasa a ser una ficha y el resto se borra.

- [LH-079] Dar más margen a «lets the owner invite an accountant…» (tests/integration/experience/invitations.test.ts, modo postgres) o aligerarla · en la CI de 159df20 tardó 5,2 s con el límite de 5 s y paró la publicación de un commit solo de documentos hasta repetirla · 2026-12-17
- [LH-083] Saber si en producción algún negocio con categorías estándar añadió una categoría propia entre d2667c4 y la publicación de LH-083 · quedó sin partida: no sale al ordenar y su nombre ya está ocupado; contarlas pide leer la base real (permiso de Luis) y, si hay alguna, basta crearle su partida estándar ligada a su cuenta · 2026-12-17
- [LH-083] Renombrar una categoría estándar o propia en «Categorías de los libros» cambia el nombre del plan pero no el que sale al ordenar, que es el de su partida y se cambia en la página del libro · con las propias pasa en la misma página donde se crean; renameAccount podría renombrar también la partida estándar ligada · 2026-12-17

Repasada el 2026-11-20, dos veces. La primera pasó a LH-035, LH-036, LH-037 y LH-038. La segunda no dejó nada pendiente: lo que quedó sin hacer está anotado en la evidencia de LH-036 y LH-037 y en lo que falta de LH-029 y LH-033.

Repasada el 2026-11-21: la mejora de fotos pequeñas pasó a LH-040.


Repasada el 2026-11-24: la caída de payment.spec pasó a LH-041; lo demás se borró (la pantalla de error queda anotada en la evidencia de LH-039).

Repasada el 2026-11-25: Node 20 en CI pasó a LH-042, el año de 2 cifras a LH-043 y la segunda lectura de fotos grandes a LH-044. El binarizado adaptativo se borró: perdía el total de las fotos reales y su medida queda en la evidencia de LH-040.

Repasada el 2026-12-08: el contador de facturas por revisar del inicio, el nombre repetido en nóminas y los permisos amplios de home-functions.spec.ts pasaron a LH-063; el número de GST que cubre una aprobación, a LH-064; los techos de espera de las pruebas de navegador, a LH-065, que espera a LH-062. Se borraron tres. El aviso que tapa el botón recién pulsado: está donde van estos avisos en un móvil, se cierra con su botón y solo estorba con el puntero quieto encima en una ventana estrecha. El contacto creado fuera de la transacción: como mucho deja un proveedor sin facturas, que se puede fusionar. La factura que sigue como «de lectura dudosa» tras añadir el número del proveedor: solo cambia su orden en la bandeja.

Repasada el 2026-12-11: la página de presentaciones que da por hecha una declaración devuelta a «aprobada» pasó a LH-074. La tarifa de aprendiz se borró: solo cambia un aviso y pediría un campo nuevo con su migración; queda anotada en LH-066.

Repasada el 2026-12-15: no quedaba nada pendiente. Lo que salió de la caída de LH-072 pasó a fichas para el operador: la recuperación del publicador, que reutiliza el entorno que falla, a LH-076; la copia aparte de los documentos subidos, a LH-077.

Repasada el 2026-12-16: no quedaba nada pendiente. Los endurecimientos opcionales que dejó la revisión de LH-076 están anotados, con su motivo, en su evidencia.

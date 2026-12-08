# Mejoras que no bloquean un cierre

Formato: `- [ID] qué mejorar · por qué · fecha`. Cuando no quede nada construible, lo que valga la pena pasa a ser una ficha y el resto se borra.

Repasada el 2026-11-20, dos veces. La primera pasó a LH-035, LH-036, LH-037 y LH-038. La segunda no dejó nada pendiente: lo que quedó sin hacer está anotado en la evidencia de LH-036 y LH-037 y en lo que falta de LH-029 y LH-033.

Repasada el 2026-11-21: la mejora de fotos pequeñas pasó a LH-040.


Repasada el 2026-11-24: la caída de payment.spec pasó a LH-041; lo demás se borró (la pantalla de error queda anotada en la evidencia de LH-039).

Repasada el 2026-11-25: Node 20 en CI pasó a LH-042, el año de 2 cifras a LH-043 y la segunda lectura de fotos grandes a LH-044. El binarizado adaptativo se borró: perdía el total de las fotos reales y su medida queda en la evidencia de LH-040.

- [LH-060] El aviso de «guardado» puede tapar en una pantalla estrecha el botón recién pulsado y no se retira mientras el puntero sigue encima · con ratón bloquea el segundo clic hasta mover el puntero o cerrarlo · 2026-12-08
- [LH-060] La cartera cuenta como «por revisar» solo las facturas de lectura dudosa, no las ya leídas que esperan aprobación · la lista de facturas ya cuenta las dos; el número de la cartera se queda corto · 2026-12-08
- [LH-060] Las pruebas de navegador conservan techos de espera de hasta 30 minutos pensados para la máquina saturada · cada fallo tarda minutos en verse; con un servidor por carpeta ya no hacen falta · 2026-12-08
- [LH-060] El formulario del parte mensual de nóminas y la sección que lo contiene llevan el mismo nombre accesible · un lector de pantalla lo anuncia dos veces · 2026-12-08
- [LH-060] home-functions.spec.ts permite cualquier error 40x o 50x de consola hasta 20, 5 y 6 veces en tres pruebas que provocan fallos · estrechar cada permiso al estado que provoca su prueba · 2026-12-08
- [LH-061] La aprobación no deja escrito en la factura qué número de GST del proveedor la cubría cuando el documento no traía ninguno · si el dueño cambia luego el número del proveedor, los libros ya no muestran en cuál se apoyó la deducción · 2026-12-08
- [LH-061] El contacto del proveedor corregido se crea fuera de la transacción que guarda la factura · si el guardado choca con otra edición queda un contacto sin facturas · 2026-12-08
- [LH-061] Una factura que esperaba por falta del número de GST sigue marcada como «de lectura dudosa» después de añadir el número en Proveedores · solo afecta al orden de urgencia de la bandeja; la aprobación ya la deja pasar · 2026-12-08

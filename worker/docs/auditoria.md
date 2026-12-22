# Historial de auditoría

El lector (`run`) anota qué hace con cada documento, para poder demostrarlo años después sin guardar otra copia de los datos personales. Es una prueba técnica. No es asesoramiento legal ni un registro completo de actividades de tratamiento (GDPR o ley de protección de datos de Jersey): faltan, por ejemplo, las finalidades, las bases legales y los plazos, que se documentan aparte.

## Qué se anota

- **Cada trabajo** (factura o recibo, extracto, propuesta de categoría): fecha, identificador, intento, modo (`local` o `hybrid`), código opaco del negocio, huella SHA-256, tamaño y formato del documento.
- **Cada paso**: qué modelo o servicio lo hizo, si fue en este PC o fuera, cuánto tardó y si terminó bien. También qué tipos de dato se taparon y cuántos (2 nombres, 1 cuenta), qué campos se compararon y cuáles quedaron para una persona.
- **Cada paquete que salió**: cuándo, hacia dónde (OpenAI o la carpeta de intercambio), con qué aprobación, su identificador y su huella. Se anota también lo que apruebas desde otra ventana: en menos de un minuto si el lector está en marcha, o al arrancarlo.
- **Cada arranque y parada**: modo, aprobación, quién contesta fuera, modelos configurados y qué cambió desde el arranque anterior. Así se ve en qué fechas estuvo encendido el modo híbrido.
- **En todas las anotaciones**: nombre del lector (`workerId`, que identifica el PC), versión, commit, huella del programa y versión del contrato. Las horas son UTC.

## Qué no se anota

Ni nombres, ni importes, ni fechas del documento, ni su texto, ni el nombre del archivo, ni las respuestas de los modelos. Los campos solo admiten códigos, números, huellas y nombres de una lista cerrada; lo que no encaja se deja fuera y se cuenta.

Tampoco se anotan las lecturas hechas sin la app (`read` y el menú de `Lector.cmd`) ni lo que hizo el lector antes de existir este historial. Los paquetes que salieron antes aparecen en la comprobación como «anterior al historial».

## Dónde está

En `dataDir\auditoria\` (con el instalador, `%LOCALAPPDATA%\LedgerHarbour\datos\auditoria\`): un archivo por año, `auditoria-2026.jsonl`, y `ultimo.json`, que recuerda cuál fue la última anotación. No abras esos archivos para editarlos: cualquier cambio se nota.

El **texto limpio exacto** que salió no está ahí, sino en el registro de salida (`stateDir\registro-salida.jsonl`, orden `egress-log`). Ese archivo sí tiene contenido: comercios, conceptos, precios y fechas, con los datos privados tapados. Las huellas unen los dos.

## Ver, comprobar y exportar

En la página local, sección **Auditoría**: lista, detalle, estado del historial y descarga en CSV entre dos fechas. O con órdenes:

```powershell
node dist/lh-reader.mjs audit <config.json> --desde 2026-12-01 --hasta 2026-12-31
node dist/lh-reader.mjs audit <config.json> --csv auditoria-2026.csv --json auditoria-2026.json
node dist/lh-reader.mjs audit-check <config.json>
```

`audit-check` revisa que ninguna anotación esté cambiada, quitada o movida, y que el historial y el registro de salida coincidan. Dice «Completo, sin cambios» o qué falla, y termina con código 1 si hay daños. Una línea cortada por un apagón se señala, pero no cuenta como daño. Las exportaciones nunca sobrescriben otro archivo.

Si no se puede escribir (disco lleno, por ejemplo), el lector sigue trabajando, guarda las anotaciones en memoria, lo dice en `status` y en la página, y lo reintenta. Si se cierra antes de poder escribirlas, se pierden.

## Cuánto se guarda

No se borra solo: ni a los 90 días, como el historial de lecturas, ni al vaciar este. El plazo lo decide el dueño. `desinstalar.ps1 -BorrarTodo` borra la carpeta de datos, con este historial dentro: haz antes una copia. Si borras años antiguos, `audit-check` dirá que faltan anotaciones; conserva la copia y anota por qué se borraron.

## Límites

- **La cadena de huellas descubre cambios, pero no los impide.** Quien controle del todo el PC podría rehacerla entera, o borrar la carpeta y empezar otra. Guarda copias con fecha en otro sitio (la carpeta `auditoria\` y el registro de salida), por ejemplo cada mes. Una copia antigua que coincide con el principio del historial actual es la mejor prueba.
- **La huella de un documento permite reconocerlo** a quien ya tenga ese mismo archivo. No permite reconstruirlo.
- **«Tapado» es lo que el lector encontró.** El historial no demuestra que no quedara ningún dato personal en el texto que salió. Para eso está el texto exacto en el registro de salida.
- **«Salió» quiere decir que se entregó para enviarlo**, contestara el servicio o no.
- **Si el PC se apaga a mitad de un trabajo**, de ese intento quedan solo los paquetes que salieron.

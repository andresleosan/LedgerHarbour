# Documentos en un proceso aparte

Un PDF o una foto son bytes que vienen de fuera. El lector no los abre: los abre, lee su texto y los dibuja **otro proceso**, uno por trabajo, que nace al tomar el trabajo y muere al terminarlo. Código: `src/documents/` (`sandbox.ts` es el lado del lector; `child.ts`, `draw-pdf.ts` y `draw-image.ts` corren en el proceso aparte).

## Qué puede hacer ese proceso

- **Archivos**: leer solo su propio programa y `node_modules` (permisos de Node, `--permission`). No escribe, no lista otras carpetas, no arranca programas.
- **Entorno**: vacío salvo `SystemRoot` en Windows (`LANG` en Linux). Ni token, ni carpeta de usuario, ni `PATH`, ni `NODE_OPTIONS`.
- **Red**: Node 24 no la puede prohibir con permisos (Node 25 sí). Se quitan las funciones que abren conexiones antes de recibir el documento. La librería de dibujo es código nativo: si alguien la rompiera, esa barrera y la de archivos no bastarían; las de tiempo, memoria y entorno siguen.
- **Comunicación**: solo sus tuberías, con mensajes de 32 MB como mucho. Lo que responde se comprueba como cualquier dato de fuera, y al motor solo le llega una imagen dibujada por el lector, nunca el archivo original.

## Límites (`src/documents/limits.ts`)

| Límite | Valor | Por qué |
| --- | --- | --- |
| Archivo | 10 MB, 20 páginas | Los de la app |
| Un paso (abrir, dibujar una página, una foto) | 20 s | Lo más lento legítimo medido: 2,7 s (un A3 a 600 ppp) |
| Documento entero | 25 s + 5 s por página | 20 páginas escaneadas a 300 ppp (10 MB): 8,7 s |
| Memoria del proceso | 1,5 GB | A4 a 600 ppp en color: 0,69 GB; A3 a 600 ppp: 1,2 GB; con 1 GB este último no se leía |
| Píxeles declarados de una imagen | 100 millones | Una foto de móvil de 48 MP: 0,34 GB |
| Contenido descomprimido que no es imagen | 24 MB por bloque, 96 MB en total | Evita esperar 20 s a lo evidente |
| Texto de una página | 20 000 trozos, 200 000 letras | Una página de extracto llena tiene unos 600 |

Al pasarse, el documento es `unreadable`: final, sin reintentos, con `document_stopped` en el registro (`time`, o `ended` si se quedó sin memoria o se cayó). Un proceso que se cierra a medias puede no ser culpa del documento, así que se repite una vez en otro nuevo antes de darlo por ilegible. El tiempo se cuenta en pasos cortos, así que las horas de suspensión del PC no cuentan. Muere también si se pierde la reserva, al detener el lector y si el lector muere de golpe: un segundo hilo mira cada segundo si el lector sigue vivo.

## Si el proceso no puede arrancar

Un antivirus, una norma de Windows o un archivo que falta pueden impedirlo. El lector no abre el documento de otra forma: abre y dibuja una página suya (`src/documents/check.ts`) al arrancar y tras cada fallo de este tipo. Mientras falle, no toma trabajos y repite la prueba cada 2 minutos. El trabajo que lo descubrió vuelve a la cola (`internal`). En el registro sale `documents_blocked` con el código; en `status`, la página local y el icono, el motivo:

| Motivo | Código | Qué hacer |
| --- | --- | --- |
| `documents_denied` | `EPERM`, `EACCES` | Permitir el programa del lector en el antivirus |
| `documents_missing` | `ENOENT`, `MODULE_NOT_FOUND` | Volver a instalar el lector |
| `documents_ended` | `ended`, `time`, `timeout` | Mirar el antivirus o volver a instalar el lector |

## Medidas (24-12-2026, este PC, archivos inventados)

«Hilo parado» es cuánto estuvo el lector sin poder atender latidos ni pausas.

| Archivo | Antes: tiempo · hilo parado | Ahora: tiempo · hilo parado |
| --- | --- | --- |
| 2 millones de trazos, 86 KB | 176 s · 175 s (4,3 GB) | 0,3 s · 0,04 s, ilegible |
| 1 millón de textos, 259 KB | 178 s · 168 s | 0,6 s · 0,04 s, ilegible |
| 1,3 millones de trazos, 56 KB (pasa los topes previos) | sin medir | 22 s · 0,04 s, ilegible |
| Formularios dentro de formularios, 2 KB | sin medir (no terminaría) | 21 s · 0,05 s, ilegible |
| Imagen de 20 000 × 20 000, 380 KB | 35 s · 33 s | 0,3 s · 0,03 s, ilegible |
| Foto que declara 65 500 × 65 500, 1 KB | sin medir | 0,4 s · 0,05 s, ilegible |
| PDF normal de 1 página (abrir y dibujar) | 0,24–0,29 s | 0,54–0,60 s |
| 20 páginas escaneadas, 10 MB | 7,9–9,4 s · todo | 8,7 s · 0,05 s |

El coste es arrancar el proceso, unos 0,3–0,5 s por documento. En un trabajo real empieza al tomarlo, a la vez que la descarga.

De los 54 documentos inventados del banco, 51 dan exactamente el mismo texto y las mismas imágenes que antes. Los otros 3 son fotos pequeñas (menos de 1400 px): antes iban al motor tal como llegaban, ahora se dibujan de nuevo, ya giradas según su etiqueta EXIF.

Los archivos hostiles están en `test/sandbox.test.ts` y `test/package.test.ts` (este último con el paquete único `lh-reader.mjs`).

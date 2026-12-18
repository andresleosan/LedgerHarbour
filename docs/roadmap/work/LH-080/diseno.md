# LH-080 · Diseño corto: subir el extracto en PDF

Estado: propuesta para que Luis la apruebe (18-dic-2026). Todavía no hay nada construido.

Fuentes:
- El pedido de Luis y el boceto del 17-dic.
- El spec del 6-dic: EVI-2, EVI-3, AUT-7, D8 y D9.
- La fila 10 de [data-location.md](../self-service/data-location.md).

«Por revisar» (LH-081) tiene su propio diseño en [../LH-081/diseno.md](../LH-081/diseno.md). Los ejemplos son inventados.

## Lo que ve el dueño

1. **Elige el PDF.** En «Importar extracto» elige un PDF de hasta 10 MB y 20 páginas.
2. **La app lo lee.** Guarda el archivo y empieza a leerlo. La pantalla dice «Leyendo el extracto…». Si la cierra, la lectura sigue en el servidor.
3. **Si cuadra, ve una propuesta.** Por ejemplo:
   - Banco Ejemplo, cuenta acabada en 821. Si ya tiene una cuenta con ese número, se elige sola; si no, se ofrece crearla con esos datos.
   - Del 1 al 30 de noviembre, con 1.250,00 £ al empezar y 980,40 £ al terminar.
   - Sus 37 movimientos.
4. **Confirma.** Entonces el extracto sigue el camino de siempre: vista previa, duplicados y solapes, años cerrados, reglas y bandeja. No entra nada hasta que confirma.
5. **Si no cuadra, no se puede confirmar, y la app dice dónde.** Por ejemplo: «Página 3: al pie pone 1.104,20 £ y las líneas dan 1.091,80 £; faltan 12,40 £».
   - Puede corregir la línea mal leída (fecha, concepto o importe) y la comprobación se repite. Cada corrección queda anotada.
   - También puede descartar la lectura y subir el CSV.

## Cómo funciona

- **Un lector que se cambia por configuración** (`STATEMENT_READER`). Sigue el mismo patrón que el lector de facturas (`OCR_PROVIDER`). Opciones:
  - `fake`: para las pruebas.
  - `vertex`: la IA autorizada en D8.
  - `local`: más adelante, con LH-082.
  - Sin lector configurado, la opción de PDF no aparece.
- **La IA solo copia lo que está impreso, página a página:**
  - el banco y el número de la cuenta;
  - las fechas;
  - en cada página, el saldo con el que empieza, el saldo con el que termina y sus líneas (fecha, concepto, importe y el saldo de la línea, si el extracto lo trae).

  Los importes llegan como texto. La app los pasa a peniques; la IA no suma nada.
- **El código comprueba D9, no la IA.** Las cuentas se hacen al penique:
  - En cada página, el saldo inicial más sus líneas da el saldo final.
  - El final de cada página es el inicial de la siguiente.
  - El primer y el último saldo casan con los del extracto.
  - Si el extracto trae saldo por línea, se comprueba también línea a línea.

  Un extracto sin saldos por página no puede pasar la comprobación: la app lo dice y ofrece el CSV.
- **La lectura va en segundo plano.** Es un trabajo más del sistema que ya lee facturas. A diferencia de las facturas, no se espera dentro de la petición, porque una lectura puede pasar del minuto y la conexión a través de Cloudflare corta las peticiones largas. Mientras tanto, la pantalla pregunta cada pocos segundos. Si el servidor se reinicia a mitad, la lectura se reintenta hasta 3 veces, como con las facturas.
- **Lo que se guarda:**
  - La propuesta, en una tabla nueva, hasta que el dueño la confirma o la descarta.
  - El PDF, como documento de tipo extracto ligado al periodo del extracto. Ese enlace ya existe en la base (`statement_periods.document_id`).
- **Los datos del banco en la cuenta** necesitan una migración aditiva con dos datos:
  - El nombre del banco.
  - El número de cuenta o el IBAN, cifrado como los identificadores fiscales (`identifier-crypto`) y mostrado enmascarado («*****821»).

  Para reconocer la cuenta, la app descifra en el código las pocas cuentas del negocio y compara, porque un dato cifrado no se puede buscar directamente en la base.
- **La IA (D8)** es Claude Opus 5.5 en Vertex AI, en el punto `eu`:
  - El PDF entero va una sola vez dentro de la petición, sin subirlo aparte, junto con instrucciones fijas.
  - La respuesta tiene forma fija (salida estructurada) y la app la vuelve a validar.
  - El esfuerzo se fija a mano y se ajusta probando con extractos inventados.
  - No se usan la caché de prompts ni los lotes, porque guardan datos. El registro de peticiones de Google queda apagado, como viene por defecto.
- **Si la IA se niega o su respuesta llega cortada, no entra nada.** El extracto queda como «No se pudo leer» y se ofrece el CSV. No hay un modelo de reserva, porque D8 nombra solo Opus 5.5. La guía de Claude pondría uno por defecto; si lo quieres, sería otro «sí».
- **El gasto tiene límites:**
  - 20 páginas por extracto.
  - Un PDF igual a uno ya subido se reconoce por su huella antes de llamar a la IA, y no se vuelve a leer.
  - Como mucho 10 lecturas por negocio y día.

  Con los precios vistos el 17-dic, un extracto de 5 páginas cuesta unos 0,11–0,28 USD.
- **Qué sale de la VPS:** el PDF entero, y solo hacia el punto UE de Vertex. No va a los registros ni a la auditoría, que solo anotan «extracto leído, 37 líneas».

## Fuera de este diseño

- Conectar directamente con el banco: no existe en Jersey (D9).
- Fotos de extractos.
- Modelos locales (LH-082).
- Un PDF con varias cuentas se rechaza con un aviso.

## Decisiones, con la opción por defecto

1. **Límites:** 20 páginas por extracto y 10 lecturas por negocio y día.
2. **Datos del banco:** el nombre y el número o IBAN, cifrado y enmascarado.
3. **Si la IA se niega:** no hay modelo de reserva; el extracto queda para hacerlo a mano o subir el CSV.
4. **Extracto que no cuadra:** el dueño corrige la línea en la propuesta y la comprobación se repite. La opción más simple sería solo descartar y subir el CSV.
5. **Sin lector configurado:** la opción de PDF no aparece.

## Lo que pedirá otro «sí» más adelante

- **Preparar Google Cloud** con los pasos del 17-dic. Solo hace falta para encender el lector real: todo se construye y se prueba antes con el lector falso.
- **Aplicar las migraciones nuevas en la base de producción**, con copia y ensayo antes, como se hizo con 0025.
- **Añadir el lector y sus credenciales a production.env**, pasando antes la comprobación de configuración de producción.
- **La primera llamada real a Vertex**, con un extracto inventado.

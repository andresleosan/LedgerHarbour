# LH-081 · Diseño corto: «Por revisar»

Estado: aprobado por Luis el 18-dic-2026 junto con el de [LH-080](../LH-080/diseno.md), con las decisiones por defecto. Se construye con la IA falsa.

Si Luis dice «sí», se construye y se prueba con la IA falsa. En producción la IA sigue apagada hasta que él encienda la real con su propio «sí».

Fuentes:
- El pedido de Luis del 17-dic («Propone y confirmo») y el boceto de ese día.
- El spec del 6-dic: AUT-3, AUT-4, AUT-6 y D8.
- Como referencia de pantalla, QuickBooks y YNAB: una pestaña con la propuesta en cada línea.

Los ejemplos son inventados.

## Lo que ve el dueño

1. **Una pestaña nueva.** En Movimientos, la pestaña «Por revisar (12)» reúne las líneas de extracto que ninguna regla colocó.
2. **Cada línea** muestra:
   - la fecha, el concepto y el importe;
   - las respuestas de un toque que la app ya da hoy: hasta 4, entre categorías y facturas pendientes;
   - un campo «¿Qué es?».
3. **El dueño escribe con sus palabras qué es.** Por ejemplo, en la línea «TPV 4471 GASOLINERA NORTE −62,30» escribe «gasoil de la furgoneta».
4. **La IA propone el tipo y el destino, con una frase.** Por ejemplo: «Gasto · Vehículo: combustible. Es gasoil para un vehículo del negocio».
   - Con un toque en «Confirmar», la línea queda colocada.
   - También puede elegir otra cosa.
5. **Al confirmar una categoría, la app guarda la regla y lo dice.** Por ejemplo: «Las próximas que contengan "GASOLINERA NORTE" irán a Vehículo: combustible».
   - El texto de la regla se puede cambiar, o se puede quitar la regla.
   - Las líneas iguales que se importen después se colocan solas, con la marca «por regla» y un botón «Deshacer».

## Cómo funciona

- **La IA elige de una lista cerrada:**
  - una categoría, solo entre las activas del negocio y por su identificador;
  - el pago de una factura pendiente, solo entre las que la app ya sugiere para esa línea;
  - un traspaso a otra cuenta propia;
  - dinero del dueño, que entra o que sale;
  - la devolución de uno de los préstamos dados de alta.

  El servidor vuelve a comprobar la elección y la aplica siempre después del toque:
  - La categoría, el pago de una factura, el dinero del dueño (`setMovementKind`) y la devolución de un préstamo (`recordLoanRepayment`) ya se aplican hoy a una línea importada.
  - El traspaso hoy solo se crea como dos movimientos nuevos (`createTransfer`). Aplicarlo a una línea ya importada no es una pieza pequeña (corregido al construir, ver [plan.md](plan.md)) y queda fuera de este lote.
- **El texto de la regla lo propone la IA a partir del concepto.** El servidor comprueba dos cosas, para que algo como «TPV» no coloque líneas que no tienen nada que ver:
  - que el texto aparece tal cual en el concepto de esa línea;
  - que tiene al menos 5 letras o números.
- **Las reglas solo recuerdan categorías,** como hoy. Una regla (`coding_rules`) dice «la descripción contiene…, dinero que entra o que sale → esta categoría». Los traspasos, el dinero del dueño, los préstamos y las facturas se proponen cada vez y no se aprenden, porque dependen del importe y de la otra parte.
- **«Deshacer»:**
  - En una línea colocada por una regla, devuelve esa línea a «Por revisar». Cada movimiento ya guarda qué regla lo colocó (`coded_by_rule_id`), así que no hace falta cambiar la base.
  - Apagar una regla, en Banco › Reglas como hoy, hace que deje de aplicarse y lista lo que colocó, pero no lo cambia.
- **Sin IA, la pestaña funciona igual.** Si la IA está apagada o no responde, el dueño usa las respuestas de un toque o elige a mano, y la regla se aprende igual. La IA solo propone.
- **La IA es la misma pieza que en LH-080:**
  - Se cambia igual: `fake` en las pruebas, Vertex en la UE y, más adelante, un modelo local.
  - Usa la misma configuración y las mismas reglas: sin caché ni lotes, y con una respuesta de forma fija que la app valida.
- **Qué sale de la VPS:**
  - De esa línea, solo la fecha, el concepto y el importe.
  - La frase del dueño.
  - Los nombres de sus categorías y, si hacen falta, los de sus cuentas y préstamos.

  No sale nada más del extracto ni de otras líneas. Tampoco va nada a los registros ni a la auditoría, que solo anotan «propuesta aceptada» o «propuesta cambiada».
- **El gasto:** una llamada corta por pregunta. Es una estimación, sin medir todavía: unos 2–3 céntimos de dólar cada una. El límite es de 200 preguntas a la IA por negocio y día, así que en el peor caso son unos 4–6 USD al día por negocio.

## Decisiones, con la opción por defecto

1. **Las reglas solo recuerdan categorías.** El resto de tipos se confirma cada vez.
2. **La regla se guarda sola al confirmar,** como pide la ficha, y se puede cambiar o quitar en el momento.
3. **«Deshacer» funciona línea a línea.** Apagar una regla no deshace lo que ya colocó, igual que hoy.
4. **Límite:** 200 preguntas a la IA por negocio y día. En el peor caso, unos 4–6 USD al día por negocio (estimado).
5. **Préstamos:** la IA solo propone devoluciones de préstamos ya dados de alta. Un préstamo nuevo que entra se da de alta a mano en Préstamos, y la IA lo dice.

## Lo que pedirá otro «sí» más adelante

Lo mismo que en LH-080 para encender la IA real: preparar Google Cloud, cambiar production.env y hacer la primera llamada real.

Esta parte no necesita migración, así que puede publicarse sin esperar a LH-080. Con la IA apagada ya sirve: quedan las respuestas de un toque, la elección a mano y las reglas.

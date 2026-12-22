# LH-094 · «Configura tu negocio»: una pregunta por pantalla y las fechas que te tocan

Estado: aprobado por el operador el 22-dic-2026, con su regla para los formularios (abajo). Es la fase 1 de tres.

## Para qué

Hoy el alta pide solo el nombre y nadie pregunta qué tipo de negocio es. Sin respuestas, la app supone un sole trader sin GST: una compañía limitada ve la Class 2 y la declaración personal, que no son suyas, y no ve la confirmación anual, la aprobación de cuentas ni la declaración de la compañía. El Perfil sí lo pregunta, pero es una página con más de 30 datos a la que nada lleva.

Meta: que cualquier dueño, desde el móvil y sin saber contabilidad, diga qué es su negocio en unos dos minutos y salga con sus fechas y lo que necesita para cada una.

## Regla de formularios (operador, 22-dic-2026)

- Varios pasos: un paso por pantalla, dos como máximo si son muy pequeños.
- Pocos datos y espacio de sobra: todo en una pantalla, con scroll.
- Subir facturas y extractos se queda con su diseño actual.

## Enfoques

1. **Asistente propio que guarda en el Perfil de siempre (elegido).** Reutiliza `GuidedStep`, `ChoiceCards` y `PUT /profile`. Sin migración. El Perfil sigue para cambiar respuestas después.
2. Preguntarlo en el alta, antes de la aprobación. Descartado: el Perfil exige un negocio activo; pediría guardar respuestas aparte, con migración.
3. Convertir el Perfil entero en pasos. Descartado: más de 30 pantallas, y la mayoría de sus datos no cambia ninguna fecha.

## Qué se pregunta

Solo lo que decide una fecha o bloquea una hoja. `start_date`, stock, vehículos y uso de la casa no los lee ningún cálculo: siguen en el Perfil.

| Paso | Cuándo | Dónde lo encuentra |
| --- | --- | --- |
| Cómo está registrado | siempre | nombre con «Limited/Ltd», certificado de constitución |
| A qué se dedica | compañía | — |
| Cierre del año | compañía | últimas cuentas |
| ¿Registrado en GST? | siempre | límite leído de la regla `gst.registration_threshold` |
| Fecha de registro y número de GST | con GST | carta de registro de GST |
| Cómo calcula el GST | con GST | — |
| Cada cuánto lo presenta | con GST, salvo el régimen anual | carta de registro de GST (gov.je) |
| ¿Paga sueldos? y desde cuándo | siempre / si paga | — |
| ¿Algo de esta lista? | siempre | casos que la app no prepara |
| TIN y referencia del negocio | siempre, se puede saltar | cartas de Revenue Jersey; licencia del negocio (gov.je) |

Después, «Revisa tus respuestas» con «Cambiar» en cada una, un solo guardado y una pantalla final con la próxima fecha de cada trámite y «¿Qué necesito?».

## Decisiones

- **Desde cuándo valen las respuestas.** Las obligaciones miran el perfil al cierre de cada periodo. Con vigencia de hoy, quien contesta el 10 de enero perdería la declaración de GST de diciembre. La primera respuesta vale desde 2026-01-01, la primera fecha con reglas; el GST y los empleados, desde la fecha que da el dueño. El régimen y la frecuencia de GST nunca antes de 2026-01-01: `penceRuleAt` falla sin regla.
- **`legal_form` se guarda la última.** Es la marca de «configurado»: si el guardado falla a medias, la app vuelve a preguntar.
- **Primera visita.** Inicio lleva al asistente si falta la configuración y quien entra puede editar. «Seguir luego» lo aplaza 7 días en ese dispositivo y deja una tarjeta en Inicio.
- **Sin configurar no se enseñan fechas supuestas** en Inicio ni en la bandeja. El Calendario las mantiene, con un aviso de lo que supone.
- **Borrador** en el dispositivo, sin los números fiscales, que solo viven en memoria hasta guardar cifrados.
- **Atrás del móvil** vuelve al paso anterior: el paso va en la dirección.
- **Fechas que la app no conoce.** Una partnership, o un negocio cuyas declaraciones la app no prepara, lee eso en Inicio, en el Calendario y al terminar. «No vence nada» solo sale cuando es verdad.
- **Casos especiales.** Se vuelven a preguntar si cambia el tipo de negocio o el GST: «Nada de esto» solo valía para la lista que se enseñó.
- **«¿Qué necesito?»** en cada fecha del final y del Calendario: qué es, qué tener a mano y cómo se hace, con la página oficial. Los datos son de gov.je, leído el 22-dic-2026, y de la investigación del 6-dic. Ninguna fecha ni importe va escrito en los textos.

## Fuera de esta ficha

La Class 2 vencía un mes antes de tiempo: va aparte, en LH-095.

Fase 2 (LH-096): empleados, facturas de venta, ingresos del día, liquidaciones de tarjeta, pagos de préstamos y, del cierre del año, los bienes y los saldos de partida. Añadir un préstamo, cuentas y registrar lo presentado son cortos y se quedan en una pantalla. Fase 3 (LH-097): repaso móvil del resto. No se tocan `CaptureFlow`, `upload` ni `movements/import`.

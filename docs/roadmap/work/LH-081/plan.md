# LH-081 · Plan de construcción

Diseño aprobado por Luis el 18-dic-2026: [diseno.md](diseno.md). Se construye con la IA falsa. En producción la IA queda apagada mientras `STATEMENT_READER` no esté puesto.

## Orden del lote

LH-081 va antes que LH-080. Publicar es `git push origin HEAD:main`, que sube todo lo que hay en HEAD, y no se reescribe la historia. El publicador tampoco despliega un código cuyas migraciones no estén aplicadas. Si un commit con una migración de LH-080 quedara debajo, LH-081 ya no podría publicarse sola. LH-081 trae la pieza de IA compartida, como pide su «comprueba LH-080».

## Piezas, en orden

1. **Pieza de IA** (`src/modules/ai/`).
   - `STATEMENT_READER` sin poner: IA apagada. Con `fake`: la IA falsa. Con `vertex`: Claude Opus 5.5 en Vertex AI, punto `eu`, con `VERTEX_PROJECT_ID` y la credencial de Google (ADC).
   - La comprobación de producción rechaza `fake` y una configuración de `vertex` incompleta. Sin la variable, producción arranca igual.
   - La IA elige entre opciones con identificadores opacos («c3», «owner»…). Responde con forma fija (`json_schema`), y zod la valida de nuevo.
   - Si la IA se niega, corta la respuesta o falla, no se propone nada.
   - El adaptador de Vertex se prueba con un cliente inyectado: nunca contra Vertex real.
2. **Propuesta** (`src/modules/bank/review.ts`).
   - La lista cerrada sale de la línea:
     - las categorías utilizables del negocio;
     - las facturas pendientes que la app ya sugiere para la línea;
     - el dinero del dueño, según el signo;
     - los préstamos dados de alta, si sale dinero.
   - El servidor solo acepta un identificador de esa lista.
   - El texto de la regla tiene que aparecer en el concepto con la misma normalización que usan las reglas, y tener al menos 5 letras o números.
   - Hay un tope de 200 preguntas por negocio cada 24 horas. Lo guarda el limitador de PostgreSQL que ya existe, así que sobrevive a los despliegues.
3. **Aplicar tras el toque**, por los caminos de hoy:
   - Categoría: `codeStatementMovement`.
   - Factura: `confirmSuggestions`.
   - Dinero del dueño: `setMovementKind`.
   - Préstamo: `recordLoanRepayment`, con los intereses que diga el dueño (0 por defecto).
   - Auditoría solo «propuesta aceptada» o «propuesta cambiada», sin contenido.
4. **Regla y «Deshacer».**
   - Al confirmar una categoría se guarda la regla: con el texto de la IA o, sin IA, con el concepto entero. Se puede cambiar el texto (mismas comprobaciones) o apagar la regla.
   - «Deshacer» en una línea colocada por regla la devuelve a «Por revisar» (`codeStatementMovement` con null). Volver a importar el mismo archivo no la recoloca.
5. **Pantalla.**
   - En Movimientos, una pestaña «Por revisar (N)». Su N es el mismo conjunto que cuentan la bandeja y los avisos (`linesToCode`).
   - En cada línea: las respuestas de un toque, «¿Qué es?» (si hay IA), la propuesta con «Confirmar», y la elección a mano.
   - Debajo, «Colocadas por una regla», con «Deshacer».
   - Los enlaces de «líneas sin categoría» apuntan aquí.
6. **Comprobación.**
   - Pruebas focales primero.
   - Navegador a 390 y 1280 px, antes de `pnpm build`.
   - Verificación del lote y una revisión independiente del diff (dinero y datos de personas).
   - Push y esperar «publicado y verificado». Después, LH-080 en local.

## Fuera de este lote, a `falta`

- **Traspaso entre cuentas propias aplicado a una línea ya importada.**
  - Hoy un traspaso son dos movimientos manuales, y editarlo o borrarlo reescribe sus dos lados como manuales. Hacerlo bien con una línea del extracto pide cambiar ese camino.
  - Mientras tanto, una línea de traspaso se ordena con la categoría de traspasos, como hoy.
- **La IA real:** Google Cloud, production.env y la primera llamada, cada uno con su «sí».

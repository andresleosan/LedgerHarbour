<!-- Generado con `ruta.mjs --cola`. No se edita a mano: se cambia la ficha de la tarea. -->
# Cola: lo que espera a una persona

| Tarea | Quién | Qué hace falta | Desbloquea |
| --- | --- | --- | --- |
| LH-070 · Definir en producción la clave de identificadores y la dirección pública de la app | operador | Generar la clave, guardarla en un lugar seguro, añadir LH_IDENTIFIER_KEY y LH_APP_BASE_URL al entorno de producción y reiniciar la app. | 0 |
| LH-071 · Pasar al libro mayor los datos de producción anteriores a la contabilidad propia | operador | Tras una copia de seguridad, correr scripts/db/backfill-ledger.ts para cada negocio con datos anteriores al 10-dic-2026, o confirmar que no hay ninguno. | 0 |
| LH-072 · Confirmar dónde se tratan los datos de los clientes | operador | Mirar en Cloudflare (R2, Pages, túnel), Firebase y la VPS la región de cada servicio y anotarla en data-location.md. | 0 |
| LH-073 · Publicar en main los commits locales de la copia de avance | operador | Autorizar el push a main: la CI tarda unos 10 minutos y después el publicador despliega en producción. | 0 |

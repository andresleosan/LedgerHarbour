<!-- Generado con `ruta.mjs --cola`. No se edita a mano: se cambia la ficha de la tarea. -->
# Cola: lo que espera a una persona

| Tarea | Quién | Qué hace falta | Desbloquea |
| --- | --- | --- | --- |
| LH-062 · La CI de main vuelve a pasar y lo verificado de LH-060 se publica | operador | Operador: con backup verificado, aplica las migraciones 0013–0024 en el PostgreSQL de producción según docs/production-activation.md (Migraciones y rollback) y escribe en verified-migrations del directorio de publicación la salida de git rev-parse be87f01:src/db/migrations. | 0 |
| LH-065 · Las pruebas de navegador fallan en minutos, no en media hora | operador | Operador: después de que producción despliegue 5493194 (LH-062), autoriza publicar en main los commits de LH-065 (git push origin HEAD:main) para que la CI compruebe los techos nuevos. | 0 |

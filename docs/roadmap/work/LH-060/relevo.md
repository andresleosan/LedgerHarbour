# LH-060 · Cierre del rediseño móvil

Cerrada el 2026-12-08. La evidencia está en `docs/roadmap/tasks/LH-060.json`. Cómo correr las pruebas de navegador en esta VPS (un servidor nuevo por carpeta, dos ejecuciones como mucho) está en `docs/roadmap/AVANZAR.md`, sección «Comandos».

## Reglas de interfaz que siguen vigentes

- «Category» en vez de «code», etiquetas de navegación congeladas, no perder ninguna función.
- Descargas en línea solo PDF, JPEG y PNG por tipo guardado, con `nosniff` y CSP `sandbox`.

## Pendiente del operador (no lo hace el bucle)

- Publicar en `main` los commits de este cierre, que están solo en la copia de avance.
- Producción: aplicar las migraciones 0013–0024, definir `LH_APP_BASE_URL` y `LH_IDENTIFIER_KEY`, y confirmar las ubicaciones de datos (`docs/roadmap/work/self-service/data-location.md`).
- Decidir si presentar una declaración de GST bloquea su periodo (hoy no lo bloquea).
- Decisiones O1–O6 del grupo F. O2 es de seguridad: la «reautenticación» del traspaso de propiedad es una marca de tiempo del navegador.

# LH-060 · Cómo retomar el rediseño móvil

Estado al 2026-12-07 21:20: todo el rediseño está en `main`, la única rama del repositorio. Falta verificarlo en el navegador y arreglar lo que falle. La ficha `docs/roadmap/tasks/LH-060.json` dice qué pasa y qué falta.

## Lo que aprendimos (no repetirlo)

- Seis equipos con sus ayudantes, cada uno con su propio `next dev` y borrando `.next` en cada ejecución, subieron la carga de la VPS a 25. `/login` tardaba más de 5 minutos en compilar y los equipos acabaron aflojando pruebas en vez de arreglar.
- Lo que funcionó: **un servidor dev por carril, arrancado una vez y calentado** (`curl http://127.0.0.1:<puerto>/login`), sin borrar `.next`, y **una sola ejecución de Playwright por carril**. Con eso, foundation (131 pruebas) tardó unos 22 min y la carga se quedó por debajo de 7.
- El servidor de producción (`next start`) no sirve: el build fija `NODE_ENV=production` y el acceso de prueba de Firebase necesita `NODE_ENV=test`.
- Hasta 4 carriles a la vez van bien en esta VPS (16 núcleos). A partir de una carga de 15 sostenida, pausar un carril.

## Cómo montar un carril

1. Crear un worktree desde la copia de avance: `git worktree add --detach /root/LedgerHarbour-lane-<n> origin/main` (sin ramas: el repositorio solo tiene `main`), y después `corepack pnpm install --frozen-lockfile`.
2. Arrancar el servidor con el entorno de `scripts/playwright-server.ts` en el puerto `31<n>` (importar `createPlaywrightServerEnv` y lanzar `corepack pnpm dev --hostname 127.0.0.1 --port 31<n>`).
3. Crear una config sin versionar `.playwright-lane.config.ts`: `{ ...base, reporter: "line", use: { ...base.use, baseURL: "http://127.0.0.1:31<n>", trace: "off" }, webServer: undefined }`.
4. Ejecutar: `corepack pnpm exec playwright test --config .playwright-lane.config.ts tests/e2e/<carpeta> > /tmp/lh-lane<n>/run-<carpeta>.log 2>&1`, una carpeta tras otra.
5. Los archivos compartidos (`tests/e2e/helpers/*`, `src/ui/primitives/*`, `src/ui/styles/*`, shell/layout/navegación) los toca un solo agente. Los carriles piden los cambios por escrito.

## Reparto que se estaba usando

- Agente principal: platform (8 fallos y /admin a 390), experience, hidratación del inicio, revisión de las pruebas aflojadas y la verificación final.
- Carril 1: documents (3 fallos), invoices, sales, gst, payroll.
- Carril 2: money-in-out (155 pruebas, la carpeta más larga).
- Carril 3: group-f, settings, navigation, onboarding, tenancy, year, yearend, production, critical-path.spec.ts, console-gate-synthetic.spec.ts.
- Carril 4: movements, ledger, reports, year-reports.

## Reglas que siguen vigentes

- Reglas de interfaz: «Category» en vez de «code», etiquetas de navegación congeladas, no perder ninguna función, descargas en línea solo PDF/JPEG/PNG por tipo guardado con nosniff y CSP sandbox.
- Cerrar: verificación de lote completa, todas las carpetas de e2e en verde, ficha LH-060 a `hecho`, traer los commits de cada carril a la copia de avance con `git cherry-pick`, push a `main` y borrar los worktrees de carril. El repositorio queda solo con `main`.

## Pendiente del operador (no lo hace el bucle)

- Producción: aplicar las migraciones 0013–0024, definir `LH_APP_BASE_URL` y `LH_IDENTIFIER_KEY`, y confirmar las ubicaciones de datos (`docs/roadmap/work/self-service/data-location.md`).
- Decidir si presentar una declaración de GST bloquea su periodo (hoy no lo bloquea).
- Decisiones O1–O6 del grupo F. O2 es de seguridad: la «reautenticación» del traspaso de propiedad es una marca de tiempo del navegador.

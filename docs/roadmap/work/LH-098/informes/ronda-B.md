# Segunda ronda — encargo común (24-12-2026)

Pedida por el dueño el 24-dic. Rama de unión: `mejora-ronda-b`, desde `fe93624` (lo publicado). **Nada de esta ronda se sube, se publica ni se instala** hasta que el dueño la revise.

## Reglas para todos
- Trabaja solo en tu copia (`D:\LedgerHarbour-trabajo\<copia>`) y en tu rama. No toques `union`, el escritorio, `%LOCALAPPDATA%\LedgerHarbour`, ni las otras copias.
- Prohibido: `git push`, producción, Firebase o Google reales, Codex, migraciones reales, leer o imprimir `.env*`, `git stash` a secas, parar procesos que no arrancaste. El lector instalado y su icono no se tocan.
- Repositorio público: solo datos inventados.
- Commits pequeños, Conventional Commits en inglés y minúsculas, autor ya configurado (Luis Manuel). **Sin línea de coautoría de Claude.**
- Entorno: `export PATH="$HOME/LedgerHarbour-Tools/bin:$HOME/LedgerHarbour-Tools/node-v26.12.1-win-x64:$PATH" TMP=D:/LedgerHarbour-trabajo/tmp TEMP=D:/LedgerHarbour-trabajo/tmp`. En `worker/`: `export PATH="$HOME/LedgerHarbour-Models:$PATH"`.
- Pruebas: `corepack pnpm exec tsc --noEmit`, `corepack pnpm lint`, `LH_TEST_WORKERS=4 corepack pnpm test:fast <archivos>`, `LH_E2E_FAST_PORT=<tu puerto> corepack pnpm test:e2e:fast --servers=2 <carpetas>`. `tests/e2e/reader/` siempre con `--servers=1`. Nunca dos e2e a la vez en la misma copia. Lo lento, partido y en paralelo sin pasar de 4 procesos por persona.
- Pocas pruebas nuevas, pero cada fallo arreglado lleva la suya, vista fallar antes.
- Lo que el dueño quiere: confiar en la IA cuando lo comprobado cuadra, menos cosas por revisar, pantallas sencillas, sin ruido, textos cortos y claros en es y en. Reglas contables y permisos: no se cambian; si algo lo pide, se apunta como decisión.
- Marca siempre **[demostrado]** (ejecutado) o **[leído]**. Di lo que no comprobaste.

## Encargos
| Copia | Rama | Puerto | Esfuerzo | Qué |
|---|---|---|---|---|
| `servidor` | `b-deshacer` | 4100 | alto | Deshacer una aprobación reciente y borrar un papel subido por error, con rastro y sin dejar apuntes sueltos |
| `lector` | `b-lector` | — | muy alto | Los tres papeles que aún se leen mal (albarán, extracto de proveedor, recibo borroso), el GST que ningún lector lee y la foto en híbrido |
| `interfaz` | `b-accesible` | 4200 | medio | Pantallas con el motor de Safari (si el dueño acepta la descarga) y lo que oye un lector de pantalla |
| `revision-ui` | `b-critica-duenio` | 4300 | medio | Crítica desde cero como dueño de un negocio pequeño, sin leer los informes anteriores |
| `ronda2` | `b-critica-cuentas` | 4400 | muy alto | Crítica desde cero de datos y cuentas: buscar cómo acabar con un apunte mal, perdido o doble |

Después: arreglar lo que salga, unir, todas las pruebas, informe.

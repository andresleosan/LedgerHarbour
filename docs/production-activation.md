# Gate de activacion de produccion

La aplicacion no debe tratarse como produccion hasta completar todos los pasos de esta lista. El middleware devuelve `503` generico cuando el contrato esta incompleto. No hay fallback silencioso a auth de desarrollo, fake OCR, memoria, storage local o rate limiting local.

Este archivo es un runbook de acciones requeridas para el operador; no autoriza cambios ni sustituye la evidencia actual. La revision read-only disponible esta en [LH-005](provider-alerts-limits-checklist.md) y sus estados pueden cambiar.

El destino de publicación de LH-029 es Cloudflare Pages y un túnel privado a la app y Tesseract en la VPS. El [plan de LH-029](roadmap/work/LH-029/cloudflare.md) establece el orden de activación. Los estados de Vercel de este documento son históricos.

## Activacion unica

### Contrato obligatorio

Configura en el gestor de secretos del entorno, nunca en Git:

- Modos obligatorios: `AUTH_MODE=firebase`, `PERSISTENCE_MODE=postgres`, `STORAGE_MODE=r2`, `RATE_LIMIT_MODE=postgres`. En la VPS se usa `OCR_PROVIDER=local-tesseract` con la [imagen de LH-027](roadmap/work/LH-027/plan.md). El adaptador `google-document-ai` requiere su configuración específica.
- Base: `DATABASE_URL`.
- Firebase privado: `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`.
- Firebase publico: `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID`.
- R2: `R2_ENDPOINT`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`.
- Rate limiting Neon: `RATE_LIMIT_KEY_SECRET`.
- Document AI: `GOOGLE_CLOUD_PROJECT_ID`, `GOOGLE_CLOUD_LOCATION`, `GOOGLE_DOCUMENT_AI_PROCESSOR_ID`, `GOOGLE_SERVICE_ACCOUNT_JSON`. Solo se requieren al elegir Google Document AI.

El gate valida estructura, formatos, hosts permitidos, consistencia y campos obligatorios sin imprimir valores de entorno. No puede probar offline que una credencial real sea autentica, que tenga IAM efectivo o que el token tenga cuota: esas comprobaciones se realizan manualmente durante la activacion controlada y se registran en el checklist read-only.

## Procedimiento del operador

1. Revisa `docs/STACK.md`, el plan de costo vigente de cada proveedor y la aprobacion explicita del operador responsable. No actives billing por este documento.
2. Crea o selecciona el proyecto Firebase y verifica Email/Password, Google, dominios autorizados y email verificado del administrador.
3. Para la VPS, construye la imagen de [LH-027](roadmap/work/LH-027/plan.md) y comprueba el OCR local con una factura aprobada para la prueba. Si el entorno elige Google Document AI, configura Invoice Parser, el rol del procesador y una alerta de presupuesto. Verifica facturación, cuota e IAM antes de activarlo.
4. Crea el bucket R2 privado, limita las claves al bucket, verifica HTTPS y no habilites acceso publico.
5. Genera `RATE_LIMIT_KEY_SECRET` en el gestor de secretos y confirma que la migración `0007_rate_limit_windows` está aplicada en el PostgreSQL objetivo. No agregues un servicio Redis para este modo.
6. Verifica que el PostgreSQL objetivo tiene backup reciente y que la secuencia de migraciones esta completa. No ejecutes una migracion destructiva sin backup verificado y confirmacion explicita.
7. Carga las variables del contrato y ejecuta la suite local con providers de test. El harness de Playwright fuerza `AUTH_MODE=firebase`, `OCR_PROVIDER=fake`, `PERSISTENCE_MODE=memory`, `STORAGE_MODE=local` y `RATE_LIMIT_MODE=memory`; nunca carga credenciales de produccion ni hace OCR pago.
8. Ejecuta el bootstrap de administradores globales con `--emails` y verifica el vinculo Firebase del primer login. Sigue `docs/platform-administration.md`.
9. Valida el gate en el entorno destino mediante un health check protegido del proveedor de hosting. Si falta algo, espera `503` y un mensaje generico; no corrijas poniendo secretos en el repositorio.
10. Solo despues de la aprobacion explicita del operador realiza el despliegue o cambia los secretos del entorno. Este repositorio no ejecuta ese paso.
11. Tras la activacion, el administrador aprueba manualmente el primer negocio y proyecto, define la fecha de servicio y prueba suspension/reactivacion con cuentas de prueba dedicadas.

### Estado operativo de los gates (2026-08-25)

- **OCR:** el runtime de la VPS usa la imagen con Tesseract. Si se elige Google Document AI en otro entorno, se aplican sus requisitos de facturación y alerta de presupuesto.
- **Rate limiting Neon:** el runtime objetivo es `RATE_LIMIT_MODE=postgres`; la tabla dedicada usa HMAC de las claves y falla cerrado si falta PostgreSQL, el secreto o la migración.
- **Upstash costo observado:** la tarjeta ingresada convirtió la base existente a Pay-as-you-go y la consola exige un presupuesto mínimo de `US$20`. Upstash no forma parte de la ruta Neon y no se debe aceptar ese mínimo para esta tarea.
- **Vercel:** `RATE_LIMIT_KEY_SECRET` y `RATE_LIMIT_MODE=postgres` ya están configurados en Production; Preview conserva el modo anterior porque el secreto no se cargó allí. Las variables Upstash se conservan para rollback. Vercel aún requiere un nuevo despliegue y la activación productiva sigue pendiente de confirmación explícita del operador.

### Migraciones y rollback

- Antes de migrar, genera y verifica un backup restaurable del PostgreSQL correcto.
- Revisa la migracion y su rollback correspondiente en `src/db/migrations/rollback/`.
- En staging, el runner requiere `ALLOW_STAGING_MIGRATION=true`; la ejecución aprobada de `0007_rate_limit_windows` en `ledgerharbour-staging` se hizo mediante SQL Editor después de verificar backup/restore y queda registrada en `tasks.md`. Cualquier migración adicional debe seguir el procedimiento aprobado por operaciones.
- Aplica migraciones en orden y verifica `ledgerharbour_schema_migrations`, tablas requeridas y conteos esperados.
- Si una verificacion falla, detiene la activacion, conserva los logs sin secretos y ejecuta el rollback aprobado solo despues de confirmar el impacto y el backup.
- La migracion de plataforma es `0002_platform_control_plane`; los cambios posteriores de ciclo, membresias, proyectos y finanzas (`0008_account_headings` a `0012_invoice_payments`, solo ejecutadas en PGlite) deben respetar sus rollback versionados.
- No uses `DROP`, `TRUNCATE` ni cambios destructivos como rollback improvisado. Una migracion destructiva requiere confirmacion explicita adicional.
- `0025_money_account_sheet_optional` (LH-079) solo quita el NOT NULL de `money_accounts.sheet_name`. La versión publicada de la app funciona igual con ella aplicada, así que se aplica antes del push que la trae (con el runner, `pnpm db:migrate`, o con su SQL y la fila `0025_money_account_sheet_optional` de `ledgerharbour_schema_migrations` en la misma transacción: esa fila es lo único que `db:check` puede comprobar de este paso) y después se actualiza `verified-migrations`. Si más adelante se vuelve a la versión anterior de la app cuando ya hay cuentas sin hoja, esas cuentas se muestran con la hoja «null»: solo texto, sin fallos ni pérdida de datos. Su rollback falla, sin cambiar nada, mientras exista una cuenta sin hoja.

## Controles recurrentes

Las comprobaciones de esta seccion son controles de seguimiento y no ejecutan cambios por si mismas. Una revision recurrente debe dejar un registro redactado antes de etiquetar un control externo como `verified`; si no existe evidencia read-only suficiente, conserva el estado `unverified`. Ninguna revision autoriza cambios de credenciales, billing, solicitudes OCR ni remediacion; cada uno requiere aprobacion explicita del operador.

- **Cuotas y alertas de proveedores:** revisa Cloudflare R2 y, cuando se utilice, Google Document AI según [LH-005](provider-alerts-limits-checklist.md). Neon Free debe revisarse por cuota de cómputo, almacenamiento y egress.
- **Scopes de credenciales:** `DATABASE_URL` y `RATE_LIMIT_KEY_SECRET` permanecen server-only y no se imprimen en logs. Los controles históricos de Upstash permanecen como evidencia de la ruta descartada.
- **PostgreSQL:** registra la existencia de un backup reciente y el estado de la secuencia de migraciones. No ejecutes migraciones ni rollback como parte de una revision recurrente; si se requiere una accion, aplica [Migraciones y rollback](#migraciones-y-rollback) con backup verificado y aprobacion explicita.
- **Health checks protegidos:** revisa el estado del production gate solo mediante el procedimiento aprobado por el operador y sin exponer secretos, headers, tokens ni detalles internos. La configuracion o correccion del entorno sigue siendo `operator-controlled`.
- **Suspension y recuperacion:** revisa periodicamente la necesidad de suspension manual, la evidencia de auditoria y la recuperacion controlada. Las acciones siguen los gates de [Suspension y recuperacion](#suspension-y-recuperacion) y requieren aprobacion operativa separada.

### Suspension y recuperacion

1. Desde el panel, un `platform_admin` confirma el motivo y suspende manualmente el negocio.
2. Comprueba que las rutas de negocio, proyectos, miembros y APIs devuelven denegacion generica sin borrar datos.
3. Revisa el evento de auditoria y conserva la fecha/motivo del servicio.
4. Tras resolver la causa, reactiva manualmente, confirma la fecha de servicio y repite una operacion no destructiva con una cuenta autorizada.

La fecha `serviceExpiresAt` es informativa en esta version; no dispara suspension automatica ni sustituye una decision del administrador.

### Política de contenido de las páginas

Las páginas llevan `Content-Security-Policy-Report-Only`: el navegador anota en su consola lo que habría parado y no para nada. Falta comprobarla con el Google y el Firebase de verdad. Con la versión publicada y la consola del navegador abierta:

1. Entra con Google, cierra sesión y entra con correo y contraseña. Crea una cuenta y pide una contraseña nueva.
2. Sube un documento y abre su factura con el papel a la vista.
3. Si no aparece ningún aviso que empiece por `[Report Only]`, cambia `CSP_HEADER` en `src/modules/security/content-security-policy.ts` a `Content-Security-Policy` y publica. En ese momento `next.config.ts` deja de mandar la suya, que quedaría repetida: pasa su `frame-ancestors` a la nueva.
4. Si aparece alguno, anota la dirección que nombra: es la que falta en la lista.

## No hacer

- No despliegues ni ejecutes migraciones productivas desde esta tarea.
- No escribas secretos reales en `.env.example`, tests, reportes, issues o logs.
- No actives billing ni ejecutes una solicitud real de Document AI como parte de la verificacion local.
- No uses cuentas de produccion en Playwright.

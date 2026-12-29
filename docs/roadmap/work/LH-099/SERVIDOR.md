# LH-099 · Lo que el rediseño dejó para el servidor

Todo lo que mejoraría la app pero pide tocar cálculos o la API, visto en las tres pasadas de crítica del 28 y 29 de diciembre de 2026. No está hecho. Entre paréntesis, el grupo de pantallas donde apareció.

- Cobrar en efectivo una factura de venta en una sola operación (E-2, invoice-2.2)
- Importar un extracto omitiendo las líneas de otro año (E-1, import-1)
- Control de ingresos duplicados en el servidor (E-2, movements-2.1)
- Lectura con la lista de periodos cerrados (G-1)
- Recordatorios que salgan solos (F-1)
- Alargar la fecha de servicio de un negocio desde admin (B-1)

| N.º | Qué | Dónde | Nota |
|---|---|---|---|
| S1 | Una sola regla de qué está vencido para Inicio, Fechas, Por revisar y Declaraciones | `profile/service.ts:303`, `gst/registration.ts:76`, `filings/service.ts:29` | Es decidir si se avisa de lo anterior a darse de alta. **Pregunta para Luis** |
| S2 | Marcar «enviada» sin inventar la fecha | `profile/service.ts:263` | Hoy pone la de hoy |
| S3 | Avisos de GST: más de dos periodos; los de empleador, más de 60 días | `gst/registration.ts:76`, `profile/registration.ts` (`OVERDUE_DAYS`) | Límite en la consulta |
| S4 | Correo al aprobar el negocio | — | No existe |
| S5 | Contar en «To review» lo que solo está en el repaso | `X/pending.ts:103-123` | Cambia el total de la API |
| S6 | Proponer categoría por línea sin lector | `bank/review` | Cálculo |
| S7 | `unpaidPence` de un proveedor cuenta los recibos aprobados sin decir cómo se pagaron; «Not paid» de Facturas no | `purchases/supplier-invoices.ts` (`listSupplierInvoices`) | Es el cálculo del servidor: las dos cifras pueden no cuadrar (D-3) |
- **F, corrige a la pasada 1:** pedir `from` en el calendario **no llenará** «Overdue» en un negocio recién activado, por el mismo filtro. Hasta resolver S1, un enlace de Fechas a «Overdue (15)» de Declaraciones.
- **Importante**: enlazar un título en `/settings/chart` no corrige lo ya anotado (`chart-service.ts:129-138`, `close-checks.ts:30`): las cifras seguirían «Incomplete» hasta reanotar (G-2)
- Aviso de incompleto dentro del PDF/CSV del balance y del P&L (G-2)
- Lo que falta por clasificar se mira por saldo neto: £100 de entrada y £100 de salida sin categoría dan «todo tiene categoría», y el año comparado no se comprueba (`ledger/close-checks.ts:53-57`) (G)
- Volver a pedir un negocio **rechazado** con el mismo nombre: hoy siempre da «ya lo pediste», porque el duplicado no mira el estado (`postgres-tenancy-repository.ts:328-332`, `business-service.ts:343`) (B-3)
- Fecha de petición del negocio en la cola de admin: `PlatformBusinessDto` no la trae (`platform-service.ts:63`) (B-1)
- Baja de GST a mitad de periodo: crear la última declaración, la parcial (`profile/obligations.ts`, `gst`: solo mira si estaba registrado el último día). La pantalla lo avisa (H-3)
- Cambiar la frecuencia de GST o pasar a régimen anual a mitad de periodo deja meses sin declaración (`profile/obligations.ts`, `gst`). La pantalla propone el inicio del periodo siguiente, pero la API acepta cualquier fecha (H-3)
- Poder borrar la fecha de envío o de pago al deshacer: si no, «deshacer el envío y marcar solo el pago» cuenta como enviado (F, `profile/service.ts:263-271`)
- Aprobar una hoja no debería borrar un envío o un pago ya anotados (F, `filings/pack.ts:217`)
- `paid` sin fecha de envío no debería contar como GST presentado en el cierre (F, `gst/registration.ts:19`)
- Avisos «Worth a look» de GST solo en inglés (F, `gst/return.ts:98-131, 318`)
- (G) `GET /payroll/runs` no dice si los sueldos de una nómina ya están casados con el banco; al recargar, «What you do now» vuelve a decir «Pay your staff» aunque ya se pagaran. Haría falta un `wagesPaid` por nómina. `modules/payroll/service.ts`.
- Cancelar un cobro en efectivo junto con su movimiento de caja en una sola operación (E, revisión): hoy hay que borrar antes el movimiento
- (H, revisión) Un pago **ya vencido** de un periodo sin terminar desaparece si el perfil cambia antes de que acabe: marcar un caso especial o pasar de autónomo a empresa el 29 dic quita `personal_tax_payment` de 2026 (venció el 30 nov). Pasar a GST anual con fecha de hoy quita el 3.er trimestre vencido (la pantalla propone el 1 ene, que no lo quita). Haría falta conservar lo que ya venció: `profile/obligations.ts` (`personal`, `gst`), `profile/service.ts` (`listObligationPeriods`). La pantalla ahora lo avisa.
- Tras decir que las declaraciones de empleador anteriores ya están enviadas y pagadas, sigue saliendo «Finish the November 2026 pay run» aunque no haya ninguna nómina en la app (C, revisión; aviso `payroll_run_due`)


type Page = (props: { params: Promise<never>; searchParams?: Promise<never> }) => Promise<unknown>;

/** The pages drawn on the server: calling one asks the database for all it shows. The client parts inside are not drawn. */
export const SERVER_PAGES: Array<{ name: string; load: () => Promise<unknown>; params?: Record<string, string>; search?: Record<string, string> }> = [
  { name: "Inicio", load: () => import("../../../src/app/(app)/business/[businessId]/page") },
  { name: "Compras", load: () => import("../../../src/app/(app)/business/[businessId]/invoices/page") },
  { name: "Compras (todas)", load: () => import("../../../src/app/(app)/business/[businessId]/invoices/page"), search: { status: "all" } },
  { name: "Proveedores", load: () => import("../../../src/app/(app)/business/[businessId]/contacts/page") },
  { name: "Documentos", load: () => import("../../../src/app/(app)/business/[businessId]/documents/page") },
  { name: "Por revisar (página)", load: () => import("../../../src/app/(app)/business/[businessId]/inbox/page") },
  { name: "Declaraciones (página)", load: () => import("../../../src/app/(app)/business/[businessId]/filings/page") },
  { name: "Fechas (página)", load: () => import("../../../src/app/(app)/business/[businessId]/calendar/page") },
  { name: "Movimientos (página)", load: () => import("../../../src/app/(app)/business/[businessId]/movements/page") },
  { name: "Líneas del banco (página)", load: () => import("../../../src/app/(app)/business/[businessId]/movements/review/page") },
];

export async function drawPage(page: (typeof SERVER_PAGES)[number], businessId: string): Promise<unknown> {
  const draw = (await page.load() as { default: Page }).default;
  return draw({ params: Promise.resolve({ businessId, ...page.params } as never), searchParams: Promise.resolve({ locale: "es", ...page.search } as never) });
}

export async function drawShell(): Promise<unknown> {
  const layout = (await import("../../../src/app/(app)/layout")).default;
  return layout({ children: null });
}


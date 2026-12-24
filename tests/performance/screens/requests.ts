import type { OpenBooks } from "../../acceptance/books";

/** What each screen asks the server for, in the order it asks: the requests of one step leave together. */
export interface Screen { name: string; steps: string[][] }

/** `books.yearId` is the year of today. The pages' own code is the source; tests/e2e has no list of them. */
export function screens(base: string, books: OpenBooks): Screen[] {
  const year = books.yearId;
  return [
    { name: "Menú (número)", steps: [[`${base}/pending-count`]] },
    { name: "Por revisar", steps: [[`${base}/inbox?view=pending&locale=es`], [`${base}/invoices/pending`, `${base}/review?limit=25`, `${base}/headings`]] },
    { name: "Movimientos", steps: [[`${base}/financial-years`], [`${base}/money-accounts?yearId=${year}`, `${base}/headings`, `${base}/movements?yearId=${year}`, `${base}/transfers/suggestion`]] },
    { name: "Líneas del banco", steps: [[`${base}/review?limit=25`, `${base}/headings`]] },
    { name: "Cuentas y extractos", steps: [[`${base}/bank/periods`, `${base}/money-accounts`, `${base}/bank/loans`, `${base}/bank/loans/repayment-lines`, `${base}/bank/rules`, `${base}/headings`], [`${base}/bank/coverage?accountId=${books.bankAccountId}&v=0`]] },
    { name: "Repaso del mes", steps: [[`${base}/monthly`]] },
    { name: "GST", steps: [[`${base}/gst/returns`, `${base}/gst/corrections`]] },
    { name: "Declaraciones", steps: [[`${base}/filings`, `${base}/financial-years`]] },
    { name: "Cierre", steps: [[`${base}/financial-years`], [`${base}/year-end/${year}`, `${base}/money-accounts?yearId=${year}`]] },
    { name: "Informes", steps: [[`${base}/financial-years`], [`${base}/reports/profit-and-loss?from=2026-01-01&to=2026-12-31`]] },
    { name: "Año", steps: [[`${base}/financial-years`], [`${base}/financial-years/${year}/summary`, `${base}/financial-years/${year}/export/report`, `${base}/money-accounts?yearId=${year}`, `${base}/headings`, `${base}/movements?yearId=${year}`]] },
    { name: "Libros", steps: [[`${base}/financial-years`, `${base}/money-accounts`, `${base}/ledger/accounts`], [`${base}/ledger/trial-balance?from=2026-01-01&to=2026-12-31`]] },
    { name: "Actividad", steps: [[`${base}/activity?locale=es`]] },
    { name: "Fechas", steps: [[`${base}/obligations`]] },
    { name: "Ventas", steps: [[`${base}/sales/invoices`]] },
    { name: "Ajustes: cuentas", steps: [[`${base}/financial-years`, `${base}/template`], [`${base}/money-accounts?yearId=${year}`]] },
    { name: "Ajustes: categorías", steps: [[`${base}/categories`]] },
    { name: "Ajustes: plan", steps: [[`${base}/ledger/accounts`, `${base}/headings`]] },
  ];
}

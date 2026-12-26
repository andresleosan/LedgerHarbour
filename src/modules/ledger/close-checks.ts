import { formatPence } from "../accounting/money";
import { openingsOf } from "../accounting/openings";
import { summarizeYear } from "../accounting/year-summary";
import type { CloseCheck } from "../registry/contract";
import type { BusinessId } from "../tenancy/types";
import type { LedgerDeps } from "./ledger-deps";
import { ledgerGaps } from "./ledger-posting";
import { liveEntries } from "./live-entries";
import { CONTROL, bankAccountKey } from "./standard-chart";

const pounds = (pence: number) => `£${formatPence(Math.abs(pence))}`;

/** What each money account holds on `date`, from the money module's own figures: the year's opening plus its movements to that day. */
export async function moneyAccountBalances(deps: LedgerDeps, businessId: BusinessId, date: string): Promise<Map<string, number>> {
  const years = await deps.money.listYears(businessId);
  const year = [...years].reverse().find((candidate) => candidate.startDate <= date);
  const balances = new Map<string, number>();
  if (!year) return balances;
  const openings = await openingsOf(deps.money, businessId, year);
  const movements = (await deps.money.listMovements(businessId, year.id)).filter((movement) => movement.movementDate <= date);
  const accounts = await deps.money.listAccounts(businessId);
  const summary = summarizeYear({ accounts: accounts.map((account) => ({ id: account.id, openingBalance: openings.get(account.id) ?? "0.00" })), movements });
  for (const row of summary.byAccount) balances.set(row.accountId, row.closingPence);
  return balances;
}

/**
 * Why money sits outside every category. A payment nobody has sorted is one reason; the other is a business with its accountant's
 * workbook: what it files goes to a line of the workbook, and that line counts nowhere until it is linked to a category.
 * What was filed before the link stays where it was, because linking does not rewrite the books.
 */
async function outsideCategories(deps: LedgerDeps, businessId: BusinessId, to: string): Promise<{ lines: number; filed: number; behind: number }> {
  const mapped = await deps.repository.listHeadingMap(businessId);
  const unlinked = new Set((await deps.headings.listByBusinessId(businessId)).filter((heading) => heading.isActive && heading.blockedReason === null && !mapped.has(heading.id)).map((heading) => heading.id));
  const entries = liveEntries(await deps.ledger.listEntries(businessId, { to, account: CONTROL.suspense }));
  const headingOf = new Map<string, string | null>();
  for (const year of await deps.money.listYears(businessId)) for (const movement of await deps.money.listMovements(businessId, year.id)) headingOf.set(movement.id, movement.headingId);
  let filed = 0;
  let behind = 0;
  for (const entry of entries) {
    // An approved invoice always has a line of the workbook, so with none left to link it was filed before the link.
    const heading = entry.sourceKind === "movement" ? headingOf.get(entry.sourceId) ?? null : null;
    if (entry.sourceKind === "purchase_invoice" ? unlinked.size > 0 : heading !== null && unlinked.has(heading)) filed += 1;
    else if (entry.sourceKind === "purchase_invoice" || (heading !== null && mapped.has(heading))) behind += 1;
  }
  return { lines: unlinked.size, filed, behind };
}

/** The two checks the ledger adds to a year or GST period close. */
export function createLedgerCloseChecks(resolve: () => Promise<LedgerDeps>): CloseCheck[] {
  return [
    {
      key: "suspense_nil",
      async run(businessId, range) {
        const deps = await resolve();
        const left = (await deps.ledger.balances(businessId, { to: range.to })).get(CONTROL.suspense) ?? 0;
        if (left === 0) return { status: "done", detail: "Everything has a category.", es: "Todo tiene categoría." };
        const { lines, filed, behind } = await outsideCategories(deps, businessId, range.to);
        if (filed > 0) {
          return {
            status: "open", fix: "link_headings", count: lines,
            detail: `${lines === 1 ? "1 heading from your accountant's workbook is" : `${lines} headings from your accountant's workbook are`} not linked to a category, so some of what you filed is missing from your figures.`,
            es: `${lines === 1 ? "1 partida del libro de tu contable no está enlazada" : `${lines} partidas del libro de tu contable no están enlazadas`} a una categoría: parte de lo que has anotado falta en tus cifras.`,
          };
        }
        if (behind > 0) {
          return {
            status: "open", fix: "books_behind",
            detail: "Some entries were filed before the workbook headings were linked, and are missing from your figures. Whoever runs the app has to update the books.",
            es: "Hay apuntes anotados antes de enlazar las partidas del libro, y faltan en tus cifras. Quien lleva la aplicación tiene que actualizar los libros.",
          };
        }
        return { status: "open", detail: `${pounds(left)} still has no category. Give each of those payments a category.`, es: `${pounds(left)} sin categoría. Pon una a cada uno de esos pagos.` };
      },
    },
    {
      key: "ledger_in_step",
      async run(businessId, range) {
        const deps = await resolve();
        const problems: string[] = [];
        const problemsEs: string[] = [];
        const gaps = await ledgerGaps(deps, businessId);
        const payments = [...gaps.movements, ...gaps.transfers];
        const missing = [...payments, ...gaps.invoices];
        if (missing.length > 0) {
          const closed = (await Promise.all([...new Set(missing.map((gap) => gap.date))].map(async (date) => date !== null && await deps.ledger.isLocked(businessId, date)))).some(Boolean);
          problems.push(`${payments.length} payment(s) and ${gaps.invoices.length} invoice(s) are not in the books as they are now. ${closed ? "Some are dated in a closed period: reopen it in Books and open Home." : "It is put right by itself when you open Home."}`);
          problemsEs.push(`Hay movimientos (${payments.length}) y facturas (${gaps.invoices.length}) que no están en los libros como están ahora. ${closed ? "Algunos tienen fecha de un periodo cerrado: reábrelo en Libros y abre Inicio." : "Se arregla solo al abrir Inicio."}`);
        }
        const expected = await moneyAccountBalances(deps, businessId, range.to);
        const ledger = await deps.ledger.balances(businessId, { to: range.to });
        for (const account of await deps.money.listAccounts(businessId)) {
          const held = expected.get(account.id) ?? 0;
          const recorded = ledger.get(bankAccountKey(account.id)) ?? 0;
          if (held !== recorded) {
            const [shown, booked] = [held, recorded].map((pence) => `${pence < 0 ? "-" : ""}${pounds(pence)}`);
            problems.push(`${account.name}: the account shows ${shown} but the books show ${booked}.`);
            problemsEs.push(`${account.name}: la cuenta tiene ${shown} y los libros ${booked}.`);
          }
        }
        return problems.length === 0
          ? { status: "done", detail: "The books match your bank and cash accounts.", es: "Los libros cuadran con tus cuentas de banco y efectivo." }
          : { status: "open", detail: problems.join(" "), es: problemsEs.join(" ") };
      },
    },
  ];
}

import { formatPence } from "../accounting/money";
import type { CloseCheck } from "../registry/contract";
import { CONTROL } from "../ledger/standard-chart";
import type { BusinessId, UserId } from "../tenancy/types";
import { assetRegister } from "./assets";
import { loadYear, yearForRange, type YearEndDeps } from "./deps";
import { unpaidAt } from "./unpaid";

const money = (pence: number) => `£${formatPence(pence)}`;

async function registerCost(deps: YearEndDeps, businessId: BusinessId, at: string): Promise<{ count: number; costPence: number }> {
  const rows = await assetRegister(deps, businessId, at);
  return { count: rows.length, costPence: rows.reduce((sum, row) => sum + row.asset.costPence, 0) };
}

/** YE-4: the owner confirms the register as it stands; a later change to it reopens the check. */
export async function confirmAssetsReviewed(deps: YearEndDeps, businessId: BusinessId, yearId: string, actorId: UserId, note?: string): Promise<void> {
  const year = await loadYear(deps, businessId, yearId);
  const { count, costPence } = await registerCost(deps, businessId, year.endDate);
  await deps.repository.saveAnswer({ businessId, financialYearId: yearId, questionKey: "assets_reviewed", answer: { count, costPence }, note: note ?? null, answeredBy: actorId });
}

/** The close checks this workstream owns (YE-8): stock entered, assets reviewed, unpaid lists confirmed. A GST period is not a year, so they do not apply to it. */
export function createYearEndCloseChecks(getDeps: () => YearEndDeps): CloseCheck[] {
  return [
    {
      key: "stock_entered",
      async run(businessId, range) {
        const deps = getDeps();
        const year = await yearForRange(deps, businessId, range);
        if (!year) return { status: "not_applicable", detail: "Not a financial year.", es: "No es un año financiero." };
        const answer = await deps.repository.getAnswer(businessId, year.id, "stock");
        if (answer && !answer.invalidatedAt) return { status: "done", detail: `Closing stock counted at ${money((answer.answer as { closingPence: number }).closingPence)}.`, es: `Existencias finales contadas: ${money((answer.answer as { closingPence: number }).closingPence)}.` };
        return { status: "open", detail: "Enter your stock count at cost on the last day of the year, or zero if you hold none.", es: "Anota lo que valen tus existencias, a precio de coste, el último día del año; cero si no tienes." };
      },
    },
    {
      key: "assets_reviewed",
      async run(businessId, range) {
        const deps = getDeps();
        const year = await yearForRange(deps, businessId, range);
        if (!year) return { status: "not_applicable", detail: "Not a financial year.", es: "No es un año financiero." };
        const { count, costPence } = await registerCost(deps, businessId, year.endDate);
        const fixed = (await deps.ledger.balances(businessId, { to: year.endDate })).get(CONTROL.fixedAssets) ?? 0;
        if (count === 0 && fixed === 0) return { status: "not_applicable", detail: "No assets in the register and none in the books.", es: "No hay activos en el registro ni en los libros." };
        const answer = await deps.repository.getAnswer(businessId, year.id, "assets_reviewed");
        const reviewed = answer && !answer.invalidatedAt ? (answer.answer as { count: number; costPence: number }) : null;
        const tie = fixed === costPence ? "" : ` The register totals ${money(costPence)} but the books hold ${money(fixed)} in fixed assets.`;
        const tieEs = fixed === costPence ? "" : ` El registro suma ${money(costPence)} y los libros tienen ${money(fixed)} en activos.`;
        if (reviewed && reviewed.count === count && reviewed.costPence === costPence) return { status: "done", detail: `${count} asset(s) reviewed.${tie}`, es: `Activos revisados: ${count}.${tieEs}` };
        return { status: "open", detail: reviewed ? `The asset register changed since you confirmed it.${tie}` : `Review the ${count} asset(s) in the register and confirm.${tie}`, es: reviewed ? `El registro de activos cambió desde que lo confirmaste.${tieEs}` : `Revisa los activos del registro (${count}) y confírmalos.${tieEs}` };
      },
    },
    {
      key: "unpaid_lists_confirmed",
      async run(businessId, range) {
        const deps = getDeps();
        const year = await yearForRange(deps, businessId, range);
        if (!year) return { status: "not_applicable", detail: "Not a financial year.", es: "No es un año financiero." };
        const unpaid = await unpaidAt(deps, businessId, year.endDate);
        const answer = await deps.repository.getAnswer(businessId, year.id, "unpaid_confirmed");
        const confirmed = answer && !answer.invalidatedAt ? (answer.answer as { creditorsPence: number; debtorsPence: number }) : null;
        if (!unpaid.creditors.ties || !unpaid.debtors.ties) {
          return { status: "open", detail: `Unpaid lists do not match the books: suppliers ${money(unpaid.creditors.listedPence)} listed against ${money(unpaid.creditors.ledgerPence)} in the books, customers ${money(unpaid.debtors.listedPence)} against ${money(unpaid.debtors.ledgerPence)}.`, es: `Las listas de pendientes no cuadran con los libros: proveedores, ${money(unpaid.creditors.listedPence)} en la lista y ${money(unpaid.creditors.ledgerPence)} en los libros; clientes, ${money(unpaid.debtors.listedPence)} y ${money(unpaid.debtors.ledgerPence)}.` };
        }
        if (confirmed && confirmed.creditorsPence === unpaid.creditors.totalPence && confirmed.debtorsPence === unpaid.debtors.totalPence) {
          return { status: "done", detail: `You owe ${money(unpaid.creditors.totalPence)}; customers owe you ${money(unpaid.debtors.totalPence)}.`, es: `Debes ${money(unpaid.creditors.totalPence)}; tus clientes te deben ${money(unpaid.debtors.totalPence)}.` };
        }
        return { status: "open", detail: confirmed ? "The unpaid lists changed since you confirmed them." : `Confirm what you owe (${money(unpaid.creditors.totalPence)}) and what you are owed (${money(unpaid.debtors.totalPence)}) on the last day of the year.`, es: confirmed ? "Las listas de pendientes cambiaron desde que las confirmaste." : `Confirma lo que debes (${money(unpaid.creditors.totalPence)}) y lo que te deben (${money(unpaid.debtors.totalPence)}) el último día del año.` };
      },
    },
  ];
}

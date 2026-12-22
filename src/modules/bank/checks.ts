import type { BusinessId } from "../tenancy/types";
import type { Movement } from "../accounting/money-repository";
import type { CloseCheck, InboxItem, InboxSource } from "../registry/contract";
import { liveAllocations } from "./allocations";
import { movementsInRange, penceOf, type BankData } from "./context";
import { loanSplitOf } from "./loans";
import { accountCoverage, reconcile, type DateRange } from "./statement-periods";

type Result = Awaited<ReturnType<CloseCheck["run"]>>;
type DataSource = () => Promise<BankData> | BankData;

/** Statement lines in the range that still wait for a heading, an invoice or a kind. */
export async function linesToCode(data: BankData, businessId: BusinessId, range: DateRange): Promise<Movement[]> {
  const waiting = (await movementsInRange(data, businessId, range)).filter((movement) => movement.origin === "statement" && movement.headingId === null && (movement.kind ?? "ordinary") === "ordinary");
  const open: Movement[] = [];
  for (const movement of waiting) {
    if ((await liveAllocations(data.money, businessId, await data.bank.listAllocationsForMovement(businessId, movement.id))).length === 0) open.push(movement);
  }
  return open;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

async function reconciledCheck(data: BankData, businessId: BusinessId, range: DateRange): Promise<Result> {
  const periods = (await data.bank.listStatementPeriods(businessId)).filter((period) => !period.noActivity && period.periodEnd >= range.from && period.periodStart <= range.to);
  if (periods.length === 0) return { status: "not_applicable", detail: "No bank statements in this range.", es: "No hay extractos en estas fechas." };
  const notTied = periods.filter((period) => period.status !== "reconciled").length;
  return notTied === 0 ? { status: "done", detail: "Every statement period is reconciled.", es: "Todos los extractos cuadran." } : { status: "open", detail: `${plural(notTied, "statement period is", "statement periods are")} not reconciled.`, es: notTied === 1 ? "1 extracto sin cuadrar." : `${notTied} extractos sin cuadrar.` };
}

async function coveredCheck(data: BankData, businessId: BusinessId, range: DateRange): Promise<Result> {
  const banks = (await data.money.listAccounts(businessId)).filter((account) => account.kind === "bank" && account.isActive);
  if (banks.length === 0) return { status: "not_applicable", detail: "No bank accounts.", es: "No hay cuentas de banco." };
  const uncovered: string[] = [];
  for (const account of banks) {
    const { gaps } = await accountCoverage(data, businessId, account.id, range);
    if (gaps.length > 0) uncovered.push(`${account.name}: ${gaps.map((gap) => (gap.from === gap.to ? gap.from : `${gap.from} to ${gap.to}`)).join(", ")}`);
  }
  return uncovered.length === 0 ? { status: "done", detail: "Every bank account is covered by statements or confirmed unused.", es: "Todas las cuentas tienen sus extractos o están marcadas como no usadas." } : { status: "open", detail: `No statement covers ${uncovered.join("; ")}.`, es: `Faltan los extractos de ${uncovered.join("; ").replace(/ to (?=\d{4}-)/g, " al ")}.` };
}

async function trayCheck(data: BankData, businessId: BusinessId, range: DateRange): Promise<Result> {
  const waiting = await linesToCode(data, businessId, range);
  return waiting.length === 0 ? { status: "done", detail: "No statement line is waiting for a code.", es: "Ninguna línea del extracto espera categoría." } : { status: "open", detail: `${plural(waiting.length, "statement line is", "statement lines are")} waiting for a code.`, es: waiting.length === 1 ? "1 línea del extracto espera categoría." : `${waiting.length} líneas del extracto esperan categoría.` };
}

async function loansCheck(data: BankData, businessId: BusinessId, range: DateRange): Promise<Result> {
  const repayments = (await movementsInRange(data, businessId, range)).filter((movement) => movement.kind === "loan_repayment");
  if (repayments.length === 0 && (await data.bank.listLoans(businessId)).length === 0) return { status: "not_applicable", detail: "No loans.", es: "No hay préstamos." };
  let unsplit = 0;
  for (const movement of repayments) {
    const split = await loanSplitOf(data, businessId, movement.id);
    if (!split || split.capitalPence + split.interestPence !== Math.abs(penceOf(movement))) unsplit += 1;
  }
  return unsplit === 0 ? { status: "done", detail: "Every loan repayment is split into capital and interest.", es: "Todos los pagos de préstamos están repartidos entre capital e intereses." } : { status: "open", detail: `${plural(unsplit, "loan repayment is", "loan repayments are")} not split into capital and interest.`, es: unsplit === 1 ? "1 pago de préstamo sin repartir entre capital e intereses." : `${unsplit} pagos de préstamos sin repartir entre capital e intereses.` };
}

/** The four bank close checks for a year or a GST period. `data` is read when a check runs. */
export function createBankCloseChecks(data: DataSource): CloseCheck[] {
  const check = (key: string, run: (resolved: BankData, businessId: BusinessId, range: DateRange) => Promise<Result>): CloseCheck => ({
    key,
    run: async (businessId, range) => run(await data(), businessId, range),
  });
  return [check("bank_reconciled", reconciledCheck), check("bank_covered", coveredCheck), check("tray_empty", trayCheck), check("loans_split", loansCheck)];
}

/** One inbox item for statement lines to code and one for statement periods that do not tie. */
export function createBankInboxSource(data: DataSource): InboxSource {
  return {
    async list(businessId): Promise<InboxItem[]> {
      const resolved = await data();
      const items: InboxItem[] = [];
      const waiting = await linesToCode(resolved, businessId, { from: "0000-01-01", to: "9999-12-31" });
      if (waiting.length > 0) {
        items.push({
          id: "bank-lines-to-code", kind: "bank_lines_to_code", title: `${plural(waiting.length, "bank line needs", "bank lines need")} a category`,
          why: "These lines came from your bank statements and are not in your accounts yet.", ifSkipped: "Your profit and your tax figures leave them out until they are coded.",
          es: { title: waiting.length === 1 ? "1 línea del banco necesita categoría" : `${waiting.length} líneas del banco necesitan categoría`, why: "Vienen de tus extractos y aún no están en tus cuentas.", ifSkipped: "Tu beneficio y tus impuestos no las cuentan hasta que tengan categoría." },
          href: `/business/${businessId}/movements/import`, urgency: 2, dueDate: null,
        });
      }
      const periods = (await resolved.bank.listStatementPeriods(businessId)).filter((period) => !period.noActivity && period.status === "open");
      let off = 0;
      for (const period of periods) {
        const { ties } = await reconcile(resolved, businessId, period);
        if (!ties) off += 1;
      }
      if (off > 0) {
        items.push({
          id: "bank-periods-not-tied", kind: "bank_period_not_tied", title: `${plural(off, "statement does not", "statements do not")} match your records`,
          why: "The opening balance plus your lines does not equal the closing balance on the statement.", ifSkipped: "A missing or doubled line may be hiding in your figures.",
          es: { title: off === 1 ? "1 extracto no cuadra con lo que tienes anotado" : `${off} extractos no cuadran con lo que tienes anotado`, why: "El saldo inicial más tus líneas no da el saldo final del extracto.", ifSkipped: "Puede faltar una línea o estar dos veces en tus cifras." },
          href: `/business/${businessId}/bank`, urgency: 2, dueDate: null,
        });
      }
      return items;
    },
  };
}

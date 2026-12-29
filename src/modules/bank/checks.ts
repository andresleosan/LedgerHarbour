import type { BusinessId } from "../tenancy/types";
import type { Movement } from "../accounting/money-repository";
import type { CloseCheck, InboxItem, InboxSource } from "../registry/contract";
import { liveAllocations } from "./allocations";
import type { StatementReadingRepository } from "./reading-repository";
import { movementsInRange, penceOf, type BankData } from "./context";
import { loanSplitOf } from "./loans";
import { accountCoverage, reconcile, type DateRange } from "./statement-periods";

type Result = Awaited<ReturnType<CloseCheck["run"]>>;
type DataSource = () => Promise<BankData> | BankData;

/** What no invoice has taken yet of a line, in pence above zero: all of it, or the rest when somebody paid too much. */
export async function leftToPlace(data: BankData, businessId: BusinessId, movement: Movement): Promise<number> {
  const allocated = await liveAllocations(data.money, businessId, await data.bank.listAllocationsForMovement(businessId, movement.id));
  return Math.max(0, Math.abs(penceOf(movement)) - allocated.reduce((total, part) => total + Math.abs(part.amountPence), 0));
}

/** Statement lines in the range that still wait for a heading, an invoice or a kind, whole or for the rest of them. */
export async function linesToCode(data: BankData, businessId: BusinessId, range: DateRange): Promise<Movement[]> {
  const waiting = (await movementsInRange(data, businessId, range)).filter((movement) => movement.origin === "statement" && movement.headingId === null && (movement.kind ?? "ordinary") === "ordinary");
  // Asked for together: the menu's number waits for this on every page, and a month can bring hundreds of lines.
  const left = await Promise.all(waiting.map((movement) => leftToPlace(data, businessId, movement)));
  return waiting.filter((_, index) => left[index] > 0);
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

async function reconciledCheck(data: BankData, businessId: BusinessId, range: DateRange): Promise<Result> {
  const periods = (await data.bank.listStatementPeriods(businessId)).filter((period) => !period.noActivity && period.periodEnd >= range.from && period.periodStart <= range.to);
  if (periods.length === 0) return { status: "not_applicable", detail: "No bank statements in this range.", es: "No hay extractos en estas fechas." };
  const open = periods.filter((period) => period.status !== "reconciled");
  if (open.length === 0) return { status: "done", detail: "Every statement period is reconciled.", es: "Todos los extractos cuadran." };
  const results = await Promise.all(open.map((period) => reconcile(data, businessId, period)));
  // Without its balances nobody knows whether a statement matches: it is not said to be wrong.
  const unknown = results.filter((result) => result.differencePence === null).length;
  const notTied = results.filter((result) => !result.ties).length - unknown;
  if (notTied === 0 && unknown > 0) return { status: "open", fix: "add_balances", count: unknown, detail: `The balances of ${plural(unknown, "statement", "statements")} are missing.`, es: `Faltan los saldos de ${plural(unknown, "extracto", "extractos")}.` };
  // They add up: what is left is a person saying that they looked (markStatementPeriodReconciled).
  if (notTied === 0) return { status: "open", fix: "mark_reviewed", count: open.length, detail: `${plural(open.length, "statement adds", "statements add")} up and still ${open.length === 1 ? "has" : "have"} to be marked as checked.`, es: open.length === 1 ? "1 extracto cuadra y falta marcarlo como revisado." : `${open.length} extractos cuadran y falta marcarlos como revisados.` };
  return { status: "open", detail: `${plural(notTied, "statement period is", "statement periods are")} not reconciled.`, es: notTied === 1 ? "1 extracto sin cuadrar." : `${notTied} extractos sin cuadrar.` };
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
          href: `/business/${businessId}/movements/review`, urgency: 2, dueDate: null,
        });
      }
      const periods = (await resolved.bank.listStatementPeriods(businessId)).filter((period) => !period.noActivity && period.status === "open");
      let off = 0;
      let unknown = 0;
      for (const period of periods) {
        const { ties, differencePence } = await reconcile(resolved, businessId, period);
        if (differencePence === null) unknown += 1;
        else if (!ties) off += 1;
      }
      if (unknown > 0) {
        items.push({
          id: "bank-balances-missing", kind: "bank_balances_missing", title: `The balances of ${plural(unknown, "statement", "statements")} are missing`,
          why: "The file did not say what the account held at the start and at the end.", ifSkipped: "We cannot tell whether a line is missing, and the money you already had may not be counted.",
          es: { title: `Faltan los saldos de ${plural(unknown, "extracto", "extractos")}`, why: "El archivo no decía cuánto había en la cuenta al empezar y al terminar.", ifSkipped: "No podemos saber si falta una línea, y puede que no contemos el dinero que ya tenías." },
          href: `/business/${businessId}/bank`, urgency: 2, dueDate: null,
        });
      }
      if (off > 0) {
        items.push({
          id: "bank-periods-not-tied", kind: "bank_period_not_tied", title: `${plural(off, "statement does not", "statements do not")} match your records`,
          why: "The lines do not add up to the balance on the statement. One may be missing or repeated.", ifSkipped: "A missing or doubled line may be hiding in your figures.",
          es: { title: off === 1 ? "1 extracto no cuadra con lo que tienes anotado" : `${off} extractos no cuadran con lo que tienes anotado`, why: "Las líneas no suman el saldo del extracto. Puede faltar una o estar repetida.", ifSkipped: "Puede faltar una línea o estar dos veces en tus cifras." },
          href: `/business/${businessId}/bank`, urgency: 2, dueDate: null,
        });
      }
      return items;
    },
  };
}

/** A statement the reader finished and nobody confirmed: its lines are in no figure, and nothing else says that it waits. */
export function createStatementInboxSource(data: () => Promise<{ readings: Pick<StatementReadingRepository, "listReady"> }>): InboxSource {
  return {
    async list(businessId): Promise<InboxItem[]> {
      return (await (await data()).readings.listReady(businessId)).map(({ id, reading }) => {
        const bank = reading?.bankName?.trim() ?? "";
        return {
          id: `statement-to-confirm:${id}`, kind: "statement_to_confirm", title: bank ? `Statement from ${bank} to confirm` : "A bank statement to confirm",
          why: "It has been read. Look at it and import its lines.", ifSkipped: "Its lines are not in your accounts until you import them.",
          es: { title: bank ? `Extracto de ${bank} por confirmar` : "Un extracto del banco por confirmar", why: "Ya está leído. Míralo e importa sus líneas.", ifSkipped: "Sus líneas no están en tus cuentas hasta que las importes." },
          href: `/business/${businessId}/movements/import?reading=${encodeURIComponent(id)}`, urgency: 2 as const, dueDate: null,
        };
      });
    },
  };
}

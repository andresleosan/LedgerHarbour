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
  if (periods.length === 0) return { status: "not_applicable", detail: "No bank statements in this range." };
  const notTied = periods.filter((period) => period.status !== "reconciled").length;
  return notTied === 0 ? { status: "done", detail: "Every statement period is reconciled." } : { status: "open", detail: `${plural(notTied, "statement period is", "statement periods are")} not reconciled.` };
}

async function coveredCheck(data: BankData, businessId: BusinessId, range: DateRange): Promise<Result> {
  const banks = (await data.money.listAccounts(businessId)).filter((account) => account.kind === "bank" && account.isActive);
  if (banks.length === 0) return { status: "not_applicable", detail: "No bank accounts." };
  const uncovered: string[] = [];
  for (const account of banks) {
    const { gaps } = await accountCoverage(data, businessId, account.id, range);
    if (gaps.length > 0) uncovered.push(`${account.name}: ${gaps.map((gap) => (gap.from === gap.to ? gap.from : `${gap.from} to ${gap.to}`)).join(", ")}`);
  }
  return uncovered.length === 0 ? { status: "done", detail: "Every bank account is covered by statements or confirmed unused." } : { status: "open", detail: `No statement covers ${uncovered.join("; ")}.` };
}

async function trayCheck(data: BankData, businessId: BusinessId, range: DateRange): Promise<Result> {
  const waiting = await linesToCode(data, businessId, range);
  return waiting.length === 0 ? { status: "done", detail: "No statement line is waiting for a code." } : { status: "open", detail: `${plural(waiting.length, "statement line is", "statement lines are")} waiting for a code.` };
}

async function loansCheck(data: BankData, businessId: BusinessId, range: DateRange): Promise<Result> {
  const repayments = (await movementsInRange(data, businessId, range)).filter((movement) => movement.kind === "loan_repayment");
  if (repayments.length === 0 && (await data.bank.listLoans(businessId)).length === 0) return { status: "not_applicable", detail: "No loans." };
  let unsplit = 0;
  for (const movement of repayments) {
    const split = await loanSplitOf(data, businessId, movement.id);
    if (!split || split.capitalPence + split.interestPence !== Math.abs(penceOf(movement))) unsplit += 1;
  }
  return unsplit === 0 ? { status: "done", detail: "Every loan repayment is split into capital and interest." } : { status: "open", detail: `${plural(unsplit, "loan repayment is", "loan repayments are")} not split into capital and interest.` };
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
          href: `/business/${businessId}/bank`, urgency: 2, dueDate: null,
        });
      }
      return items;
    },
  };
}

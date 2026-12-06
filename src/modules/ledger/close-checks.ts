import { formatPence } from "../accounting/money";
import { summarizeYear } from "../accounting/year-summary";
import type { CloseCheck } from "../registry/contract";
import type { BusinessId } from "../tenancy/types";
import type { LedgerDeps } from "./ledger-deps";
import { ledgerGaps } from "./ledger-posting";
import { CONTROL, bankAccountKey } from "./standard-chart";

const pounds = (pence: number) => `£${formatPence(Math.abs(pence))}`;

/** What each money account holds on `date`, from the money module's own figures: the year's opening plus its movements to that day. */
export async function moneyAccountBalances(deps: LedgerDeps, businessId: BusinessId, date: string): Promise<Map<string, number>> {
  const years = await deps.money.listYears(businessId);
  const year = [...years].reverse().find((candidate) => candidate.startDate <= date);
  const balances = new Map<string, number>();
  if (!year) return balances;
  const openings = await deps.money.listOpenings(businessId, year.id);
  const movements = (await deps.money.listMovements(businessId, year.id)).filter((movement) => movement.movementDate <= date);
  const accounts = await deps.money.listAccounts(businessId);
  const summary = summarizeYear({ accounts: accounts.map((account) => ({ id: account.id, openingBalance: openings.get(account.id) ?? "0.00" })), movements });
  for (const row of summary.byAccount) balances.set(row.accountId, row.closingPence);
  return balances;
}

/** The two checks the ledger adds to a year or GST period close. */
export function createLedgerCloseChecks(resolve: () => Promise<LedgerDeps>): CloseCheck[] {
  return [
    {
      key: "suspense_nil",
      async run(businessId, range) {
        const deps = await resolve();
        const left = (await deps.ledger.balances(businessId, { to: range.to })).get(CONTROL.suspense) ?? 0;
        return left === 0
          ? { status: "done", detail: "Everything has a category." }
          : { status: "open", detail: `${pounds(left)} still has no category. Give each of those payments a category.` };
      },
    },
    {
      key: "ledger_in_step",
      async run(businessId, range) {
        const deps = await resolve();
        const problems: string[] = [];
        const gaps = await ledgerGaps(deps, businessId);
        if (gaps.movements > 0 || gaps.invoices > 0) {
          problems.push(`${gaps.movements} payment(s) and ${gaps.invoices} invoice(s) are not in the books yet. Run the books update to bring them in.`);
        }
        const expected = await moneyAccountBalances(deps, businessId, range.to);
        const ledger = await deps.ledger.balances(businessId, { to: range.to });
        for (const account of await deps.money.listAccounts(businessId)) {
          const held = expected.get(account.id) ?? 0;
          const recorded = ledger.get(bankAccountKey(account.id)) ?? 0;
          if (held !== recorded) problems.push(`${account.name}: the account shows ${held < 0 ? "-" : ""}${pounds(held)} but the books show ${recorded < 0 ? "-" : ""}${pounds(recorded)}.`);
        }
        return problems.length === 0
          ? { status: "done", detail: "The books match your bank and cash accounts." }
          : { status: "open", detail: problems.join(" ") };
      },
    },
  ];
}

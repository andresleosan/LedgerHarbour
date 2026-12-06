import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { createPersistenceContext } from "../../src/modules/persistence/repository-factory";
import { ledgerDepsFrom } from "../../src/modules/ledger/ledger-deps";
import { backfillLedger } from "../../src/modules/ledger/ledger-posting";
import type { BusinessId } from "../../src/modules/tenancy/types";

/**
 * Posts every existing movement and approved invoice of the named businesses into the ledger, through the same
 * rules as a live event. Repeatable: a second run writes nothing. Usage: `pnpm tsx scripts/db/backfill-ledger.ts <businessId>...`
 * with DATABASE_URL set; the counts printed are the only output.
 */
export async function runBackfill(businessIds: readonly string[], env: NodeJS.ProcessEnv = process.env): Promise<Array<{ businessId: string; posted: number; skipped: number }>> {
  if (businessIds.length === 0) throw new Error("Name at least one business id.");
  const context = createPersistenceContext({ mode: "postgres", databaseUrl: env.DATABASE_URL });
  try {
    const deps = ledgerDepsFrom(context);
    const results = [];
    for (const businessId of businessIds) results.push({ businessId, ...(await backfillLedger(businessId as BusinessId, deps)) });
    return results;
  } finally {
    await context.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runBackfill(process.argv.slice(2)).then((results) => {
    for (const result of results) console.log(`${result.businessId}: posted ${result.posted}, skipped ${result.skipped}`);
  }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Back-fill failed.");
    process.exitCode = 1;
  });
}

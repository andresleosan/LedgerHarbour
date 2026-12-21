import { readFile } from "node:fs/promises";

import { PGlite } from "@electric-sql/pglite";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";

import { schema } from "./schema";

export type TestDatabase = PgliteDatabase<typeof schema>;

export async function applyMigration(client: PGlite, migrationSql: string): Promise<void> {
  const sqlWithoutTransactionMarkers = migrationSql
    .replace(/^\s*BEGIN;\s*/i, "")
    .replace(/\s*COMMIT;\s*$/i, "");

  await client.transaction(async (transaction) => {
    await transaction.exec(sqlWithoutTransactionMarkers);
  });
}

export async function createTestDatabase(): Promise<{
  db: TestDatabase;
  execute: (sql: string) => Promise<unknown>;
  close: () => Promise<void>;
}> {
  const client = new PGlite();
  const db = drizzle(client, { schema });

  try {
    const migrationSql = await readFile(
      new URL("./migrations/0001_initial.sql", import.meta.url),
      "utf8",
    );
    await applyMigration(client, migrationSql);
    const platformMigration = await readFile(
      new URL("./migrations/0002_platform_control_plane.sql", import.meta.url),
      "utf8",
    );
    await applyMigration(client, platformMigration);
    const lifecycleMigration = await readFile(
      new URL("./migrations/0003_business_lifecycle.sql", import.meta.url),
      "utf8",
    );
    await applyMigration(client, lifecycleMigration);
    const membershipMigration = await readFile(
      new URL("./migrations/0004_membership_lifecycle.sql", import.meta.url),
      "utf8",
    );
    await applyMigration(client, membershipMigration);
    const projectsMigration = await readFile(
      new URL("./migrations/0005_projects.sql", import.meta.url),
      "utf8",
    );
    await applyMigration(client, projectsMigration);
    const businessRequestAuditMigration = await readFile(
      new URL("./migrations/0006_business_request_audit.sql", import.meta.url),
      "utf8",
    );
    await applyMigration(client, businessRequestAuditMigration);
    const rateLimitMigration = await readFile(
      new URL("./migrations/0007_rate_limit_windows.sql", import.meta.url),
      "utf8",
    );
    await applyMigration(client, rateLimitMigration);
    const accountHeadingsMigration = await readFile(
      new URL("./migrations/0008_account_headings.sql", import.meta.url),
      "utf8",
    );
    await applyMigration(client, accountHeadingsMigration);
    const businessTemplatesMigration = await readFile(
      new URL("./migrations/0009_business_templates.sql", import.meta.url),
      "utf8",
    );
    await applyMigration(client, businessTemplatesMigration);
    const moneyMovementsMigration = await readFile(
      new URL("./migrations/0010_money_movements.sql", import.meta.url),
      "utf8",
    );
    await applyMigration(client, moneyMovementsMigration);
    const invoiceCodingsMigration = await readFile(
      new URL("./migrations/0011_invoice_codings.sql", import.meta.url),
      "utf8",
    );
    await applyMigration(client, invoiceCodingsMigration);
    const invoicePaymentsMigration = await readFile(
      new URL("./migrations/0012_invoice_payments.sql", import.meta.url),
      "utf8",
    );
    await applyMigration(client, invoicePaymentsMigration);
    for (const file of [
      "0013_rules_profile",
      "0014_ledger",
      "0015_purchases",
      "0016_bank",
      "0017_sales",
      "0018_gst",
      "0019_year_end",
      "0020_payroll",
      "0021_filings",
      "0022_roles",
      "0023_member_invitations",
      "0024_idempotency_keys",
      "0025_money_account_sheet_optional",
      "0026_statement_readings",
      "0027_worker_jobs",
      "0028_worker_reader_signals",
    ]) {
      const migration = await readFile(new URL(`./migrations/${file}.sql`, import.meta.url), "utf8");
      await applyMigration(client, migration);
    }
  } catch (error) {
    await client.close();
    throw error;
  }

  return {
    db,
    execute: (sql: string) => client.exec(sql),
    close: () => client.close(),
  };
}

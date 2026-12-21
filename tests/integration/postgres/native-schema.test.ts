import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  applyAllMigrations,
  checkAllMigrations,
  applyWorkerReaderSignalsMigration,
  checkWorkerReaderSignalsMigration,
  rollbackWorkerReaderSignalsMigration,
  type MigrationConfig,
} from "../../../src/db/migration-runner";

const databaseUrl = process.env.TEST_DATABASE_URL?.trim();

function assertDisposableDatabaseUrl(value: string): void {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("TEST_DATABASE_URL must be a valid disposable PostgreSQL URL");
  }

  const isPostgres = parsed.protocol === "postgres:" || parsed.protocol === "postgresql:";
  const isLoopback = parsed.hostname === "127.0.0.1"
    || parsed.hostname === "localhost"
    || parsed.hostname === "[::1]";
  const databaseName = parsed.pathname.replace(/^\//, "");
  const isDisposableName = databaseName === "ledgerharbour_test"
    || databaseName.startsWith("ledgerharbour_lh009_");

  if (!isPostgres || !isLoopback || !isDisposableName) {
    throw new Error("Native PostgreSQL gate requires a loopback disposable test database");
  }
}

/** Compares names as sets: the SQL ORDER BY follows the server collation, which differs between PGlite and other PostgreSQL installs. */
const sorted = (names: string[]) => [...names].sort();

describe.skipIf(!databaseUrl)("native PostgreSQL migration gate", () => {
  const config: MigrationConfig = {
    databaseUrl: databaseUrl ?? "",
    allowStagingMigration: true,
  };
  let client: Client | undefined;
  let applied: Awaited<ReturnType<typeof applyAllMigrations>>;
  let checked: Awaited<ReturnType<typeof checkAllMigrations>>;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("TEST_DATABASE_URL is required");
    assertDisposableDatabaseUrl(databaseUrl);

    applied = await applyAllMigrations(config);
    checked = await checkAllMigrations(config);
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
  }, 30_000);

  afterAll(async () => {
    await client?.end();
  });

  it("applies and verifies the complete ordered migration sequence", () => {
    expect(Object.values(applied).map((migration) => migration.version)).toEqual([
      "0001_initial",
      "0002_platform_control_plane",
      "0003_business_lifecycle",
      "0004_membership_lifecycle",
      "0005_projects",
      "0006_business_request_audit",
      "0007_rate_limit_windows",
      "0008_account_headings",
      "0009_business_templates",
      "0010_money_movements",
      "0011_invoice_codings",
      "0012_invoice_payments",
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
    ]);
    expect(Object.values(applied).every((migration) => migration.applied)).toBe(true);
    expect(checked).toMatchObject({
      initial: { applied: true, requiredTableCount: 10, ledgerRecordPresent: true },
      platform: { applied: true, requiredTableCount: 2, ledgerRecordPresent: true },
      lifecycle: { applied: true, requiredTableCount: 6, ledgerRecordPresent: true },
      membershipLifecycle: { applied: true, requiredTableCount: 1, ledgerRecordPresent: true },
      projects: { applied: true, requiredTableCount: 2, ledgerRecordPresent: true },
      businessRequestAudit: { applied: true, ledgerRecordPresent: true },
      rateLimit: { applied: true, requiredTableCount: 1, ledgerRecordPresent: true },
      accountHeadings: { applied: true, requiredTableCount: 1, ledgerRecordPresent: true },
      businessTemplates: { applied: true, requiredTableCount: 1, ledgerRecordPresent: true },
      moneyMovements: { applied: true, requiredTableCount: 4, ledgerRecordPresent: true },
      invoiceCodings: { applied: true, requiredTableCount: 1, ledgerRecordPresent: true },
      invoicePayments: { applied: true, requiredTableCount: 6, ledgerRecordPresent: true },
      rulesProfile: { applied: true, requiredTableCount: 6, ledgerRecordPresent: true },
      ledger: { applied: true, requiredTableCount: 5, ledgerRecordPresent: true },
      purchases: { applied: true, requiredTableCount: 7, ledgerRecordPresent: true },
      bank: { applied: true, requiredTableCount: 7, ledgerRecordPresent: true },
      sales: { applied: true, requiredTableCount: 4, ledgerRecordPresent: true },
      gst: { applied: true, requiredTableCount: 1, ledgerRecordPresent: true },
      yearEnd: { applied: true, requiredTableCount: 4, ledgerRecordPresent: true },
      payroll: { applied: true, requiredTableCount: 4, ledgerRecordPresent: true },
      filings: { applied: true, requiredTableCount: 2, ledgerRecordPresent: true },
      roles: { applied: true, requiredTableCount: 2, ledgerRecordPresent: true },
      memberInvitations: { applied: true, requiredTableCount: 1, ledgerRecordPresent: true },
      idempotencyKeys: { applied: true, requiredTableCount: 5, ledgerRecordPresent: true },
    });
  });

  it("creates the canonical native tables, constraints, indexes, and triggers", async () => {
    if (!client) throw new Error("native PostgreSQL client is not initialized");

    const tables = await client.query<{ table_name: string }>(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `);
    expect(sorted(tables.rows.map((row) => row.table_name))).toEqual(sorted([
      "account_headings",
      "accounts",
      "allocations",
      "allowance_pools",
      "asset_events",
      "assets",
      "audit_events",
      "benefits_in_kind",
      "business_profiles",
      "business_templates",
      "businesses",
      "categories",
      "coding_rules",
      "contacts",
      "currencies",
      "distributions",
      "documents",
      "employees",
      "filing_packs",
      "financial_years",
      "gst_adjustments",
      "heading_account_map",
      "invoice_codings",
      "invoice_lines",
      "invoices",
      "jobs",
      "join_requests",
      "journal_entries",
      "journal_lines",
      "ledgerharbour_schema_migrations",
      "loans",
      "member_invitations",
      "memberships",
      "money_account_openings",
      "money_accounts",
      "movements",
      "obligation_periods",
      "obligations",
      "pay_lines",
      "pay_runs",
      "period_locks",
      "platform_audit_events",
      "platform_members",
      "profile_facts",
      "project_memberships",
      "projects",
      "rate_limit_windows",
      "reminders_sent",
      "rules",
      "sales_invoice_lines",
      "sales_invoices",
      "settlements",
      "statement_periods",
      "statement_readings",
      "takings",
      "users",
      "worker_jobs",
      "worker_readers",
      "year_end_answers",
    ]));

    const constraints = await client.query<{ conname: string }>(`
      SELECT conname
      FROM pg_constraint
      WHERE conname IN (
        'audit_events_user_actor_fk',
        'documents_uploader_business_fk',
        'invoices_business_document_fk',
        'jobs_requested_by_business_fk',
        'join_requests_reviewer_business_fk',
        'project_memberships_status_activity_consistency_check',
        'projects_status_activity_consistency_check'
      )
      ORDER BY conname
    `);
    expect(sorted(constraints.rows.map((row) => row.conname))).toEqual(sorted([
      "audit_events_user_actor_fk",
      "documents_uploader_business_fk",
      "invoices_business_document_fk",
      "jobs_requested_by_business_fk",
      "join_requests_reviewer_business_fk",
      "project_memberships_status_activity_consistency_check",
      "projects_status_activity_consistency_check",
    ]));

    const triggers = await client.query<{ trigger_name: string }>(`
      SELECT DISTINCT trigger_name
      FROM information_schema.triggers
      WHERE trigger_schema = 'public'
        AND trigger_name IN (
          'audit_events_append_only',
          'documents_uploader_active_membership',
          'memberships_exactly_one_active_owner',
          'platform_audit_events_append_only'
        )
      ORDER BY trigger_name
    `);
    expect(sorted(triggers.rows.map((row) => row.trigger_name))).toEqual(sorted([
      "audit_events_append_only",
      "documents_uploader_active_membership",
      "memberships_exactly_one_active_owner",
      "platform_audit_events_append_only",
    ]));

    const indexes = await client.query<{ indexname: string }>(`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND indexname IN (
          'memberships_one_active_owner_per_business',
          'documents_business_checksum_unique',
          'jobs_business_document_type_unique',
          'project_memberships_project_user_unique',
          'projects_business_normalized_name_unique',
          'rate_limit_windows_window_started_at_idx'
        )
      ORDER BY indexname
    `);
    expect(sorted(indexes.rows.map((row) => row.indexname))).toEqual(sorted([
      "documents_business_checksum_unique",
      "jobs_business_document_type_unique",
      "memberships_one_active_owner_per_business",
      "project_memberships_project_user_unique",
      "projects_business_normalized_name_unique",
      "rate_limit_windows_window_started_at_idx",
    ]));
  }, 30_000);

  it("rolls back and reapplies the latest migration with ledger parity", async () => {
    // 0028 is the latest migration; 0027, 0026, 0025, 0024, 0023 and 0022 follow it (0022 only adds enum values, so it has no real rollback).
    await expect(rollbackWorkerReaderSignalsMigration(config)).resolves.toEqual({
      version: "0028_worker_reader_signals",
      applied: true,
    });
    await expect(checkWorkerReaderSignalsMigration(config)).resolves.toMatchObject({
      applied: false,
      ledgerRecordPresent: false,
    });
    await expect(applyWorkerReaderSignalsMigration(config)).resolves.toEqual({
      version: "0028_worker_reader_signals",
      applied: true,
    });
    await expect(checkWorkerReaderSignalsMigration(config)).resolves.toMatchObject({
      applied: true,
      ledgerRecordPresent: true,
    });
  }, 30_000);

  it("enforces tenant boundaries and append-only audit behavior", async () => {
    if (!client) throw new Error("native PostgreSQL client is not initialized");

    await client.query("BEGIN");
    try {
      for (const suffix of ["a", "b"] as const) {
        await client.query(`
          INSERT INTO users (id, provider_id, email, normalized_email, display_name)
          VALUES ($1, $2, $3, $3, $4)
        `, [
          `native-user-${suffix}`,
          `native-provider-${suffix}`,
          `native-${suffix}@example.test`,
          `Native ${suffix.toUpperCase()}`,
        ]);
        await client.query(`
          INSERT INTO businesses (id, name, normalized_search_name, created_by, status, is_active)
          VALUES ($1, $2, $3, $4, 'active', true)
        `, [
          `native-business-${suffix}`,
          `Native Business ${suffix.toUpperCase()}`,
          `native business ${suffix}`,
          `native-user-${suffix}`,
        ]);
        await client.query(`
          INSERT INTO memberships (id, user_id, business_id, role, is_active, status)
          VALUES ($1, $2, $3, 'owner_admin', true, 'active')
        `, [
          `native-membership-${suffix}`,
          `native-user-${suffix}`,
          `native-business-${suffix}`,
        ]);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }

    await expect(client.query(`
      INSERT INTO documents (
        id, business_id, uploader_id, private_object_key,
        original_file_name, original_mime_type, original_size_bytes
      ) VALUES (
        'native-cross-tenant-document', 'native-business-b', 'native-user-a',
        'native/cross-tenant', 'synthetic.pdf', 'application/pdf', 1
      )
    `)).rejects.toThrow();

    await client.query(`
      INSERT INTO audit_events (
        id, business_id, actor_type, actor_id, action, entity_type, entity_id
      ) VALUES (
        'native-audit-event', 'native-business-a', 'user', 'native-user-a',
        'business_requested', 'business', 'native-business-a'
      )
    `);
    await expect(client.query(`
      UPDATE audit_events SET entity_id = 'changed' WHERE id = 'native-audit-event'
    `)).rejects.toThrow(/append-only/i);
  }, 30_000);

  it("rolls back ordinary data changes without leaving a row behind", async () => {
    if (!client) throw new Error("native PostgreSQL client is not initialized");

    await client.query("BEGIN");
    try {
      await client.query(`
        INSERT INTO users (id, provider_id, email, normalized_email, display_name)
        VALUES ('native-rollback-user', 'native-rollback-provider', 'rollback@example.test', 'rollback@example.test', 'Rollback User')
      `);
      await client.query("ROLLBACK");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }

    const result = await client.query<{ count: string }>(`
      SELECT COUNT(*)::text AS count FROM users WHERE id = 'native-rollback-user'
    `);
    expect(result.rows).toEqual([{ count: "0" }]);
  }, 30_000);
});

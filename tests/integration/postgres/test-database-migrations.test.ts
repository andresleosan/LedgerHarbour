import { describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";

import { createTestDatabase } from "../../../src/db/test-database";
import {
  applyAccountHeadingsMigration,
  applyBusinessTemplatesMigration,
  applyBusinessLifecycleMigration,
  applyAllMigrations,
  checkInitialMigration,
  checkAllMigrations,
  applyInitialMigration,
  applyMembershipLifecycleMigration,
  applyProjectsMigration,
  applyPlatformControlPlaneMigration,
  checkMembershipLifecycleMigration,
  checkAccountHeadingsMigration,
  checkBusinessTemplatesMigration,
  checkProjectsMigration,
  rollbackAccountHeadingsMigration,
  rollbackBusinessTemplatesMigration,
  applyMoneyMovementsMigration,
  checkMoneyMovementsMigration,
  rollbackMoneyMovementsMigration,
  applyInvoiceCodingsMigration,
  checkInvoiceCodingsMigration,
  rollbackInvoiceCodingsMigration,
  applyInvoicePaymentsMigration,
  checkInvoicePaymentsMigration,
  applyBusinessRequestAuditMigration,
  applyRateLimitMigration,
  checkRulesProfileMigration,
  checkPurchasesMigration,
  checkBankMigration,
  rollbackInvoicePaymentsMigration,
  rollbackMembershipLifecycleMigration,
  rollbackProjectsMigration,
  applyRulesProfileMigration,
  rollbackRulesProfileMigration,
  applyLedgerMigration,
  rollbackLedgerMigration,
  applyPurchasesMigration,
  rollbackPurchasesMigration,
  applyBankMigration,
  rollbackBankMigration,
  applySalesMigration,
  rollbackSalesMigration,
  applyGstMigration,
  rollbackGstMigration,
  applyYearEndMigration,
  rollbackYearEndMigration,
  applyPayrollMigration,
  rollbackPayrollMigration,
  applyFilingsMigration,
  rollbackFilingsMigration,
  applyRolesMigration,
  rollbackRolesMigration,
  applyIdempotencyKeysMigration,
  applyMoneyAccountSheetOptionalMigration,
  rollbackMoneyAccountSheetOptionalMigration,
  applyStatementReadingsMigration,
  rollbackStatementReadingsMigration,
  applyWorkerJobsMigration,
  rollbackWorkerJobsMigration,
  applyWorkerReaderSignalsMigration,
  rollbackWorkerReaderSignalsMigration,
  applyMemberInvitationsMigration,
  rollbackIdempotencyKeysMigration,
  rollbackMemberInvitationsMigration,
  type MigrationClientFactory,
  type MigrationConfig,
} from "../../../src/db/migration-runner";

/**
 * 0013 to 0021, 0023 and 0024 hang off the tables of 0008 to 0012 (headings, money accounts, movements, invoices, codings),
 * so a test that rolls back one of those older migrations first rolls the later ones back, newest first.
 * 0022 only adds enum values: its rollback is a no-op and it stays applied. 0023 needs 0022, so it goes first, and 0024 (a client key column on five tables) goes before that.
 * 0025 (a money account's sheet becomes optional) and 0026 (statement readings and bank details) come next, 0027 (the local reader's job queue) follows, and 0028 (the reader's last signal and a proposal's answer) is the newest, so it goes first of all.
 */
async function rollbackLaterMigrations(config: MigrationConfig, clientFactory: MigrationClientFactory): Promise<void> {
  for (const rollback of [
    rollbackWorkerReaderSignalsMigration,
    rollbackWorkerJobsMigration,
    rollbackStatementReadingsMigration,
    rollbackMoneyAccountSheetOptionalMigration,
    rollbackIdempotencyKeysMigration,
    rollbackMemberInvitationsMigration,
    rollbackFilingsMigration,
    rollbackPayrollMigration,
    rollbackYearEndMigration,
    rollbackGstMigration,
    rollbackSalesMigration,
    rollbackBankMigration,
    rollbackPurchasesMigration,
    rollbackLedgerMigration,
    rollbackRulesProfileMigration,
  ]) {
    await expect(rollback(config, clientFactory)).resolves.toMatchObject({ applied: true });
  }
}

const LATER_VERSIONS = [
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
];
const EARLY_VERSIONS = [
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
];
const FORBIDDEN_NAME = /password|credential|onegov|government.?login/i;

describe("PGlite test database migrations", () => {
  it("applies platform control plane before business lifecycle", async () => {
    const { db, close } = await createTestDatabase();
    try {
      const tables = await db.execute<{ table_name: string }>(`
        SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name IN ('platform_members', 'platform_audit_events')
        ORDER BY table_name
      `);
      const columns = await db.execute<{ column_name: string }>(`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'businesses' AND column_name = 'status'
      `);
      expect(tables.rows.map((row) => row.table_name)).toEqual(["platform_audit_events", "platform_members"]);
      expect(columns.rows).toEqual([{ column_name: "status" }]);
    } finally {
      await close();
    }
  }, 30_000);

  it("applies, rolls back, and reapplies membership lifecycle 0004 through the runner", async () => {
    const client = new PGlite();
    const clientFactory: MigrationClientFactory = async () => ({
      query: async <Row = Record<string, unknown>>(text: string, values?: readonly unknown[]) => {
        if (!values && /^(BEGIN|COMMIT|ROLLBACK)\b/i.test(text.trim())) {
          await client.exec(text);
          return { rows: [] as Row[], rowCount: 0 };
        }
        const result = await client.query<Row>(text, values ? [...values] : undefined);
        return { rows: result.rows, rowCount: result.rows.length };
      },
      exec: (text: string) => client.exec(text),
      end: async () => undefined,
    });
    try {
      const config = { databaseUrl: "pglite://task4", allowStagingMigration: true as const };
      await applyInitialMigration(config, clientFactory);
      await expect(checkInitialMigration(config, clientFactory)).resolves.toMatchObject({ applied: true, ledgerRecordPresent: true });
      await applyPlatformControlPlaneMigration(config, clientFactory);
      await applyBusinessLifecycleMigration(config, clientFactory);
      const applied = await applyMembershipLifecycleMigration(config, clientFactory);
      expect(applied).toEqual({ version: "0004_membership_lifecycle", applied: true });

      const ledger = await client.query<{ version: string }>(`
        SELECT version FROM ledgerharbour_schema_migrations ORDER BY version
      `);
      expect(ledger.rows.map((row) => row.version)).toContain("0004_membership_lifecycle");

      const constraints = await client.query<{ conname: string }>(`
        SELECT conname FROM pg_constraint
        WHERE conname IN ('memberships_status_check', 'memberships_status_activity_consistency_check')
        ORDER BY conname
      `);
      expect(constraints.rows.map((row) => row.conname)).toEqual([
        "memberships_status_activity_consistency_check",
        "memberships_status_check",
      ]);

      const rollback = await rollbackMembershipLifecycleMigration(config, clientFactory);
      expect(rollback).toEqual({ version: "0004_membership_lifecycle", applied: true });
      await expect(checkMembershipLifecycleMigration(config, clientFactory)).resolves.toMatchObject({
        version: "0004_membership_lifecycle",
        applied: false,
        ledgerRecordPresent: false,
      });
      const column = await client.query(`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'memberships' AND column_name = 'status'
      `);
      expect(column.rows).toEqual([]);

      const reapplied = await applyMembershipLifecycleMigration(config, clientFactory);
      expect(reapplied).toEqual({ version: "0004_membership_lifecycle", applied: true });
      await expect(checkMembershipLifecycleMigration(config, clientFactory)).resolves.toMatchObject({
        version: "0004_membership_lifecycle",
        applied: true,
        ledgerRecordPresent: true,
      });
    } finally {
      await client.close();
    }
  }, 30_000);

  it("applies, rolls back, and reapplies projects 0005 after membership lifecycle", async () => {
    const client = new PGlite();
    const clientFactory: MigrationClientFactory = async () => ({
      query: async <Row = Record<string, unknown>>(text: string, values?: readonly unknown[]) => {
        if (!values && /^(BEGIN|COMMIT|ROLLBACK)\b/i.test(text.trim())) {
          await client.exec(text);
          return { rows: [] as Row[], rowCount: 0 };
        }
        const result = await client.query<Row>(text, values ? [...values] : undefined);
        return { rows: result.rows, rowCount: result.rows.length };
      },
      exec: (text: string) => client.exec(text),
      end: async () => undefined,
    });
    try {
      const config = { databaseUrl: "pglite://task5", allowStagingMigration: true as const };
      await applyInitialMigration(config, clientFactory);
      await applyPlatformControlPlaneMigration(config, clientFactory);
      await applyBusinessLifecycleMigration(config, clientFactory);
      await applyMembershipLifecycleMigration(config, clientFactory);
      await expect(applyProjectsMigration(config, clientFactory)).resolves.toEqual({ version: "0005_projects", applied: true });
      await expect(checkProjectsMigration(config, clientFactory)).resolves.toMatchObject({ applied: true, requiredTableCount: 2, ledgerRecordPresent: true });
      await expect(rollbackProjectsMigration(config, clientFactory)).resolves.toEqual({ version: "0005_projects", applied: true });
      await expect(checkProjectsMigration(config, clientFactory)).resolves.toMatchObject({ applied: false, requiredTableCount: 0, ledgerRecordPresent: false });
      await expect(applyProjectsMigration(config, clientFactory)).resolves.toEqual({ version: "0005_projects", applied: true });
      await expect(checkProjectsMigration(config, clientFactory)).resolves.toMatchObject({ applied: true, requiredTableCount: 2, ledgerRecordPresent: true });
    } finally {
      await client.close();
    }
  }, 30_000);

  it("runs and checks the canonical migration sequence", async () => {
    const client = new PGlite();
    const clientFactory: MigrationClientFactory = async () => ({
      query: async <Row = Record<string, unknown>>(text: string, values?: readonly unknown[]) => {
        if (!values && /^(BEGIN|COMMIT|ROLLBACK)\b/i.test(text.trim())) {
          await client.exec(text);
          return { rows: [] as Row[], rowCount: 0 };
        }
        const result = await client.query<Row>(text, values ? [...values] : undefined);
        return { rows: result.rows, rowCount: result.rows.length };
      },
      exec: (text: string) => client.exec(text),
      end: async () => undefined,
    });
    try {
      const config = { databaseUrl: "pglite://task5-canonical", allowStagingMigration: true as const };
      const applied = await applyAllMigrations(config, clientFactory);
      expect(Object.values(applied).map((result) => result.version)).toEqual([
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
        ...LATER_VERSIONS,
      ]);
      await expect(checkAllMigrations(config, clientFactory)).resolves.toMatchObject({
        projects: { applied: true, requiredTableCount: 2, ledgerRecordPresent: true },
      });
    } finally {
      await client.close();
    }
  }, 30_000);

  it("applies, rolls back exactly, and reapplies account headings 0008", async () => {
    const client = new PGlite();
    const clientFactory: MigrationClientFactory = async () => ({
      query: async <Row = Record<string, unknown>>(text: string, values?: readonly unknown[]) => {
        if (!values && /^(BEGIN|COMMIT|ROLLBACK)\b/i.test(text.trim())) {
          await client.exec(text);
          return { rows: [] as Row[], rowCount: 0 };
        }
        const result = await client.query<Row>(text, values ? [...values] : undefined);
        return { rows: result.rows, rowCount: result.rows.length };
      },
      exec: (text: string) => client.exec(text),
      end: async () => undefined,
    });
    const schemaObjects = async () => {
      const relations = await client.query<{ name: string }>(`
        SELECT relname AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace
        UNION
        SELECT conname AS name FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype <> 'n'
        ORDER BY name
      `);
      return relations.rows.map((row) => row.name);
    };
    const ledger = async () => (await client.query<{ version: string }>("SELECT version FROM ledgerharbour_schema_migrations ORDER BY version")).rows.map((row) => row.version);
    try {
      const config = { databaseUrl: "pglite://lh014", allowStagingMigration: true as const };
      await applyAllMigrations(config, clientFactory);
      await rollbackLaterMigrations(config, clientFactory);
      // 0010 movements and 0011 invoice codings reference account_headings, and 0012 invoice payments
      // references money_accounts, so the later migrations are rolled back first.
      await rollbackInvoicePaymentsMigration(config, clientFactory);
      await rollbackInvoiceCodingsMigration(config, clientFactory);
      await rollbackMoneyMovementsMigration(config, clientFactory);
      const withHeadings = await schemaObjects();
      await expect(checkAccountHeadingsMigration(config, clientFactory)).resolves.toMatchObject({ applied: true, requiredTableCount: 1, ledgerRecordPresent: true });

      await expect(rollbackAccountHeadingsMigration(config, clientFactory)).resolves.toEqual({ version: "0008_account_headings", applied: true });
      const withoutHeadings = await schemaObjects();
      expect(withHeadings.filter((name) => !withoutHeadings.includes(name))).toEqual([
        "account_headings",
        "account_headings_blocked_inactive_check",
        "account_headings_blocked_reason_check",
        "account_headings_business_id_fkey",
        "account_headings_business_id_unique",
        "account_headings_business_position_unique",
        "account_headings_business_sort_order_idx",
        "account_headings_display_name_check",
        "account_headings_heading_group_check",
        "account_headings_pkey",
        "account_headings_position_check",
        "account_headings_value_type_check",
      ]);
      expect(withoutHeadings.every((name) => withHeadings.includes(name))).toBe(true);
      expect(await ledger()).not.toContain("0008_account_headings");
      expect(await ledger()).toContain("0007_rate_limit_windows");
      await expect(checkAccountHeadingsMigration(config, clientFactory)).resolves.toMatchObject({ applied: false, requiredTableCount: 0, ledgerRecordPresent: false });

      await expect(applyAccountHeadingsMigration(config, clientFactory)).resolves.toEqual({ version: "0008_account_headings", applied: true });
      expect(await schemaObjects()).toEqual(withHeadings);
    } finally {
      await client.close();
    }
  }, 30_000);
  it("applies, rolls back exactly, and reapplies business templates 0009", async () => {
    const client = new PGlite();
    const clientFactory: MigrationClientFactory = async () => ({
      query: async <Row = Record<string, unknown>>(text: string, values?: readonly unknown[]) => {
        if (!values && /^(BEGIN|COMMIT|ROLLBACK)\b/i.test(text.trim())) {
          await client.exec(text);
          return { rows: [] as Row[], rowCount: 0 };
        }
        const result = await client.query<Row>(text, values ? [...values] : undefined);
        return { rows: result.rows, rowCount: result.rows.length };
      },
      exec: (text: string) => client.exec(text),
      end: async () => undefined,
    });
    const schemaObjects = async () => {
      const relations = await client.query<{ name: string }>(`
        SELECT relname AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace
        UNION
        SELECT conname AS name FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype <> 'n'
        ORDER BY name
      `);
      return relations.rows.map((row) => row.name);
    };
    const ledger = async () => (await client.query<{ version: string }>("SELECT version FROM ledgerharbour_schema_migrations ORDER BY version")).rows.map((row) => row.version);
    try {
      const config = { databaseUrl: "pglite://lh014b", allowStagingMigration: true as const };
      await applyAllMigrations(config, clientFactory);
      const withTemplates = await schemaObjects();
      await expect(checkBusinessTemplatesMigration(config, clientFactory)).resolves.toMatchObject({ applied: true, requiredTableCount: 1, ledgerRecordPresent: true });

      await expect(rollbackBusinessTemplatesMigration(config, clientFactory)).resolves.toEqual({ version: "0009_business_templates", applied: true });
      const withoutTemplates = await schemaObjects();
      expect(withTemplates.filter((name) => !withoutTemplates.includes(name))).toEqual([
        "business_templates",
        "business_templates_business_id_fkey",
        "business_templates_business_id_unique",
        "business_templates_business_unique",
        "business_templates_checksum_check",
        "business_templates_file_name_check",
        "business_templates_pkey",
        "business_templates_size_check",
        "business_templates_uploader_business_fk",
      ]);
      expect(withoutTemplates.every((name) => withTemplates.includes(name))).toBe(true);
      expect(await ledger()).not.toContain("0009_business_templates");
      expect(await ledger()).toContain("0008_account_headings");
      await expect(checkBusinessTemplatesMigration(config, clientFactory)).resolves.toMatchObject({ applied: false, requiredTableCount: 0, ledgerRecordPresent: false });

      await expect(applyBusinessTemplatesMigration(config, clientFactory)).resolves.toEqual({ version: "0009_business_templates", applied: true });
      expect(await schemaObjects()).toEqual(withTemplates);
    } finally {
      await client.close();
    }
  }, 30_000);

  it("applies, rolls back exactly, and reapplies money movements 0010", async () => {
    const client = new PGlite();
    const clientFactory: MigrationClientFactory = async () => ({
      query: async <Row = Record<string, unknown>>(text: string, values?: readonly unknown[]) => {
        if (!values && /^(BEGIN|COMMIT|ROLLBACK)\b/i.test(text.trim())) {
          await client.exec(text);
          return { rows: [] as Row[], rowCount: 0 };
        }
        const result = await client.query<Row>(text, values ? [...values] : undefined);
        return { rows: result.rows, rowCount: result.rows.length };
      },
      exec: (text: string) => client.exec(text),
      end: async () => undefined,
    });
    const schemaObjects = async () => {
      const relations = await client.query<{ name: string }>(`
        SELECT relname AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace
        UNION
        SELECT conname AS name FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype <> 'n'
        ORDER BY name
      `);
      return relations.rows.map((row) => row.name);
    };
    const ledger = async () => (await client.query<{ version: string }>("SELECT version FROM ledgerharbour_schema_migrations ORDER BY version")).rows.map((row) => row.version);
    try {
      const config = { databaseUrl: "pglite://lh015", allowStagingMigration: true as const };
      await applyAllMigrations(config, clientFactory);
      await expect(checkAllMigrations(config, clientFactory)).resolves.toMatchObject({ moneyMovements: { version: "0010_money_movements", applied: true } });
      await rollbackLaterMigrations(config, clientFactory);
      // 0012 invoice payments references money_accounts, so it is rolled back first.
      await rollbackInvoicePaymentsMigration(config, clientFactory);
      const withMoney = await schemaObjects();
      await expect(checkMoneyMovementsMigration(config, clientFactory)).resolves.toMatchObject({ applied: true, requiredTableCount: 4, ledgerRecordPresent: true });

      await expect(rollbackMoneyMovementsMigration(config, clientFactory)).resolves.toEqual({ version: "0010_money_movements", applied: true });
      const withoutMoney = await schemaObjects();
      expect(withMoney.filter((name) => !withoutMoney.includes(name))).toEqual([
        "financial_years",
        "financial_years_business_id_fkey",
        "financial_years_business_id_unique",
        "financial_years_business_start_unique",
        "financial_years_dates_check",
        "financial_years_one_open_per_business",
        "financial_years_pkey",
        "financial_years_status_check",
        "money_account_openings",
        "money_account_openings_account_fk",
        "money_account_openings_pkey",
        "money_account_openings_year_fk",
        "money_accounts",
        "money_accounts_active_name_unique",
        "money_accounts_active_sheet_unique",
        "money_accounts_business_id_fkey",
        "money_accounts_business_id_unique",
        "money_accounts_kind_check",
        "money_accounts_name_check",
        "money_accounts_pkey",
        "money_accounts_sheet_name_check",
        "movements",
        "movements_account_fk",
        "movements_amount_check",
        "movements_business_id_fkey",
        "movements_created_seq_seq",
        "movements_creator_business_fk",
        "movements_heading_check",
        "movements_heading_fk",
        "movements_listing_idx",
        "movements_narrative_check",
        "movements_origin_check",
        "movements_pkey",
        "movements_source_invoice_check",
        "movements_source_invoice_fk",
        "movements_source_invoice_idx",
        "movements_year_fk",
      ]);
      expect(withoutMoney.every((name) => withMoney.includes(name))).toBe(true);
      expect(await ledger()).not.toContain("0010_money_movements");
      expect(await ledger()).toContain("0009_business_templates");
      await expect(checkMoneyMovementsMigration(config, clientFactory)).resolves.toMatchObject({ applied: false, requiredTableCount: 0, ledgerRecordPresent: false });
      await expect(checkAllMigrations(config, clientFactory)).rejects.toThrow("money movements migration");

      await expect(applyMoneyMovementsMigration(config, clientFactory)).resolves.toEqual({ version: "0010_money_movements", applied: true });
      await expect(applyMoneyMovementsMigration(config, clientFactory)).resolves.toEqual({ version: "0010_money_movements", applied: false });
      expect(await schemaObjects()).toEqual(withMoney);
    } finally {
      await client.close();
    }
  }, 30_000);

  it("applies, rolls back exactly, and reapplies invoice codings 0011", async () => {
    const client = new PGlite();
    const clientFactory: MigrationClientFactory = async () => ({
      query: async <Row = Record<string, unknown>>(text: string, values?: readonly unknown[]) => {
        if (!values && /^(BEGIN|COMMIT|ROLLBACK)\b/i.test(text.trim())) {
          await client.exec(text);
          return { rows: [] as Row[], rowCount: 0 };
        }
        const result = await client.query<Row>(text, values ? [...values] : undefined);
        return { rows: result.rows, rowCount: result.rows.length };
      },
      exec: (text: string) => client.exec(text),
      end: async () => undefined,
    });
    const schemaObjects = async () => {
      const relations = await client.query<{ name: string }>(`
        SELECT relname AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace
        UNION
        SELECT conname AS name FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype <> 'n'
        ORDER BY name
      `);
      return relations.rows.map((row) => row.name);
    };
    const ledger = async () => (await client.query<{ version: string }>("SELECT version FROM ledgerharbour_schema_migrations ORDER BY version")).rows.map((row) => row.version);
    try {
      const config = { databaseUrl: "pglite://lh020", allowStagingMigration: true as const };
      await applyAllMigrations(config, clientFactory);
      await expect(checkAllMigrations(config, clientFactory)).resolves.toMatchObject({ invoiceCodings: { version: "0011_invoice_codings", applied: true } });
      await rollbackLaterMigrations(config, clientFactory);
      // 0012 needs 0011 and references money_accounts, which this test rolls back too.
      await rollbackInvoicePaymentsMigration(config, clientFactory);
      const withCodings = await schemaObjects();
      await expect(checkInvoiceCodingsMigration(config, clientFactory)).resolves.toMatchObject({ applied: true, requiredTableCount: 1, ledgerRecordPresent: true });

      await expect(rollbackInvoiceCodingsMigration(config, clientFactory)).resolves.toEqual({ version: "0011_invoice_codings", applied: true });
      const withoutCodings = await schemaObjects();
      expect(withCodings.filter((name) => !withoutCodings.includes(name))).toEqual([
        "invoice_codings",
        "invoice_codings_amount_check",
        "invoice_codings_business_id_fkey",
        "invoice_codings_business_invoice_idx",
        "invoice_codings_heading_fk",
        "invoice_codings_invoice_fk",
        "invoice_codings_invoice_heading_unique",
        "invoice_codings_invoice_sort_unique",
        "invoice_codings_pkey",
      ]);
      expect(withoutCodings.every((name) => withCodings.includes(name))).toBe(true);
      expect(await ledger()).not.toContain("0011_invoice_codings");
      expect(await ledger()).toContain("0010_money_movements");
      await expect(checkInvoiceCodingsMigration(config, clientFactory)).resolves.toMatchObject({ applied: false, requiredTableCount: 0, ledgerRecordPresent: false });
      await expect(checkAllMigrations(config, clientFactory)).rejects.toThrow("invoice codings migration");

      await expect(rollbackMoneyMovementsMigration(config, clientFactory)).resolves.toMatchObject({ applied: true });
      await expect(applyInvoiceCodingsMigration(config, clientFactory)).rejects.toThrow("Money movements migration must be applied before invoice codings migration");
      await expect(applyMoneyMovementsMigration(config, clientFactory)).resolves.toMatchObject({ applied: true });

      await expect(applyInvoiceCodingsMigration(config, clientFactory)).resolves.toEqual({ version: "0011_invoice_codings", applied: true });
      await expect(applyInvoiceCodingsMigration(config, clientFactory)).resolves.toEqual({ version: "0011_invoice_codings", applied: false });
      expect(await schemaObjects()).toEqual(withCodings);
    } finally {
      await client.close();
    }
  }, 30_000);
  it("applies, rolls back exactly, and reapplies invoice payments 0012", async () => {
    const client = new PGlite();
    const clientFactory: MigrationClientFactory = async () => ({
      query: async <Row = Record<string, unknown>>(text: string, values?: readonly unknown[]) => {
        if (!values && /^(BEGIN|COMMIT|ROLLBACK)\b/i.test(text.trim())) {
          await client.exec(text);
          return { rows: [] as Row[], rowCount: 0 };
        }
        const result = await client.query<Row>(text, values ? [...values] : undefined);
        return { rows: result.rows, rowCount: result.rows.length };
      },
      exec: (text: string) => client.exec(text),
      end: async () => undefined,
    });
    const schemaObjects = async () => {
      const relations = await client.query<{ name: string }>(`
        SELECT relname AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace
        UNION
        SELECT conname AS name FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype <> 'n'
        UNION
        SELECT 'invoices.' || column_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'invoices'
        ORDER BY name
      `);
      return relations.rows.map((row) => row.name);
    };
    const ledger = async () => (await client.query<{ version: string }>("SELECT version FROM ledgerharbour_schema_migrations ORDER BY version")).rows.map((row) => row.version);
    try {
      const config = { databaseUrl: "pglite://lh021", allowStagingMigration: true as const };
      await applyAllMigrations(config, clientFactory);
      await expect(checkAllMigrations(config, clientFactory)).resolves.toMatchObject({ invoicePayments: { version: "0012_invoice_payments", applied: true } });
      await rollbackLaterMigrations(config, clientFactory);
      const withPayments = await schemaObjects();
      await expect(checkInvoicePaymentsMigration(config, clientFactory)).resolves.toMatchObject({ applied: true, requiredTableCount: 6, ledgerRecordPresent: true });

      await expect(rollbackInvoicePaymentsMigration(config, clientFactory)).resolves.toEqual({ version: "0012_invoice_payments", applied: true });
      const withoutPayments = await schemaObjects();
      expect(withPayments.filter((name) => !withoutPayments.includes(name))).toEqual([
        "invoices.amount_debited",
        "invoices.kind",
        "invoices.paid_account_id",
        "invoices.paid_on",
        "invoices.payment_status",
        "invoices.voided_at",
        "invoices_amount_debited_check",
        "invoices_kind_check",
        "invoices_paid_account_fk",
        "invoices_payment_details_check",
        "invoices_payment_status_check",
      ]);
      expect(withoutPayments.every((name) => withPayments.includes(name))).toBe(true);
      expect(await ledger()).not.toContain("0012_invoice_payments");
      expect(await ledger()).toContain("0011_invoice_codings");
      await expect(checkInvoicePaymentsMigration(config, clientFactory)).resolves.toMatchObject({ applied: false, requiredTableCount: 0, ledgerRecordPresent: false });
      await expect(checkAllMigrations(config, clientFactory)).rejects.toThrow("invoice payments migration");

      await expect(rollbackInvoiceCodingsMigration(config, clientFactory)).resolves.toMatchObject({ applied: true });
      await expect(applyInvoicePaymentsMigration(config, clientFactory)).rejects.toThrow("Invoice codings migration must be applied before invoice payments migration");
      await expect(applyInvoiceCodingsMigration(config, clientFactory)).resolves.toMatchObject({ applied: true });

      await expect(applyInvoicePaymentsMigration(config, clientFactory)).resolves.toEqual({ version: "0012_invoice_payments", applied: true });
      await expect(applyInvoicePaymentsMigration(config, clientFactory)).resolves.toEqual({ version: "0012_invoice_payments", applied: false });
      expect(await schemaObjects()).toEqual(withPayments);
    } finally {
      await client.close();
    }
  }, 30_000);

  it("applies 0013 to 0028 after 0012, rolls back 0028 to 0023 and 0021 to 0013 in reverse, and reapplies", async () => {
    const client = new PGlite();
    const clientFactory: MigrationClientFactory = async () => ({
      query: async <Row = Record<string, unknown>>(text: string, values?: readonly unknown[]) => {
        if (!values && /^(BEGIN|COMMIT|ROLLBACK)\b/i.test(text.trim())) {
          await client.exec(text);
          return { rows: [] as Row[], rowCount: 0 };
        }
        const result = await client.query<Row>(text, values ? [...values] : undefined);
        return { rows: result.rows, rowCount: result.rows.length };
      },
      exec: (text: string) => client.exec(text),
      end: async () => undefined,
    });
    // Relations, constraints and the columns that 0015 and 0016 add to older tables. Enum labels are checked apart: they cannot be removed.
    const schemaObjects = async () => {
      const relations = await client.query<{ name: string }>(`
        SELECT relname AS name FROM pg_class WHERE relnamespace = 'public'::regnamespace
        UNION
        SELECT conname AS name FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype <> 'n'
        UNION
        SELECT table_name || '.' || column_name AS name FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name IN ('invoices', 'invoice_codings', 'movements', 'journal_lines')
        ORDER BY name
      `);
      return relations.rows.map((row) => row.name);
    };
    const ledger = async () => (await client.query<{ version: string }>("SELECT version FROM ledgerharbour_schema_migrations ORDER BY version")).rows.map((row) => row.version);
    const sheetNullable = async () => (await client.query<{ is_nullable: string }>(
      "SELECT is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'money_accounts' AND column_name = 'sheet_name'",
    )).rows[0]?.is_nullable;
    const roleLabels = async () => (await client.query<{ label: string }>(`
      SELECT e.enumlabel AS label FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'membership_role' ORDER BY e.enumsortorder
    `)).rows.map((row) => row.label);
    try {
      const config = { databaseUrl: "pglite://lh-ss0", allowStagingMigration: true as const };
      await applyInitialMigration(config, clientFactory);
      await applyPlatformControlPlaneMigration(config, clientFactory);
      await applyBusinessLifecycleMigration(config, clientFactory);
      await applyMembershipLifecycleMigration(config, clientFactory);
      await applyProjectsMigration(config, clientFactory);
      await applyBusinessRequestAuditMigration(config, clientFactory);
      await applyRateLimitMigration(config, clientFactory);
      await applyAccountHeadingsMigration(config, clientFactory);
      await applyBusinessTemplatesMigration(config, clientFactory);
      await applyMoneyMovementsMigration(config, clientFactory);
      await applyInvoiceCodingsMigration(config, clientFactory);
      await applyInvoicePaymentsMigration(config, clientFactory);
      const through0012 = await schemaObjects();
      expect(await ledger()).toEqual(EARLY_VERSIONS);
      expect(await roleLabels()).toEqual(["owner_admin", "general_admin", "administrator"]);

      // Each migration needs the previous one first.
      await expect(applyLedgerMigration(config, clientFactory)).rejects.toThrow("Rules profile migration must be applied before ledger migration");
      // A schema object without its ledger record is refused rather than overwritten.
      await client.exec("CREATE TABLE rules (name text)");
      await expect(applyRulesProfileMigration(config, clientFactory)).rejects.toThrow("Database has rules profile schema objects without a migration record");
      await client.exec("DROP TABLE rules");
      await expect(checkAllMigrations(config, clientFactory)).rejects.toThrow("rules profile migration");

      const steps = [
        ["0013_rules_profile", applyRulesProfileMigration, 6],
        ["0014_ledger", applyLedgerMigration, 5],
        ["0015_purchases", applyPurchasesMigration, 7],
        ["0016_bank", applyBankMigration, 7],
        ["0017_sales", applySalesMigration, 4],
        ["0018_gst", applyGstMigration, 1],
        ["0019_year_end", applyYearEndMigration, 4],
        ["0020_payroll", applyPayrollMigration, 4],
        ["0021_filings", applyFilingsMigration, 2],
      ] as const;
      for (const [version, apply] of steps) {
        await expect(apply(config, clientFactory)).resolves.toEqual({ version, applied: true });
        await expect(apply(config, clientFactory)).resolves.toEqual({ version, applied: false });
      }
      await expect(applyRolesMigration(config, clientFactory)).resolves.toEqual({ version: "0022_roles", applied: true });
      await expect(applyRolesMigration(config, clientFactory)).resolves.toEqual({ version: "0022_roles", applied: false });
      expect(await roleLabels()).toEqual(["owner_admin", "general_admin", "administrator", "accountant", "viewer"]);
      await expect(applyMemberInvitationsMigration(config, clientFactory)).resolves.toEqual({ version: "0023_member_invitations", applied: true });
      await expect(applyMemberInvitationsMigration(config, clientFactory)).resolves.toEqual({ version: "0023_member_invitations", applied: false });
      await expect(applyIdempotencyKeysMigration(config, clientFactory)).resolves.toEqual({ version: "0024_idempotency_keys", applied: true });
      await expect(applyIdempotencyKeysMigration(config, clientFactory)).resolves.toEqual({ version: "0024_idempotency_keys", applied: false });
      expect(await sheetNullable()).toBe("NO");
      await expect(applyMoneyAccountSheetOptionalMigration(config, clientFactory)).resolves.toEqual({ version: "0025_money_account_sheet_optional", applied: true });
      await expect(applyMoneyAccountSheetOptionalMigration(config, clientFactory)).resolves.toEqual({ version: "0025_money_account_sheet_optional", applied: false });
      expect(await sheetNullable()).toBe("YES");
      await expect(applyStatementReadingsMigration(config, clientFactory)).resolves.toEqual({ version: "0026_statement_readings", applied: true });
      await expect(applyStatementReadingsMigration(config, clientFactory)).resolves.toEqual({ version: "0026_statement_readings", applied: false });
      await expect(applyWorkerJobsMigration(config, clientFactory)).resolves.toEqual({ version: "0027_worker_jobs", applied: true });
      await expect(applyWorkerJobsMigration(config, clientFactory)).resolves.toEqual({ version: "0027_worker_jobs", applied: false });
      await expect(applyWorkerReaderSignalsMigration(config, clientFactory)).resolves.toEqual({ version: "0028_worker_reader_signals", applied: true });
      await expect(applyWorkerReaderSignalsMigration(config, clientFactory)).resolves.toEqual({ version: "0028_worker_reader_signals", applied: false });

      const allVersions = await ledger();
      expect(allVersions).toEqual([...EARLY_VERSIONS, ...LATER_VERSIONS]);
      const withAll = await schemaObjects();
      const checkedAll = await checkAllMigrations(config, clientFactory);
      expect(checkedAll).toMatchObject({
        rulesProfile: { version: "0013_rules_profile", applied: true, requiredTableCount: 6, ledgerRecordPresent: true },
        ledger: { version: "0014_ledger", applied: true, requiredTableCount: 5, ledgerRecordPresent: true },
        purchases: { version: "0015_purchases", applied: true, requiredTableCount: 7, ledgerRecordPresent: true },
        bank: { version: "0016_bank", applied: true, requiredTableCount: 7, ledgerRecordPresent: true },
        sales: { version: "0017_sales", applied: true, requiredTableCount: 4, ledgerRecordPresent: true },
        gst: { version: "0018_gst", applied: true, requiredTableCount: 1, ledgerRecordPresent: true },
        yearEnd: { version: "0019_year_end", applied: true, requiredTableCount: 4, ledgerRecordPresent: true },
        payroll: { version: "0020_payroll", applied: true, requiredTableCount: 4, ledgerRecordPresent: true },
        filings: { version: "0021_filings", applied: true, requiredTableCount: 2, ledgerRecordPresent: true },
        roles: { version: "0022_roles", applied: true, requiredTableCount: 2, ledgerRecordPresent: true },
        memberInvitations: { version: "0023_member_invitations", applied: true, requiredTableCount: 1, ledgerRecordPresent: true },
        idempotencyKeys: { version: "0024_idempotency_keys", applied: true, requiredTableCount: 5, ledgerRecordPresent: true },
        moneyAccountSheetOptional: { version: "0025_money_account_sheet_optional", applied: true, requiredTableCount: 0, ledgerRecordPresent: true },
        statementReadings: { version: "0026_statement_readings", applied: true, requiredTableCount: 3, ledgerRecordPresent: true },
        workerJobs: { version: "0027_worker_jobs", applied: true, requiredTableCount: 1, ledgerRecordPresent: true },
        workerReaderSignals: { version: "0028_worker_reader_signals", applied: true, requiredTableCount: 2, ledgerRecordPresent: true },
      });
      expect(withAll).toEqual(expect.arrayContaining(["rules", "journal_lines", "journal_lines_one_side_check", "journal_entries_posting_key_unique", "invoices.contact_id", "movements.kind", "filing_packs", "distributions", "member_invitations", "sales_invoices_business_client_key_unique", "takings_business_client_key_unique", "gst_adjustments_business_client_key_unique", "employees_business_client_key_unique", "pay_runs_business_client_key_unique", "statement_readings", "statement_readings_live_file_unique", "money_accounts_bank_name_check", "worker_jobs", "worker_jobs_active_unique", "worker_jobs_payload_check", "worker_jobs_result_check", "worker_readers"]));

      // An account without a sheet keeps 0025 in place: its rollback fails and loses nothing.
      await client.exec("INSERT INTO businesses (id, name, normalized_search_name, status, is_active) VALUES ('business-0025', 'Sheetless', 'sheetless', 'pending', false)");
      await client.exec("INSERT INTO money_accounts (id, business_id, name, kind) VALUES ('account-0025', 'business-0025', 'Till', 'cash')");
      await expect(rollbackMoneyAccountSheetOptionalMigration(config, clientFactory)).rejects.toThrow();
      expect((await client.query("SELECT id FROM money_accounts WHERE sheet_name IS NULL")).rows).toEqual([{ id: "account-0025" }]);
      expect(await ledger()).toEqual(allVersions);
      await client.exec("DELETE FROM money_accounts WHERE id = 'account-0025'");

      // Newest first. The rollback of 0022 is a documented no-op: it reports nothing applied and keeps the ledger record.
      await rollbackLaterMigrations(config, clientFactory);
      await expect(rollbackRolesMigration(config, clientFactory)).resolves.toEqual({ version: "0022_roles", applied: false });
      expect(await schemaObjects()).toEqual(through0012);
      expect(await sheetNullable()).toBe("NO");
      expect(await ledger()).toEqual([...EARLY_VERSIONS, "0022_roles"]);
      expect(await roleLabels()).toEqual(["owner_admin", "general_admin", "administrator", "accountant", "viewer"]);
      await expect(checkRulesProfileMigration(config, clientFactory)).resolves.toMatchObject({ applied: false, requiredTableCount: 0, ledgerRecordPresent: false });
      await expect(checkPurchasesMigration(config, clientFactory)).resolves.toMatchObject({ applied: false, requiredTableCount: 0, ledgerRecordPresent: false });
      await expect(checkBankMigration(config, clientFactory)).resolves.toMatchObject({ applied: false, requiredTableCount: 0, ledgerRecordPresent: false });
      await expect(rollbackRulesProfileMigration(config, clientFactory)).resolves.toEqual({ version: "0013_rules_profile", applied: false });

      for (const [version, apply] of steps) {
        await expect(apply(config, clientFactory)).resolves.toEqual({ version, applied: true });
      }
      await expect(applyMemberInvitationsMigration(config, clientFactory)).resolves.toEqual({ version: "0023_member_invitations", applied: true });
      await expect(applyIdempotencyKeysMigration(config, clientFactory)).resolves.toEqual({ version: "0024_idempotency_keys", applied: true });
      await expect(applyMoneyAccountSheetOptionalMigration(config, clientFactory)).resolves.toEqual({ version: "0025_money_account_sheet_optional", applied: true });
      await expect(applyStatementReadingsMigration(config, clientFactory)).resolves.toEqual({ version: "0026_statement_readings", applied: true });
      await expect(applyWorkerJobsMigration(config, clientFactory)).resolves.toEqual({ version: "0027_worker_jobs", applied: true });
      await expect(applyWorkerReaderSignalsMigration(config, clientFactory)).resolves.toEqual({ version: "0028_worker_reader_signals", applied: true });
      expect(await ledger()).toEqual(allVersions);
      expect(await schemaObjects()).toEqual(withAll);
      await expect(checkAllMigrations(config, clientFactory)).resolves.toEqual(checkedAll);
    } finally {
      await client.close();
    }
  }, 60_000);

  it("adds no table or column named for a password, credential or government login", async () => {
    const { db, close } = await createTestDatabase();
    try {
      const names = await db.execute<{ name: string }>(`
        SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'
        UNION
        SELECT table_name || '.' || column_name AS name FROM information_schema.columns WHERE table_schema = 'public'
        ORDER BY name
      `);
      expect(names.rows.length).toBeGreaterThan(100);
      expect(names.rows.map((row) => row.name).filter((name) => FORBIDDEN_NAME.test(name))).toEqual([]);

      // Identifiers are stored as ciphertext in columns named for it.
      const identifiers = await db.execute<{ name: string }>(`
        SELECT table_name || '.' || column_name AS name FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name ~ '(^|_)(tin|social_security_number|gst_number)'
        ORDER BY name
      `);
      expect(identifiers.rows.map((row) => row.name)).toEqual([
        "business_profiles.gst_number_encrypted",
        "business_profiles.social_security_number_encrypted",
        "business_profiles.tin_encrypted",
        "contacts.gst_number",
        "employees.social_security_number_encrypted",
        "employees.tin_encrypted",
        "invoices.supplier_gst_number",
      ]);
    } finally {
      await close();
    }
  }, 30_000);
});

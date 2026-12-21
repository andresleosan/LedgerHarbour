import { readFile } from "node:fs/promises";

import { Client } from "pg";

const MIGRATION_VERSION = "0001_initial";
const MIGRATION_FILE = new URL("./migrations/0001_initial.sql", import.meta.url);
const PLATFORM_MIGRATION_VERSION = "0002_platform_control_plane";
const PLATFORM_MIGRATION_FILE = new URL("./migrations/0002_platform_control_plane.sql", import.meta.url);
const BUSINESS_LIFECYCLE_MIGRATION_VERSION = "0003_business_lifecycle";
const BUSINESS_LIFECYCLE_MIGRATION_FILE = new URL("./migrations/0003_business_lifecycle.sql", import.meta.url);
const MEMBERSHIP_LIFECYCLE_MIGRATION_VERSION = "0004_membership_lifecycle";
const MEMBERSHIP_LIFECYCLE_MIGRATION_FILE = new URL("./migrations/0004_membership_lifecycle.sql", import.meta.url);
const PROJECTS_MIGRATION_VERSION = "0005_projects";
const PROJECTS_MIGRATION_FILE = new URL("./migrations/0005_projects.sql", import.meta.url);
const BUSINESS_REQUEST_AUDIT_MIGRATION_VERSION = "0006_business_request_audit";
const BUSINESS_REQUEST_AUDIT_MIGRATION_FILE = new URL("./migrations/0006_business_request_audit.sql", import.meta.url);
const RATE_LIMIT_MIGRATION_VERSION = "0007_rate_limit_windows";
const RATE_LIMIT_MIGRATION_FILE = new URL("./migrations/0007_rate_limit_windows.sql", import.meta.url);
const ACCOUNT_HEADINGS_MIGRATION_VERSION = "0008_account_headings";
const ACCOUNT_HEADINGS_MIGRATION_FILE = new URL("./migrations/0008_account_headings.sql", import.meta.url);
const BUSINESS_TEMPLATES_MIGRATION_VERSION = "0009_business_templates";
const BUSINESS_TEMPLATES_MIGRATION_FILE = new URL("./migrations/0009_business_templates.sql", import.meta.url);
const MONEY_MOVEMENTS_MIGRATION_VERSION = "0010_money_movements";
const MONEY_MOVEMENTS_MIGRATION_FILE = new URL("./migrations/0010_money_movements.sql", import.meta.url);
const MONEY_MOVEMENTS_REQUIRED_TABLES = ["financial_years", "money_accounts", "money_account_openings", "movements"] as const;
const INVOICE_CODINGS_MIGRATION_VERSION = "0011_invoice_codings";
const INVOICE_CODINGS_MIGRATION_FILE = new URL("./migrations/0011_invoice_codings.sql", import.meta.url);
const INVOICE_PAYMENTS_MIGRATION_VERSION = "0012_invoice_payments";
const INVOICE_PAYMENTS_MIGRATION_FILE = new URL("./migrations/0012_invoice_payments.sql", import.meta.url);
const INVOICE_PAYMENTS_REQUIRED_COLUMNS = ["kind", "payment_status", "paid_account_id", "paid_on", "amount_debited", "voided_at"] as const;
const REQUIRED_TABLES = [
  "users",
  "businesses",
  "memberships",
  "documents",
  "invoices",
  "jobs",
  "categories",
  "currencies",
  "join_requests",
  "audit_events",
] as const;
const PLATFORM_REQUIRED_TABLES = ["platform_members", "platform_audit_events"] as const;
const BUSINESS_LIFECYCLE_REQUIRED_COLUMNS = ["created_by", "status", "activated_at", "service_expires_at", "suspended_at", "suspension_reason"] as const;
const MEMBERSHIP_LIFECYCLE_REQUIRED_COLUMNS = ["status"] as const;
const PROJECTS_REQUIRED_TABLES = ["projects", "project_memberships"] as const;
const MEMBERSHIP_LIFECYCLE_ROLLBACK_FILE = new URL("./migrations/rollback/0004_membership_lifecycle_down.sql", import.meta.url);
const PROJECTS_ROLLBACK_FILE = new URL("./migrations/rollback/0005_projects_down.sql", import.meta.url);
const BUSINESS_REQUEST_AUDIT_ROLLBACK_FILE = new URL("./migrations/rollback/0006_business_request_audit_down.sql", import.meta.url);
const RATE_LIMIT_ROLLBACK_FILE = new URL("./migrations/rollback/0007_rate_limit_windows_down.sql", import.meta.url);
const ACCOUNT_HEADINGS_ROLLBACK_FILE = new URL("./migrations/rollback/0008_account_headings_down.sql", import.meta.url);
const BUSINESS_TEMPLATES_ROLLBACK_FILE = new URL("./migrations/rollback/0009_business_templates_down.sql", import.meta.url);
const MONEY_MOVEMENTS_ROLLBACK_FILE = new URL("./migrations/rollback/0010_money_movements_down.sql", import.meta.url);
const INVOICE_CODINGS_ROLLBACK_FILE = new URL("./migrations/rollback/0011_invoice_codings_down.sql", import.meta.url);
const INVOICE_PAYMENTS_ROLLBACK_FILE = new URL("./migrations/rollback/0012_invoice_payments_down.sql", import.meta.url);

/**
 * A migration after 0012 described as data: the apply, rollback and check functions of 0013 to 0028 share one
 * implementation. `requiredTableCount` of a check is the number of its tables, added columns and enum values found.
 */
type MigrationStep = {
  version: string;
  /** Lower-case name used in "Required PostgreSQL <label> migration is not applied" and partial-schema errors. */
  label: string;
  previousVersion: string;
  /** Sentence-case name of the previous migration, used in "<Previous> migration must be applied before ...". */
  previousLabel: string;
  file: URL;
  rollbackFile: URL;
  tables: readonly string[];
  columns: ReadonlyArray<readonly [table: string, column: string]>;
  enumValues?: { type: string; values: readonly string[] };
  /** PostgreSQL cannot remove an enum value: the rollback does nothing and the ledger record stays. */
  noRollback?: boolean;
};

function migrationFile(version: string): URL {
  return new URL(`./migrations/${version}.sql`, import.meta.url);
}

function migrationRollbackFile(version: string): URL {
  return new URL(`./migrations/rollback/${version}_down.sql`, import.meta.url);
}

const RULES_PROFILE_STEP: MigrationStep = {
  version: "0013_rules_profile",
  label: "rules profile",
  previousVersion: INVOICE_PAYMENTS_MIGRATION_VERSION,
  previousLabel: "Invoice payments",
  file: migrationFile("0013_rules_profile"),
  rollbackFile: migrationRollbackFile("0013_rules_profile"),
  tables: ["rules", "business_profiles", "profile_facts", "obligations", "obligation_periods", "reminders_sent"],
  columns: [],
};
const LEDGER_STEP: MigrationStep = {
  version: "0014_ledger",
  label: "ledger",
  previousVersion: RULES_PROFILE_STEP.version,
  previousLabel: "Rules profile",
  file: migrationFile("0014_ledger"),
  rollbackFile: migrationRollbackFile("0014_ledger"),
  tables: ["accounts", "heading_account_map", "journal_entries", "journal_lines", "period_locks"],
  columns: [],
};
const PURCHASES_STEP: MigrationStep = {
  version: "0015_purchases",
  label: "purchases",
  previousVersion: LEDGER_STEP.version,
  previousLabel: "Ledger",
  file: migrationFile("0015_purchases"),
  rollbackFile: migrationRollbackFile("0015_purchases"),
  tables: ["contacts", "invoice_lines"],
  columns: [
    ["invoices", "contact_id"],
    ["invoices", "supplier_gst_number"],
    ["invoice_codings", "gst_treatment"],
    ["invoice_codings", "gst_amount"],
    ["invoice_codings", "is_asset"],
  ],
};
const BANK_STEP: MigrationStep = {
  version: "0016_bank",
  label: "bank",
  previousVersion: PURCHASES_STEP.version,
  previousLabel: "Purchases",
  file: migrationFile("0016_bank"),
  rollbackFile: migrationRollbackFile("0016_bank"),
  tables: ["statement_periods", "coding_rules", "allocations", "loans"],
  columns: [
    ["movements", "kind"],
    ["movements", "statement_period_id"],
    ["movements", "coded_by_rule_id"],
  ],
};
const SALES_STEP: MigrationStep = {
  version: "0017_sales",
  label: "sales",
  previousVersion: BANK_STEP.version,
  previousLabel: "Bank",
  file: migrationFile("0017_sales"),
  rollbackFile: migrationRollbackFile("0017_sales"),
  tables: ["sales_invoices", "sales_invoice_lines", "takings", "settlements"],
  columns: [],
};
const GST_STEP: MigrationStep = {
  version: "0018_gst",
  label: "GST",
  previousVersion: SALES_STEP.version,
  previousLabel: "Sales",
  file: migrationFile("0018_gst"),
  rollbackFile: migrationRollbackFile("0018_gst"),
  tables: ["gst_adjustments"],
  columns: [],
};
const YEAR_END_STEP: MigrationStep = {
  version: "0019_year_end",
  label: "year end",
  previousVersion: GST_STEP.version,
  previousLabel: "GST",
  file: migrationFile("0019_year_end"),
  rollbackFile: migrationRollbackFile("0019_year_end"),
  tables: ["assets", "asset_events", "allowance_pools", "year_end_answers"],
  columns: [],
};
const PAYROLL_STEP: MigrationStep = {
  version: "0020_payroll",
  label: "payroll",
  previousVersion: YEAR_END_STEP.version,
  previousLabel: "Year end",
  file: migrationFile("0020_payroll"),
  rollbackFile: migrationRollbackFile("0020_payroll"),
  tables: ["employees", "pay_runs", "pay_lines", "benefits_in_kind"],
  columns: [],
};
const FILINGS_STEP: MigrationStep = {
  version: "0021_filings",
  label: "filings",
  previousVersion: PAYROLL_STEP.version,
  previousLabel: "Payroll",
  file: migrationFile("0021_filings"),
  rollbackFile: migrationRollbackFile("0021_filings"),
  tables: ["filing_packs", "distributions"],
  columns: [],
};
const ROLES_STEP: MigrationStep = {
  version: "0022_roles",
  label: "roles",
  previousVersion: FILINGS_STEP.version,
  previousLabel: "Filings",
  file: migrationFile("0022_roles"),
  rollbackFile: migrationRollbackFile("0022_roles"),
  tables: [],
  columns: [],
  enumValues: { type: "membership_role", values: ["accountant", "viewer"] },
  noRollback: true,
};
const MEMBER_INVITATIONS_STEP: MigrationStep = {
  version: "0023_member_invitations",
  label: "member invitations",
  previousVersion: ROLES_STEP.version,
  previousLabel: "Roles",
  file: migrationFile("0023_member_invitations"),
  rollbackFile: migrationRollbackFile("0023_member_invitations"),
  tables: ["member_invitations"],
  columns: [],
};
const IDEMPOTENCY_KEYS_STEP: MigrationStep = {
  version: "0024_idempotency_keys",
  label: "idempotency keys",
  previousVersion: MEMBER_INVITATIONS_STEP.version,
  previousLabel: "Member invitations",
  file: migrationFile("0024_idempotency_keys"),
  rollbackFile: migrationRollbackFile("0024_idempotency_keys"),
  tables: [],
  columns: [["sales_invoices", "client_key"], ["takings", "client_key"], ["gst_adjustments", "client_key"], ["employees", "client_key"], ["pay_runs", "client_key"]],
};
/** Changes only a column's nullability, so no table, column or enum value shows it: the ledger record does. */
const MONEY_ACCOUNT_SHEET_OPTIONAL_STEP: MigrationStep = {
  version: "0025_money_account_sheet_optional",
  label: "optional account sheet",
  previousVersion: IDEMPOTENCY_KEYS_STEP.version,
  previousLabel: "Idempotency keys",
  file: migrationFile("0025_money_account_sheet_optional"),
  rollbackFile: migrationRollbackFile("0025_money_account_sheet_optional"),
  tables: [],
  columns: [],
};
/** LH-080: statement PDFs waiting as proposals, and the bank's name and encrypted account number on an account. */
const STATEMENT_READINGS_STEP: MigrationStep = {
  version: "0026_statement_readings",
  label: "statement readings",
  previousVersion: MONEY_ACCOUNT_SHEET_OPTIONAL_STEP.version,
  previousLabel: "Optional account sheet",
  file: migrationFile("0026_statement_readings"),
  rollbackFile: migrationRollbackFile("0026_statement_readings"),
  tables: ["statement_readings"],
  columns: [["money_accounts", "bank_name"], ["money_accounts", "account_number_encrypted"]],
};
/** LH-082: the local reader's job queue. */
const WORKER_JOBS_STEP: MigrationStep = {
  version: "0027_worker_jobs",
  label: "worker jobs",
  previousVersion: STATEMENT_READINGS_STEP.version,
  previousLabel: "Statement readings",
  file: migrationFile("0027_worker_jobs"),
  rollbackFile: migrationRollbackFile("0027_worker_jobs"),
  tables: ["worker_jobs"],
  columns: [],
};
/** LH-082: the reader's last signal and a proposal's answer, kept where every app process sees them. */
const WORKER_READER_SIGNALS_STEP: MigrationStep = {
  version: "0028_worker_reader_signals",
  label: "worker reader signals",
  previousVersion: WORKER_JOBS_STEP.version,
  previousLabel: "Worker jobs",
  file: migrationFile("0028_worker_reader_signals"),
  rollbackFile: migrationRollbackFile("0028_worker_reader_signals"),
  tables: ["worker_readers"],
  columns: [["worker_jobs", "result"]],
};

function stepObjectTotal(step: MigrationStep): number {
  return step.tables.length + step.columns.length + (step.enumValues?.values.length ?? 0);
}

export type MigrationQueryResult<Row = Record<string, unknown>> = {
  rows: Row[];
  rowCount: number | null;
};

export type MigrationClient = {
  query<Row = Record<string, unknown>>(text: string, values?: readonly unknown[]): Promise<MigrationQueryResult<Row>>;
  exec?: (text: string) => Promise<unknown>;
  end(): Promise<void>;
};

export type MigrationClientFactory = (config: MigrationConfig) => Promise<MigrationClient>;

export type MigrationConfigInput = {
  databaseUrl?: string;
  allowStagingMigration?: boolean;
};

export type MigrationConfig = {
  databaseUrl: string;
  allowStagingMigration: true;
};

export type MigrationResult = {
  version: string;
  applied: boolean;
};

export type MigrationCheck = MigrationResult & {
  requiredTableCount: number;
  ledgerRecordPresent: boolean;
};

export type MigrationSequence<T> = {
  initial: T;
  platform: T;
  lifecycle: T;
  membershipLifecycle: T;
  projects: T;
  businessRequestAudit: T;
  rateLimit: T;
  accountHeadings: T;
  businessTemplates: T;
  moneyMovements: T;
  invoiceCodings: T;
  invoicePayments: T;
  rulesProfile: T;
  ledger: T;
  purchases: T;
  bank: T;
  sales: T;
  gst: T;
  yearEnd: T;
  payroll: T;
  filings: T;
  roles: T;
  memberInvitations: T;
  idempotencyKeys: T;
  moneyAccountSheetOptional: T;
  statementReadings: T;
  workerJobs: T;
  workerReaderSignals: T;
};

export function assertRequiredMigrations(
  initial: MigrationCheck,
  platform: MigrationCheck,
  lifecycle?: MigrationCheck,
  membershipLifecycle?: MigrationCheck,
  projects?: MigrationCheck,
  businessRequestAudit?: MigrationCheck,
  rateLimit?: MigrationCheck,
  accountHeadings?: MigrationCheck,
  businessTemplates?: MigrationCheck,
  moneyMovements?: MigrationCheck,
  invoiceCodings?: MigrationCheck,
  invoicePayments?: MigrationCheck,
  rulesProfile?: MigrationCheck,
  ledger?: MigrationCheck,
  purchases?: MigrationCheck,
  bank?: MigrationCheck,
  sales?: MigrationCheck,
  gst?: MigrationCheck,
  yearEnd?: MigrationCheck,
  payroll?: MigrationCheck,
  filings?: MigrationCheck,
  roles?: MigrationCheck,
  memberInvitations?: MigrationCheck,
  idempotencyKeys?: MigrationCheck,
  moneyAccountSheetOptional?: MigrationCheck,
  statementReadings?: MigrationCheck,
  workerJobs?: MigrationCheck,
  workerReaderSignals?: MigrationCheck,
): void {
  if (
    initial.version !== MIGRATION_VERSION
    || !initial.applied
    || initial.requiredTableCount !== REQUIRED_TABLES.length
    || !initial.ledgerRecordPresent
  ) {
    throw new Error("Required PostgreSQL initial migration is not applied");
  }
  if (
    platform.version !== PLATFORM_MIGRATION_VERSION
    || !platform.applied
    || !platform.ledgerRecordPresent
  ) {
    throw new Error("Required PostgreSQL platform control-plane migration is not applied");
  }
  if (platform.requiredTableCount !== PLATFORM_REQUIRED_TABLES.length) {
    throw new Error("Required PostgreSQL platform control-plane tables are missing");
  }
  if (lifecycle && (!lifecycle.applied || lifecycle.version !== BUSINESS_LIFECYCLE_MIGRATION_VERSION || lifecycle.requiredTableCount !== BUSINESS_LIFECYCLE_REQUIRED_COLUMNS.length)) {
    throw new Error("Required PostgreSQL business lifecycle migration is not applied");
  }
  if (membershipLifecycle && (!membershipLifecycle.applied || membershipLifecycle.version !== MEMBERSHIP_LIFECYCLE_MIGRATION_VERSION || membershipLifecycle.requiredTableCount !== MEMBERSHIP_LIFECYCLE_REQUIRED_COLUMNS.length)) {
    throw new Error("Required PostgreSQL membership lifecycle migration is not applied");
  }
  if (projects && (!projects.applied || projects.version !== PROJECTS_MIGRATION_VERSION || projects.requiredTableCount !== PROJECTS_REQUIRED_TABLES.length)) {
    throw new Error("Required PostgreSQL projects migration is not applied");
  }
  if (businessRequestAudit && (!businessRequestAudit.applied || businessRequestAudit.version !== BUSINESS_REQUEST_AUDIT_MIGRATION_VERSION)) {
    throw new Error("Required PostgreSQL business request audit migration is not applied");
  }
  if (rateLimit && (!rateLimit.applied || rateLimit.version !== RATE_LIMIT_MIGRATION_VERSION || rateLimit.requiredTableCount !== 1)) {
    throw new Error("Required PostgreSQL rate-limit migration is not applied");
  }
  if (accountHeadings && (!accountHeadings.applied || accountHeadings.version !== ACCOUNT_HEADINGS_MIGRATION_VERSION || accountHeadings.requiredTableCount !== 1)) {
    throw new Error("Required PostgreSQL account headings migration is not applied");
  }
  if (businessTemplates && (!businessTemplates.applied || businessTemplates.version !== BUSINESS_TEMPLATES_MIGRATION_VERSION || businessTemplates.requiredTableCount !== 1)) {
    throw new Error("Required PostgreSQL business templates migration is not applied");
  }
  if (moneyMovements && (!moneyMovements.applied || moneyMovements.version !== MONEY_MOVEMENTS_MIGRATION_VERSION || moneyMovements.requiredTableCount !== MONEY_MOVEMENTS_REQUIRED_TABLES.length)) {
    throw new Error("Required PostgreSQL money movements migration is not applied");
  }
  if (invoiceCodings && (!invoiceCodings.applied || invoiceCodings.version !== INVOICE_CODINGS_MIGRATION_VERSION || invoiceCodings.requiredTableCount !== 1)) {
    throw new Error("Required PostgreSQL invoice codings migration is not applied");
  }
  if (invoicePayments && (!invoicePayments.applied || invoicePayments.version !== INVOICE_PAYMENTS_MIGRATION_VERSION || invoicePayments.requiredTableCount !== INVOICE_PAYMENTS_REQUIRED_COLUMNS.length)) {
    throw new Error("Required PostgreSQL invoice payments migration is not applied");
  }
  const laterChecks: Array<[MigrationCheck | undefined, MigrationStep]> = [
    [rulesProfile, RULES_PROFILE_STEP],
    [ledger, LEDGER_STEP],
    [purchases, PURCHASES_STEP],
    [bank, BANK_STEP],
    [sales, SALES_STEP],
    [gst, GST_STEP],
    [yearEnd, YEAR_END_STEP],
    [payroll, PAYROLL_STEP],
    [filings, FILINGS_STEP],
    [roles, ROLES_STEP],
    [memberInvitations, MEMBER_INVITATIONS_STEP],
    [idempotencyKeys, IDEMPOTENCY_KEYS_STEP],
    [moneyAccountSheetOptional, MONEY_ACCOUNT_SHEET_OPTIONAL_STEP],
    [statementReadings, STATEMENT_READINGS_STEP],
    [workerJobs, WORKER_JOBS_STEP],
    [workerReaderSignals, WORKER_READER_SIGNALS_STEP],
  ];
  for (const [check, step] of laterChecks) {
    if (check && (!check.applied || check.version !== step.version || check.requiredTableCount !== stepObjectTotal(step))) {
      throw new Error(`Required PostgreSQL ${step.label} migration is not applied`);
    }
  }
}

export function resolveMigrationConfig(input: MigrationConfigInput = {}): MigrationConfig {
  const databaseUrl = (input.databaseUrl ?? process.env.DATABASE_URL ?? "").trim();
  const allowStagingMigration = input.allowStagingMigration ?? process.env.ALLOW_STAGING_MIGRATION === "true";

  if (!databaseUrl) throw new Error("DATABASE_URL is required for migrations");
  if (!allowStagingMigration) throw new Error("ALLOW_STAGING_MIGRATION=true is required");

  return { databaseUrl, allowStagingMigration: true };
}

function withoutTransactionMarkers(sql: string): string {
  return sql
    .replace(/^\s*BEGIN;\s*/i, "")
    .replace(/\s*COMMIT;\s*$/i, "");
}

async function connect(config: MigrationConfig): Promise<MigrationClient> {
  const client = new Client({
    connectionString: config.databaseUrl,
    connectionTimeoutMillis: 10_000,
  });
  await client.connect();
  await client.query("SET statement_timeout = '30s'");
  return {
    query: async <Row = Record<string, unknown>>(text: string, values?: readonly unknown[]) => {
      const result = await client.query(text, values ? [...values] : undefined);
      return { rows: result.rows as Row[], rowCount: result.rowCount };
    },
    end: () => client.end(),
  };
}

async function ensureMigrationTable(client: MigrationClient): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS ledgerharbour_schema_migrations (
      version text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
}

async function migrationWasApplied(client: MigrationClient, version: string): Promise<boolean> {
  const result = await client.query<{ version: string }>(
    "SELECT version FROM ledgerharbour_schema_migrations WHERE version = $1",
    [version],
  );
  return result.rowCount === 1;
}

async function hasPartialSchema(client: MigrationClient, requiredTables: readonly string[] = REQUIRED_TABLES): Promise<boolean> {
  const result = await client.query<{ table_name: string }>(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
    [requiredTables],
  );
  return result.rowCount !== null && result.rowCount > 0;
}

async function executeMigration(client: MigrationClient, migrationSql: string): Promise<void> {
  if (client.exec) {
    await client.exec(migrationSql);
    return;
  }
  await client.query(migrationSql);
}

export async function applyInitialMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);

  try {
    await ensureMigrationTable(client);

    if (await migrationWasApplied(client, MIGRATION_VERSION)) {
      return { version: MIGRATION_VERSION, applied: false };
    }

    if (await hasPartialSchema(client)) {
      throw new Error("Database has schema tables without a migration record");
    }

    const migrationSql = withoutTransactionMarkers(await readFile(MIGRATION_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, migrationSql);
    await client.query(
      "INSERT INTO ledgerharbour_schema_migrations (version) VALUES ($1)",
      [MIGRATION_VERSION],
    );
    await client.query("COMMIT");

    return { version: MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function checkInitialMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationCheck> {
  const client = await clientFactory(config);

  try {
    await ensureMigrationTable(client);
    const applied = await migrationWasApplied(client, MIGRATION_VERSION);
    const tables = await client.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
      [REQUIRED_TABLES],
    );

    return {
      version: MIGRATION_VERSION,
      applied,
      requiredTableCount: tables.rowCount ?? 0,
      ledgerRecordPresent: applied,
    };
  } finally {
    await client.end();
  }
}

export async function applyPlatformControlPlaneMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);

  try {
    await ensureMigrationTable(client);

    if (!(await migrationWasApplied(client, MIGRATION_VERSION))) {
      throw new Error("Initial migration must be applied before platform control-plane migration");
    }
    if (await migrationWasApplied(client, PLATFORM_MIGRATION_VERSION)) {
      return { version: PLATFORM_MIGRATION_VERSION, applied: false };
    }
    if (await hasPartialSchema(client, PLATFORM_REQUIRED_TABLES)) {
      throw new Error("Database has platform schema tables without a migration record");
    }

    const migrationSql = withoutTransactionMarkers(await readFile(PLATFORM_MIGRATION_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, migrationSql);
    await client.query(
      "INSERT INTO ledgerharbour_schema_migrations (version) VALUES ($1)",
      [PLATFORM_MIGRATION_VERSION],
    );
    await client.query("COMMIT");

    return { version: PLATFORM_MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function checkPlatformControlPlaneMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationCheck> {
  const client = await clientFactory(config);

  try {
    await ensureMigrationTable(client);
    const applied = await migrationWasApplied(client, PLATFORM_MIGRATION_VERSION);
    const tables = await client.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
      [PLATFORM_REQUIRED_TABLES],
    );

    return {
      version: PLATFORM_MIGRATION_VERSION,
      applied,
      requiredTableCount: tables.rowCount ?? 0,
      ledgerRecordPresent: applied,
    };
  } finally {
    await client.end();
  }
}

export async function applyBusinessLifecycleMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, PLATFORM_MIGRATION_VERSION))) {
      throw new Error("Platform control-plane migration must be applied before business lifecycle migration");
    }
    if (await migrationWasApplied(client, BUSINESS_LIFECYCLE_MIGRATION_VERSION)) {
      return { version: BUSINESS_LIFECYCLE_MIGRATION_VERSION, applied: false };
    }
    const migrationSql = withoutTransactionMarkers(await readFile(BUSINESS_LIFECYCLE_MIGRATION_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, migrationSql);
    await client.query("INSERT INTO ledgerharbour_schema_migrations (version) VALUES ($1)", [BUSINESS_LIFECYCLE_MIGRATION_VERSION]);
    await client.query("COMMIT");
    return { version: BUSINESS_LIFECYCLE_MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function checkBusinessLifecycleMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationCheck> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    const applied = await migrationWasApplied(client, BUSINESS_LIFECYCLE_MIGRATION_VERSION);
    const columns = await client.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'businesses' AND column_name = ANY($1::text[])`,
      [BUSINESS_LIFECYCLE_REQUIRED_COLUMNS],
    );
    return {
      version: BUSINESS_LIFECYCLE_MIGRATION_VERSION,
      applied,
      requiredTableCount: columns.rowCount ?? 0,
      ledgerRecordPresent: applied,
    };
  } finally {
    await client.end();
  }
}

export async function applyMembershipLifecycleMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, BUSINESS_LIFECYCLE_MIGRATION_VERSION))) {
      throw new Error("Business lifecycle migration must be applied before membership lifecycle migration");
    }
    if (await migrationWasApplied(client, MEMBERSHIP_LIFECYCLE_MIGRATION_VERSION)) {
      return { version: MEMBERSHIP_LIFECYCLE_MIGRATION_VERSION, applied: false };
    }
    const migrationSql = withoutTransactionMarkers(await readFile(MEMBERSHIP_LIFECYCLE_MIGRATION_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, migrationSql);
    await client.query("INSERT INTO ledgerharbour_schema_migrations (version) VALUES ($1)", [MEMBERSHIP_LIFECYCLE_MIGRATION_VERSION]);
    await client.query("COMMIT");
    return { version: MEMBERSHIP_LIFECYCLE_MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function rollbackMembershipLifecycleMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, MEMBERSHIP_LIFECYCLE_MIGRATION_VERSION))) {
      return { version: MEMBERSHIP_LIFECYCLE_MIGRATION_VERSION, applied: false };
    }
    const rollbackSql = withoutTransactionMarkers(await readFile(MEMBERSHIP_LIFECYCLE_ROLLBACK_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, rollbackSql);
    await client.query("COMMIT");
    return { version: MEMBERSHIP_LIFECYCLE_MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function checkMembershipLifecycleMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationCheck> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    const applied = await migrationWasApplied(client, MEMBERSHIP_LIFECYCLE_MIGRATION_VERSION);
    const columns = await client.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'memberships' AND column_name = ANY($1::text[])`,
      [MEMBERSHIP_LIFECYCLE_REQUIRED_COLUMNS],
    );
    return {
      version: MEMBERSHIP_LIFECYCLE_MIGRATION_VERSION,
      applied,
      requiredTableCount: columns.rowCount ?? 0,
      ledgerRecordPresent: applied,
    };
  } finally {
    await client.end();
  }
}

export async function applyProjectsMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, MEMBERSHIP_LIFECYCLE_MIGRATION_VERSION))) {
      throw new Error("Membership lifecycle migration must be applied before projects migration");
    }
    if (await migrationWasApplied(client, PROJECTS_MIGRATION_VERSION)) {
      return { version: PROJECTS_MIGRATION_VERSION, applied: false };
    }
    if (await hasPartialSchema(client, PROJECTS_REQUIRED_TABLES)) {
      throw new Error("Database has project schema tables without a migration record");
    }
    const migrationSql = withoutTransactionMarkers(await readFile(PROJECTS_MIGRATION_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, migrationSql);
    await client.query("INSERT INTO ledgerharbour_schema_migrations (version) VALUES ($1)", [PROJECTS_MIGRATION_VERSION]);
    await client.query("COMMIT");
    return { version: PROJECTS_MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function rollbackProjectsMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, PROJECTS_MIGRATION_VERSION))) {
      return { version: PROJECTS_MIGRATION_VERSION, applied: false };
    }
    const rollbackSql = withoutTransactionMarkers(await readFile(PROJECTS_ROLLBACK_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, rollbackSql);
    await client.query("COMMIT");
    return { version: PROJECTS_MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function checkProjectsMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationCheck> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    const applied = await migrationWasApplied(client, PROJECTS_MIGRATION_VERSION);
    const tables = await client.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
      [PROJECTS_REQUIRED_TABLES],
    );
    return {
      version: PROJECTS_MIGRATION_VERSION,
      applied,
      requiredTableCount: tables.rowCount ?? 0,
      ledgerRecordPresent: applied,
    };
  } finally {
    await client.end();
  }
}

export async function applyBusinessRequestAuditMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, PROJECTS_MIGRATION_VERSION))) {
      throw new Error("Projects migration must be applied before business request audit migration");
    }
    if (await migrationWasApplied(client, BUSINESS_REQUEST_AUDIT_MIGRATION_VERSION)) {
      return { version: BUSINESS_REQUEST_AUDIT_MIGRATION_VERSION, applied: false };
    }
    const migrationSql = withoutTransactionMarkers(await readFile(BUSINESS_REQUEST_AUDIT_MIGRATION_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, migrationSql);
    await client.query("INSERT INTO ledgerharbour_schema_migrations (version) VALUES ($1)", [BUSINESS_REQUEST_AUDIT_MIGRATION_VERSION]);
    await client.query("COMMIT");
    return { version: BUSINESS_REQUEST_AUDIT_MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function rollbackBusinessRequestAuditMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, BUSINESS_REQUEST_AUDIT_MIGRATION_VERSION))) {
      return { version: BUSINESS_REQUEST_AUDIT_MIGRATION_VERSION, applied: false };
    }
    const rollbackSql = withoutTransactionMarkers(await readFile(BUSINESS_REQUEST_AUDIT_ROLLBACK_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, rollbackSql);
    await client.query("DELETE FROM ledgerharbour_schema_migrations WHERE version = $1", [BUSINESS_REQUEST_AUDIT_MIGRATION_VERSION]);
    await client.query("COMMIT");
    return { version: BUSINESS_REQUEST_AUDIT_MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function checkBusinessRequestAuditMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationCheck> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    const applied = await migrationWasApplied(client, BUSINESS_REQUEST_AUDIT_MIGRATION_VERSION);
    return { version: BUSINESS_REQUEST_AUDIT_MIGRATION_VERSION, applied, requiredTableCount: 1, ledgerRecordPresent: applied };
  } finally {
    await client.end();
  }
}

export async function applyRateLimitMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, BUSINESS_REQUEST_AUDIT_MIGRATION_VERSION))) {
      throw new Error("Business request audit migration must be applied before rate-limit migration");
    }
    if (await migrationWasApplied(client, RATE_LIMIT_MIGRATION_VERSION)) {
      return { version: RATE_LIMIT_MIGRATION_VERSION, applied: false };
    }
    if (await hasPartialSchema(client, ["rate_limit_windows"])) {
      throw new Error("Database has rate-limit schema tables without a migration record");
    }
    const migrationSql = withoutTransactionMarkers(await readFile(RATE_LIMIT_MIGRATION_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, migrationSql);
    await client.query("INSERT INTO ledgerharbour_schema_migrations (version) VALUES ($1)", [RATE_LIMIT_MIGRATION_VERSION]);
    await client.query("COMMIT");
    return { version: RATE_LIMIT_MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function rollbackRateLimitMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, RATE_LIMIT_MIGRATION_VERSION))) {
      return { version: RATE_LIMIT_MIGRATION_VERSION, applied: false };
    }
    const rollbackSql = withoutTransactionMarkers(await readFile(RATE_LIMIT_ROLLBACK_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, rollbackSql);
    await client.query("COMMIT");
    return { version: RATE_LIMIT_MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function checkRateLimitMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationCheck> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    const applied = await migrationWasApplied(client, RATE_LIMIT_MIGRATION_VERSION);
    const tables = await client.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'rate_limit_windows'`,
    );
    return {
      version: RATE_LIMIT_MIGRATION_VERSION,
      applied,
      requiredTableCount: tables.rowCount ?? 0,
      ledgerRecordPresent: applied,
    };
  } finally {
    await client.end();
  }
}

export async function applyAccountHeadingsMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, RATE_LIMIT_MIGRATION_VERSION))) {
      throw new Error("Rate-limit migration must be applied before account headings migration");
    }
    if (await migrationWasApplied(client, ACCOUNT_HEADINGS_MIGRATION_VERSION)) {
      return { version: ACCOUNT_HEADINGS_MIGRATION_VERSION, applied: false };
    }
    if (await hasPartialSchema(client, ["account_headings"])) {
      throw new Error("Database has account headings schema tables without a migration record");
    }
    const migrationSql = withoutTransactionMarkers(await readFile(ACCOUNT_HEADINGS_MIGRATION_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, migrationSql);
    await client.query("INSERT INTO ledgerharbour_schema_migrations (version) VALUES ($1)", [ACCOUNT_HEADINGS_MIGRATION_VERSION]);
    await client.query("COMMIT");
    return { version: ACCOUNT_HEADINGS_MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function rollbackAccountHeadingsMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, ACCOUNT_HEADINGS_MIGRATION_VERSION))) {
      return { version: ACCOUNT_HEADINGS_MIGRATION_VERSION, applied: false };
    }
    const rollbackSql = withoutTransactionMarkers(await readFile(ACCOUNT_HEADINGS_ROLLBACK_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, rollbackSql);
    await client.query("COMMIT");
    return { version: ACCOUNT_HEADINGS_MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function checkAccountHeadingsMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationCheck> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    const applied = await migrationWasApplied(client, ACCOUNT_HEADINGS_MIGRATION_VERSION);
    const tables = await client.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'account_headings'`,
    );
    return {
      version: ACCOUNT_HEADINGS_MIGRATION_VERSION,
      applied,
      requiredTableCount: tables.rowCount ?? 0,
      ledgerRecordPresent: applied,
    };
  } finally {
    await client.end();
  }
}

export async function applyBusinessTemplatesMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, ACCOUNT_HEADINGS_MIGRATION_VERSION))) {
      throw new Error("Account headings migration must be applied before business templates migration");
    }
    if (await migrationWasApplied(client, BUSINESS_TEMPLATES_MIGRATION_VERSION)) {
      return { version: BUSINESS_TEMPLATES_MIGRATION_VERSION, applied: false };
    }
    if (await hasPartialSchema(client, ["business_templates"])) {
      throw new Error("Database has business templates schema tables without a migration record");
    }
    const migrationSql = withoutTransactionMarkers(await readFile(BUSINESS_TEMPLATES_MIGRATION_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, migrationSql);
    await client.query("INSERT INTO ledgerharbour_schema_migrations (version) VALUES ($1)", [BUSINESS_TEMPLATES_MIGRATION_VERSION]);
    await client.query("COMMIT");
    return { version: BUSINESS_TEMPLATES_MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function rollbackBusinessTemplatesMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, BUSINESS_TEMPLATES_MIGRATION_VERSION))) {
      return { version: BUSINESS_TEMPLATES_MIGRATION_VERSION, applied: false };
    }
    const rollbackSql = withoutTransactionMarkers(await readFile(BUSINESS_TEMPLATES_ROLLBACK_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, rollbackSql);
    await client.query("COMMIT");
    return { version: BUSINESS_TEMPLATES_MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function checkBusinessTemplatesMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationCheck> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    const applied = await migrationWasApplied(client, BUSINESS_TEMPLATES_MIGRATION_VERSION);
    const tables = await client.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'business_templates'`,
    );
    return {
      version: BUSINESS_TEMPLATES_MIGRATION_VERSION,
      applied,
      requiredTableCount: tables.rowCount ?? 0,
      ledgerRecordPresent: applied,
    };
  } finally {
    await client.end();
  }
}

export async function applyMoneyMovementsMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, BUSINESS_TEMPLATES_MIGRATION_VERSION))) {
      throw new Error("Business templates migration must be applied before money movements migration");
    }
    if (await migrationWasApplied(client, MONEY_MOVEMENTS_MIGRATION_VERSION)) {
      return { version: MONEY_MOVEMENTS_MIGRATION_VERSION, applied: false };
    }
    if (await hasPartialSchema(client, [...MONEY_MOVEMENTS_REQUIRED_TABLES])) {
      throw new Error("Database has money movements schema tables without a migration record");
    }
    const migrationSql = withoutTransactionMarkers(await readFile(MONEY_MOVEMENTS_MIGRATION_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, migrationSql);
    await client.query("INSERT INTO ledgerharbour_schema_migrations (version) VALUES ($1)", [MONEY_MOVEMENTS_MIGRATION_VERSION]);
    await client.query("COMMIT");
    return { version: MONEY_MOVEMENTS_MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function rollbackMoneyMovementsMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, MONEY_MOVEMENTS_MIGRATION_VERSION))) {
      return { version: MONEY_MOVEMENTS_MIGRATION_VERSION, applied: false };
    }
    const rollbackSql = withoutTransactionMarkers(await readFile(MONEY_MOVEMENTS_ROLLBACK_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, rollbackSql);
    await client.query("COMMIT");
    return { version: MONEY_MOVEMENTS_MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function checkMoneyMovementsMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationCheck> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    const applied = await migrationWasApplied(client, MONEY_MOVEMENTS_MIGRATION_VERSION);
    const tables = await client.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
      [[...MONEY_MOVEMENTS_REQUIRED_TABLES]],
    );
    return {
      version: MONEY_MOVEMENTS_MIGRATION_VERSION,
      applied,
      requiredTableCount: tables.rowCount ?? 0,
      ledgerRecordPresent: applied,
    };
  } finally {
    await client.end();
  }
}

export async function applyInvoiceCodingsMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, MONEY_MOVEMENTS_MIGRATION_VERSION))) {
      throw new Error("Money movements migration must be applied before invoice codings migration");
    }
    if (await migrationWasApplied(client, INVOICE_CODINGS_MIGRATION_VERSION)) {
      return { version: INVOICE_CODINGS_MIGRATION_VERSION, applied: false };
    }
    if (await hasPartialSchema(client, ["invoice_codings"])) {
      throw new Error("Database has invoice codings schema tables without a migration record");
    }
    const migrationSql = withoutTransactionMarkers(await readFile(INVOICE_CODINGS_MIGRATION_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, migrationSql);
    await client.query("INSERT INTO ledgerharbour_schema_migrations (version) VALUES ($1)", [INVOICE_CODINGS_MIGRATION_VERSION]);
    await client.query("COMMIT");
    return { version: INVOICE_CODINGS_MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function rollbackInvoiceCodingsMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, INVOICE_CODINGS_MIGRATION_VERSION))) {
      return { version: INVOICE_CODINGS_MIGRATION_VERSION, applied: false };
    }
    const rollbackSql = withoutTransactionMarkers(await readFile(INVOICE_CODINGS_ROLLBACK_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, rollbackSql);
    await client.query("COMMIT");
    return { version: INVOICE_CODINGS_MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function checkInvoiceCodingsMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationCheck> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    const applied = await migrationWasApplied(client, INVOICE_CODINGS_MIGRATION_VERSION);
    const tables = await client.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'invoice_codings'`,
    );
    return {
      version: INVOICE_CODINGS_MIGRATION_VERSION,
      applied,
      requiredTableCount: tables.rowCount ?? 0,
      ledgerRecordPresent: applied,
    };
  } finally {
    await client.end();
  }
}

async function invoicePaymentColumnCount(client: MigrationClient): Promise<number> {
  const columns = await client.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'invoices' AND column_name = ANY($1::text[])`,
    [INVOICE_PAYMENTS_REQUIRED_COLUMNS],
  );
  return columns.rowCount ?? 0;
}

export async function applyInvoicePaymentsMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, INVOICE_CODINGS_MIGRATION_VERSION))) {
      throw new Error("Invoice codings migration must be applied before invoice payments migration");
    }
    if (await migrationWasApplied(client, INVOICE_PAYMENTS_MIGRATION_VERSION)) {
      return { version: INVOICE_PAYMENTS_MIGRATION_VERSION, applied: false };
    }
    if ((await invoicePaymentColumnCount(client)) > 0) {
      throw new Error("Database has invoice payments columns without a migration record");
    }
    const migrationSql = withoutTransactionMarkers(await readFile(INVOICE_PAYMENTS_MIGRATION_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, migrationSql);
    await client.query("INSERT INTO ledgerharbour_schema_migrations (version) VALUES ($1)", [INVOICE_PAYMENTS_MIGRATION_VERSION]);
    await client.query("COMMIT");
    return { version: INVOICE_PAYMENTS_MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function rollbackInvoicePaymentsMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationResult> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, INVOICE_PAYMENTS_MIGRATION_VERSION))) {
      return { version: INVOICE_PAYMENTS_MIGRATION_VERSION, applied: false };
    }
    const rollbackSql = withoutTransactionMarkers(await readFile(INVOICE_PAYMENTS_ROLLBACK_FILE, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, rollbackSql);
    await client.query("COMMIT");
    return { version: INVOICE_PAYMENTS_MIGRATION_VERSION, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function checkInvoicePaymentsMigration(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationCheck> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    const applied = await migrationWasApplied(client, INVOICE_PAYMENTS_MIGRATION_VERSION);
    return {
      version: INVOICE_PAYMENTS_MIGRATION_VERSION,
      applied,
      requiredTableCount: await invoicePaymentColumnCount(client),
      ledgerRecordPresent: applied,
    };
  } finally {
    await client.end();
  }
}

async function stepObjectCount(client: MigrationClient, step: MigrationStep): Promise<number> {
  let count = 0;
  if (step.tables.length > 0) {
    const tables = await client.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
      [[...step.tables]],
    );
    count += tables.rowCount ?? 0;
  }
  if (step.columns.length > 0) {
    const columns = await client.query<{ table_name: string; column_name: string }>(
      `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
      [[...new Set(step.columns.map(([table]) => table))]],
    );
    const present = new Set(columns.rows.map((row) => `${row.table_name}.${row.column_name}`));
    count += step.columns.filter(([table, column]) => present.has(`${table}.${column}`)).length;
  }
  if (step.enumValues) {
    const values = await client.query<{ enumlabel: string }>(
      `SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = $1 AND e.enumlabel = ANY($2::text[])`,
      [step.enumValues.type, [...step.enumValues.values]],
    );
    count += values.rowCount ?? 0;
  }
  return count;
}

async function applyStep(
  step: MigrationStep,
  config: MigrationConfig,
  clientFactory: MigrationClientFactory,
): Promise<MigrationResult> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, step.previousVersion))) {
      throw new Error(`${step.previousLabel} migration must be applied before ${step.label} migration`);
    }
    if (await migrationWasApplied(client, step.version)) {
      return { version: step.version, applied: false };
    }
    // Enum values cannot be dropped, so a step that adds only enum values may find them again and is idempotent (IF NOT EXISTS).
    if (!step.enumValues && (await stepObjectCount(client, step)) > 0) {
      throw new Error(`Database has ${step.label} schema objects without a migration record`);
    }
    const migrationSql = withoutTransactionMarkers(await readFile(step.file, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, migrationSql);
    await client.query("INSERT INTO ledgerharbour_schema_migrations (version) VALUES ($1)", [step.version]);
    await client.query("COMMIT");
    return { version: step.version, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

async function rollbackStep(
  step: MigrationStep,
  config: MigrationConfig,
  clientFactory: MigrationClientFactory,
): Promise<MigrationResult> {
  if (step.noRollback) return { version: step.version, applied: false };
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    if (!(await migrationWasApplied(client, step.version))) {
      return { version: step.version, applied: false };
    }
    const rollbackSql = withoutTransactionMarkers(await readFile(step.rollbackFile, "utf8"));
    await client.query("BEGIN");
    await executeMigration(client, rollbackSql);
    await client.query("COMMIT");
    return { version: step.version, applied: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

async function checkStep(
  step: MigrationStep,
  config: MigrationConfig,
  clientFactory: MigrationClientFactory,
): Promise<MigrationCheck> {
  const client = await clientFactory(config);
  try {
    await ensureMigrationTable(client);
    const applied = await migrationWasApplied(client, step.version);
    return {
      version: step.version,
      applied,
      requiredTableCount: await stepObjectCount(client, step),
      ledgerRecordPresent: applied,
    };
  } finally {
    await client.end();
  }
}

export const applyRulesProfileMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => applyStep(RULES_PROFILE_STEP, config, clientFactory);
export const rollbackRulesProfileMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => rollbackStep(RULES_PROFILE_STEP, config, clientFactory);
export const checkRulesProfileMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationCheck> => checkStep(RULES_PROFILE_STEP, config, clientFactory);

export const applyLedgerMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => applyStep(LEDGER_STEP, config, clientFactory);
export const rollbackLedgerMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => rollbackStep(LEDGER_STEP, config, clientFactory);
export const checkLedgerMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationCheck> => checkStep(LEDGER_STEP, config, clientFactory);

export const applyPurchasesMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => applyStep(PURCHASES_STEP, config, clientFactory);
export const rollbackPurchasesMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => rollbackStep(PURCHASES_STEP, config, clientFactory);
export const checkPurchasesMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationCheck> => checkStep(PURCHASES_STEP, config, clientFactory);

export const applyBankMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => applyStep(BANK_STEP, config, clientFactory);
export const rollbackBankMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => rollbackStep(BANK_STEP, config, clientFactory);
export const checkBankMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationCheck> => checkStep(BANK_STEP, config, clientFactory);

export const applySalesMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => applyStep(SALES_STEP, config, clientFactory);
export const rollbackSalesMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => rollbackStep(SALES_STEP, config, clientFactory);
export const checkSalesMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationCheck> => checkStep(SALES_STEP, config, clientFactory);

export const applyGstMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => applyStep(GST_STEP, config, clientFactory);
export const rollbackGstMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => rollbackStep(GST_STEP, config, clientFactory);
export const checkGstMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationCheck> => checkStep(GST_STEP, config, clientFactory);

export const applyYearEndMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => applyStep(YEAR_END_STEP, config, clientFactory);
export const rollbackYearEndMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => rollbackStep(YEAR_END_STEP, config, clientFactory);
export const checkYearEndMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationCheck> => checkStep(YEAR_END_STEP, config, clientFactory);

export const applyPayrollMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => applyStep(PAYROLL_STEP, config, clientFactory);
export const rollbackPayrollMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => rollbackStep(PAYROLL_STEP, config, clientFactory);
export const checkPayrollMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationCheck> => checkStep(PAYROLL_STEP, config, clientFactory);

export const applyFilingsMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => applyStep(FILINGS_STEP, config, clientFactory);
export const rollbackFilingsMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => rollbackStep(FILINGS_STEP, config, clientFactory);
export const checkFilingsMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationCheck> => checkStep(FILINGS_STEP, config, clientFactory);

export const applyRolesMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => applyStep(ROLES_STEP, config, clientFactory);
export const rollbackRolesMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => rollbackStep(ROLES_STEP, config, clientFactory);
export const checkRolesMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationCheck> => checkStep(ROLES_STEP, config, clientFactory);

export const applyMemberInvitationsMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => applyStep(MEMBER_INVITATIONS_STEP, config, clientFactory);
export const rollbackMemberInvitationsMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => rollbackStep(MEMBER_INVITATIONS_STEP, config, clientFactory);
export const checkMemberInvitationsMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationCheck> => checkStep(MEMBER_INVITATIONS_STEP, config, clientFactory);

export const applyIdempotencyKeysMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => applyStep(IDEMPOTENCY_KEYS_STEP, config, clientFactory);
export const rollbackIdempotencyKeysMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => rollbackStep(IDEMPOTENCY_KEYS_STEP, config, clientFactory);
export const checkIdempotencyKeysMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationCheck> => checkStep(IDEMPOTENCY_KEYS_STEP, config, clientFactory);

export const applyMoneyAccountSheetOptionalMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => applyStep(MONEY_ACCOUNT_SHEET_OPTIONAL_STEP, config, clientFactory);
export const rollbackMoneyAccountSheetOptionalMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => rollbackStep(MONEY_ACCOUNT_SHEET_OPTIONAL_STEP, config, clientFactory);
export const checkMoneyAccountSheetOptionalMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationCheck> => checkStep(MONEY_ACCOUNT_SHEET_OPTIONAL_STEP, config, clientFactory);
export const applyStatementReadingsMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => applyStep(STATEMENT_READINGS_STEP, config, clientFactory);
export const rollbackStatementReadingsMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => rollbackStep(STATEMENT_READINGS_STEP, config, clientFactory);
export const checkStatementReadingsMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationCheck> => checkStep(STATEMENT_READINGS_STEP, config, clientFactory);
export const applyWorkerJobsMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => applyStep(WORKER_JOBS_STEP, config, clientFactory);
export const rollbackWorkerJobsMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => rollbackStep(WORKER_JOBS_STEP, config, clientFactory);
export const checkWorkerJobsMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationCheck> => checkStep(WORKER_JOBS_STEP, config, clientFactory);
export const applyWorkerReaderSignalsMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => applyStep(WORKER_READER_SIGNALS_STEP, config, clientFactory);
export const rollbackWorkerReaderSignalsMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationResult> => rollbackStep(WORKER_READER_SIGNALS_STEP, config, clientFactory);
export const checkWorkerReaderSignalsMigration = (config: MigrationConfig, clientFactory: MigrationClientFactory = connect): Promise<MigrationCheck> => checkStep(WORKER_READER_SIGNALS_STEP, config, clientFactory);

export async function applyAllMigrations(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationSequence<MigrationResult>> {
  const initial = await applyInitialMigration(config, clientFactory);
  const platform = await applyPlatformControlPlaneMigration(config, clientFactory);
  const lifecycle = await applyBusinessLifecycleMigration(config, clientFactory);
  const membershipLifecycle = await applyMembershipLifecycleMigration(config, clientFactory);
  const projects = await applyProjectsMigration(config, clientFactory);
  const businessRequestAudit = await applyBusinessRequestAuditMigration(config, clientFactory);
  const rateLimit = await applyRateLimitMigration(config, clientFactory);
  const accountHeadings = await applyAccountHeadingsMigration(config, clientFactory);
  const businessTemplates = await applyBusinessTemplatesMigration(config, clientFactory);
  const moneyMovements = await applyMoneyMovementsMigration(config, clientFactory);
  const invoiceCodings = await applyInvoiceCodingsMigration(config, clientFactory);
  const invoicePayments = await applyInvoicePaymentsMigration(config, clientFactory);
  const rulesProfile = await applyRulesProfileMigration(config, clientFactory);
  const ledger = await applyLedgerMigration(config, clientFactory);
  const purchases = await applyPurchasesMigration(config, clientFactory);
  const bank = await applyBankMigration(config, clientFactory);
  const sales = await applySalesMigration(config, clientFactory);
  const gst = await applyGstMigration(config, clientFactory);
  const yearEnd = await applyYearEndMigration(config, clientFactory);
  const payroll = await applyPayrollMigration(config, clientFactory);
  const filings = await applyFilingsMigration(config, clientFactory);
  const roles = await applyRolesMigration(config, clientFactory);
  const memberInvitations = await applyMemberInvitationsMigration(config, clientFactory);
  const idempotencyKeys = await applyIdempotencyKeysMigration(config, clientFactory);
  const moneyAccountSheetOptional = await applyMoneyAccountSheetOptionalMigration(config, clientFactory);
  const statementReadings = await applyStatementReadingsMigration(config, clientFactory);
  const workerJobs = await applyWorkerJobsMigration(config, clientFactory);
  const workerReaderSignals = await applyWorkerReaderSignalsMigration(config, clientFactory);
  return {
    initial, platform, lifecycle, membershipLifecycle, projects, businessRequestAudit, rateLimit, accountHeadings, businessTemplates, moneyMovements, invoiceCodings, invoicePayments,
    rulesProfile, ledger, purchases, bank, sales, gst, yearEnd, payroll, filings, roles, memberInvitations, idempotencyKeys, moneyAccountSheetOptional, statementReadings, workerJobs, workerReaderSignals,
  };
}

export async function checkAllMigrations(
  config: MigrationConfig,
  clientFactory: MigrationClientFactory = connect,
): Promise<MigrationSequence<MigrationCheck>> {
  const initial = await checkInitialMigration(config, clientFactory);
  const platform = await checkPlatformControlPlaneMigration(config, clientFactory);
  const lifecycle = await checkBusinessLifecycleMigration(config, clientFactory);
  const membershipLifecycle = await checkMembershipLifecycleMigration(config, clientFactory);
  const projects = await checkProjectsMigration(config, clientFactory);
  const businessRequestAudit = await checkBusinessRequestAuditMigration(config, clientFactory);
  const rateLimit = await checkRateLimitMigration(config, clientFactory);
  const accountHeadings = await checkAccountHeadingsMigration(config, clientFactory);
  const businessTemplates = await checkBusinessTemplatesMigration(config, clientFactory);
  const moneyMovements = await checkMoneyMovementsMigration(config, clientFactory);
  const invoiceCodings = await checkInvoiceCodingsMigration(config, clientFactory);
  const invoicePayments = await checkInvoicePaymentsMigration(config, clientFactory);
  const rulesProfile = await checkRulesProfileMigration(config, clientFactory);
  const ledger = await checkLedgerMigration(config, clientFactory);
  const purchases = await checkPurchasesMigration(config, clientFactory);
  const bank = await checkBankMigration(config, clientFactory);
  const sales = await checkSalesMigration(config, clientFactory);
  const gst = await checkGstMigration(config, clientFactory);
  const yearEnd = await checkYearEndMigration(config, clientFactory);
  const payroll = await checkPayrollMigration(config, clientFactory);
  const filings = await checkFilingsMigration(config, clientFactory);
  const roles = await checkRolesMigration(config, clientFactory);
  const memberInvitations = await checkMemberInvitationsMigration(config, clientFactory);
  const idempotencyKeys = await checkIdempotencyKeysMigration(config, clientFactory);
  const moneyAccountSheetOptional = await checkMoneyAccountSheetOptionalMigration(config, clientFactory);
  const statementReadings = await checkStatementReadingsMigration(config, clientFactory);
  const workerJobs = await checkWorkerJobsMigration(config, clientFactory);
  const workerReaderSignals = await checkWorkerReaderSignalsMigration(config, clientFactory);
  assertRequiredMigrations(
    initial, platform, lifecycle, membershipLifecycle, projects, businessRequestAudit, rateLimit, accountHeadings, businessTemplates, moneyMovements, invoiceCodings, invoicePayments,
    rulesProfile, ledger, purchases, bank, sales, gst, yearEnd, payroll, filings, roles, memberInvitations, idempotencyKeys, moneyAccountSheetOptional, statementReadings, workerJobs, workerReaderSignals,
  );
  return {
    initial, platform, lifecycle, membershipLifecycle, projects, businessRequestAudit, rateLimit, accountHeadings, businessTemplates, moneyMovements, invoiceCodings, invoicePayments,
    rulesProfile, ledger, purchases, bank, sales, gst, yearEnd, payroll, filings, roles, memberInvitations, idempotencyKeys, moneyAccountSheetOptional, statementReadings, workerJobs, workerReaderSignals,
  };
}

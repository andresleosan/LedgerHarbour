import { Pool } from "pg";

import { sharedMemory } from "../shared/shared-memory";

import { createDbClient, type Database } from "../../db/client";
import { answerRepeatedReads } from "../../db/read-once";
import { resolveDefaultCurrencyRepository } from "../accounting/currency-service";
import { createPostgresCurrencyRepository } from "../accounting/postgres-currency-repository";
import { resolveDefaultHeadingRepository, type HeadingRepository } from "../accounting/heading-service";
import { createPostgresHeadingRepository } from "../accounting/postgres-heading-repository";
import { resolveDefaultTemplateRepository, type TemplateRepository } from "../accounting/template-service";
import { createPostgresTemplateRepository } from "../accounting/postgres-template-repository";
import { resolveDefaultMoneyRepository, type MoneyRepository } from "../accounting/money-repository";
import { createPostgresMoneyRepository } from "../accounting/postgres-money-repository";
import { resolveDefaultDocumentRepository, resolveDefaultInvoiceRepository } from "../invoices/invoice-service";
import { createPostgresInvoiceRepository } from "../invoices/postgres-invoice-repository";
import { resolveInvoiceCodingRepository, type InvoiceCodingRepository } from "../invoices/invoice-coding-repository";
import { createPostgresInvoiceCodingRepository } from "../invoices/postgres-invoice-coding-repository";
import { resolveDefaultJobRepository } from "../jobs/job-service";
import { createPostgresJobRepository } from "../jobs/postgres-job-repository";
import { createPostgresDocumentRepository } from "../documents/postgres-document-repository";
import { resolveDefaultStorage } from "../invoices/invoice-service";
import { createPostgresOnboardingRepository } from "../tenancy/postgres-tenancy-repository";
import { defaultOnboardingRepository, type OnboardingRepository } from "../tenancy/business-service";
import { createPostgresPlatformRepository, defaultPlatformRepository } from "../platform/platform-service";
import { createPostgresProjectRepository, defaultProjectRepository } from "../projects/project-service";
import type { ProjectRepository } from "../projects/project-repository";
import type { PlatformRepository } from "../platform/platform-repository";
import type { DocumentRepository } from "../documents/document-service";
import type { InvoiceRepository } from "../invoices/invoice-service";
import type { JobRepository } from "../jobs/job-service";
import type { CurrencyRepository } from "../accounting/currency-service";
import type { StorageAdapter } from "../documents/storage-adapter";
import type { LedgerStore, ChartReader } from "../ledger/contract";
import { resolveDefaultLedgerStore } from "../ledger/memory-ledger-store";
import { createLedgerChartReader } from "../ledger/chart-reader";
import { createPostgresLedgerStore } from "../ledger/postgres-ledger-store";
import type { ProfileReader } from "../profile/contract";
import { createProfileReader } from "../profile/reader";
import type { AllocationReader, AllocationWriter } from "../registry/contract";
import { createAllocationReader, createAllocationWriter } from "../bank/allocations";
import { createMemoryProfileRepository, createPostgresProfileRepository, type ProfileRepository } from "../profile/repository";
import { createMemoryLedgerRepository, createPostgresLedgerRepository, type LedgerRepository } from "../ledger/repository";
import { createMemoryPurchasesRepository, createPostgresPurchasesRepository, type PurchasesRepository } from "../purchases/repository";
import { createMemoryBankRepository, createPostgresBankRepository, type BankRepository } from "../bank/repository";
import { createMemoryStatementReadingRepository, createPostgresStatementReadingRepository, type StatementReadingRepository } from "../bank/reading-repository";
import { createMemoryAccountDetailsRepository, createPostgresAccountDetailsRepository, type AccountDetailsRepository } from "../bank/account-details";
import { createMemorySalesRepository, createPostgresSalesRepository, type SalesRepository } from "../sales/repository";
import { createMemoryGstRepository, createPostgresGstRepository, type GstRepository } from "../gst/repository";
import { createMemoryYearEndRepository, createPostgresYearEndRepository, type YearEndRepository } from "../yearend/repository";
import { createMemoryPayrollRepository, createPostgresPayrollRepository, type PayrollRepository } from "../payroll/repository";
import { createMemoryFilingRepository, createPostgresFilingRepository, type FilingRepository } from "../filings/repository";
import { createPostgresWorkerJobStore } from "../worker/postgres-store";
import { createMemoryWorkerJobStore, createWorkerQueue, createWorkerQueueState, type WorkerJobStore, type WorkerQueue } from "../worker/queue";
import { settleWorkerJob } from "../worker/settle";

export type PersistenceMode = "memory" | "postgres";

export type PersistenceContext = {
  mode: PersistenceMode;
  tenancyRepository: OnboardingRepository;
  platformRepository: PlatformRepository;
  projectRepository: ProjectRepository;
  documentRepository: DocumentRepository;
  invoiceRepository: InvoiceRepository;
  invoiceCodingRepository: InvoiceCodingRepository;
  jobRepository: JobRepository;
  currencyRepository: CurrencyRepository;
  headingRepository: HeadingRepository;
  templateRepository: TemplateRepository;
  moneyRepository: MoneyRepository;
  ledgerStore: LedgerStore;
  chartReader: ChartReader;
  profileReader: ProfileReader;
  allocationReader: AllocationReader;
  allocationWriter: AllocationWriter;
  profileRepository: ProfileRepository;
  ledgerRepository: LedgerRepository;
  purchasesRepository: PurchasesRepository;
  bankRepository: BankRepository;
  /** LH-080: statement PDFs waiting as proposals. */
  statementReadingRepository: StatementReadingRepository;
  /** LH-080: each account's bank name and encrypted number. */
  accountDetailsRepository: AccountDetailsRepository;
  salesRepository: SalesRepository;
  gstRepository: GstRepository;
  yearEndRepository: YearEndRepository;
  payrollRepository: PayrollRepository;
  filingRepository: FilingRepository;
  /** LH-082: jobs for the local reader. */
  workerQueue: WorkerQueue;
  storage: StorageAdapter;
  database?: Database;
  transaction?: <T>(operation: (tenancyRepository: OnboardingRepository) => Promise<T>) => Promise<T>;
  close(): Promise<void>;
};

export class PersistenceConfigurationError extends Error {
  readonly name = "PersistenceConfigurationError";
}

type PersistenceInput = {
  mode?: string;
  databaseUrl?: string;
  database?: Database;
};

const runtimeContexts = new Map<string, PersistenceContext>();
let runtimeContextKey: string | null = null;

/**
 * LH-082: the jobs live in memory or in PostgreSQL. With PostgreSQL several app processes share the queue: the reader's
 * last signal and a proposal's answer are in the database too, and this process's memory only answers sooner.
 */
function workerQueueOver(store: WorkerJobStore): WorkerQueue {
  return createWorkerQueue(store, {
    onEnd: settleWorkerJob,
    state: sharedMemory("workerQueueState", createWorkerQueueState),
  });
}

function memoryWorkerQueue(): WorkerQueue {
  return workerQueueOver(sharedMemory("workerJobs", createMemoryWorkerJobStore));
}

function configurationError(message: string): PersistenceConfigurationError {
  return new PersistenceConfigurationError(message);
}

function resolveMode(input: PersistenceInput): PersistenceMode {
  const mode = (input.mode ?? process.env.PERSISTENCE_MODE ?? "memory").trim().toLowerCase();
  if (mode !== "memory" && mode !== "postgres") {
    throw configurationError("Unsupported persistence mode.");
  }
  return mode;
}

function resolveDatabaseUrl(input: PersistenceInput): string | undefined {
  const value = input.databaseUrl ?? process.env.DATABASE_URL;
  const databaseUrl = typeof value === "string" ? value.trim() : "";
  return databaseUrl || undefined;
}

export function createPersistenceContext(input: PersistenceInput = {}): PersistenceContext {
  const mode = resolveMode(input);
  const storage = resolveDefaultStorage();

  if (mode === "memory") {
    const tenancyRepository = defaultOnboardingRepository;
    const moneyRepository = resolveDefaultMoneyRepository();
    const ledgerStore = resolveDefaultLedgerStore();
    const profileRepository = sharedMemory("profile", createMemoryProfileRepository);
    const ledgerRepository = createMemoryLedgerRepository();
    const bankRepository = createMemoryBankRepository();
    const profileReader = createProfileReader(profileRepository);
    return {
      mode,
      tenancyRepository,
      platformRepository: defaultPlatformRepository,
      projectRepository: defaultProjectRepository,
      documentRepository: resolveDefaultDocumentRepository(),
      invoiceRepository: resolveDefaultInvoiceRepository(),
      invoiceCodingRepository: resolveInvoiceCodingRepository(resolveDefaultInvoiceRepository()),
      jobRepository: resolveDefaultJobRepository(),
      currencyRepository: resolveDefaultCurrencyRepository(),
      headingRepository: resolveDefaultHeadingRepository(),
      templateRepository: resolveDefaultTemplateRepository(),
      moneyRepository,
      ledgerStore,
      chartReader: createLedgerChartReader(ledgerRepository, profileReader),
      profileReader,
      allocationReader: createAllocationReader(bankRepository, moneyRepository),
      allocationWriter: createAllocationWriter(bankRepository, { money: moneyRepository, ledger: ledgerStore, tenancy: tenancyRepository }),
      profileRepository,
      ledgerRepository,
      purchasesRepository: sharedMemory("purchases", createMemoryPurchasesRepository),
      bankRepository,
      statementReadingRepository: sharedMemory("statementReadings", createMemoryStatementReadingRepository),
      accountDetailsRepository: sharedMemory("accountDetails", createMemoryAccountDetailsRepository),
      salesRepository: sharedMemory("sales", createMemorySalesRepository),
      gstRepository: sharedMemory("gst", createMemoryGstRepository),
      yearEndRepository: sharedMemory("yearEnd", createMemoryYearEndRepository),
      payrollRepository: sharedMemory("payroll", createMemoryPayrollRepository),
      filingRepository: sharedMemory("filing", createMemoryFilingRepository),
      workerQueue: memoryWorkerQueue(),
      storage,
      close: async () => {},
    };
  }

  const databaseUrl = resolveDatabaseUrl(input);
  if (!input.database && !databaseUrl) {
    throw configurationError("DATABASE_URL is required for postgres persistence.");
  }

  if (input.database) {
    return postgresContext(input.database, undefined, storage);
  }

  // A new connection costs several journeys (network, encryption, password), so it outlives the ten seconds `pg` gives an idle
  // one: the owner's next tap finds it open. The database may close it first, which is no reason to stop the app.
  const pool = new Pool({ connectionString: databaseUrl, idleTimeoutMillis: 240_000, keepAlive: true });
  pool.on("error", (error) => console.error("database connection", error.message));
  return postgresContext(createDbClient(pool), pool, storage);
}

function postgresContext(database: Database, pool: Pool | undefined, storage: StorageAdapter): PersistenceContext {
  let closed = false;
  const client = pool ?? (database as { $client?: unknown }).$client;
  if (typeof client === "object" && client !== null) answerRepeatedReads(client);
  const tenancyRepository = createPostgresOnboardingRepository(database);
  const moneyRepository = createPostgresMoneyRepository(database);
  const ledgerStore = createPostgresLedgerStore(database);
  const profileRepository = createPostgresProfileRepository(database);
  const ledgerRepository = createPostgresLedgerRepository(database);
  const bankRepository = createPostgresBankRepository(database);
  const profileReader = createProfileReader(profileRepository);
  return {
    mode: "postgres",
    tenancyRepository,
    platformRepository: createPostgresPlatformRepository(database),
    projectRepository: createPostgresProjectRepository(database),
    documentRepository: createPostgresDocumentRepository(database),
    invoiceRepository: createPostgresInvoiceRepository(database),
    invoiceCodingRepository: createPostgresInvoiceCodingRepository(database),
    jobRepository: createPostgresJobRepository(database),
    currencyRepository: createPostgresCurrencyRepository(database),
    headingRepository: createPostgresHeadingRepository(database),
    templateRepository: createPostgresTemplateRepository(database),
    moneyRepository,
    ledgerStore,
    chartReader: createLedgerChartReader(ledgerRepository, profileReader),
    profileReader,
    allocationReader: createAllocationReader(bankRepository, moneyRepository),
    allocationWriter: createAllocationWriter(bankRepository, { money: moneyRepository, ledger: ledgerStore, tenancy: tenancyRepository }),
    profileRepository,
    ledgerRepository,
    purchasesRepository: createPostgresPurchasesRepository(database),
    bankRepository,
    statementReadingRepository: createPostgresStatementReadingRepository(database),
    accountDetailsRepository: createPostgresAccountDetailsRepository(database),
    salesRepository: createPostgresSalesRepository(database),
    gstRepository: createPostgresGstRepository(database),
    yearEndRepository: createPostgresYearEndRepository(database),
    payrollRepository: createPostgresPayrollRepository(database),
    filingRepository: createPostgresFilingRepository(database),
    workerQueue: workerQueueOver(createPostgresWorkerJobStore(database)),
    storage,
    database,
    transaction: async (operation) => {
      return createPostgresOnboardingRepository(database).transaction(operation);
    },
    close: async () => {
      if (!pool || closed) return;
      closed = true;
      await pool.end();
    },
  };
}

export function getPersistenceContext(): PersistenceContext {
  const mode = resolveMode({});
  const databaseUrl = mode === "postgres" ? resolveDatabaseUrl({}) ?? "" : "";
  const key = `${mode}:${databaseUrl}`;
  if (runtimeContextKey !== null && runtimeContextKey !== key) {
    const staleContexts = [...runtimeContexts.values()];
    runtimeContexts.clear();
    for (const staleContext of staleContexts) void staleContext.close().catch(() => {});
  }
  const existing = runtimeContexts.get(key);
  if (existing) return existing;

  const context = createPersistenceContext({ mode, databaseUrl: databaseUrl || undefined });
  runtimeContexts.set(key, context);
  runtimeContextKey = key;
  return context;
}

export async function resetPersistenceContextForTests(): Promise<void> {
  const contexts = [...runtimeContexts.values()];
  runtimeContexts.clear();
  runtimeContextKey = null;
  await Promise.all(contexts.map((context) => context.close()));
}

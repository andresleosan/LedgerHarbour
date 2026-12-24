import { askAhead } from "../../db/transaction-scope";
import { resolveOnboardingActor, type OnboardingActor, type OnboardingRepository } from "../tenancy/business-service";
import { requireBusinessOperational } from "../tenancy/business-lifecycle-service";
import { createTenantContext } from "../tenancy/tenant-context";
import { requireCapability } from "../permissions/authorize";
import type { BusinessId, UserId } from "../tenancy/types";
import type { HeadingRepository } from "../accounting/heading-service";
import type { MoneyRepository } from "../accounting/money-repository";
import type { ChartReader, LedgerStore } from "../ledger/contract";
import type { ProfileReader } from "../profile/contract";
import type { AllocationReader, AllocationWriter } from "../registry/contract";
import type { PersistenceContext } from "../persistence/repository-factory";
import { contactIdForCustomer } from "../purchases/customer-contact";
import { isClientKey } from "../shared/client-key";
import { decryptIdentifier } from "../security/identifier-crypto";
import type { SalesRepository } from "./repository";
import { SalesError } from "./types";

export interface SalesDependencies {
  tenancy: OnboardingRepository;
  sales: SalesRepository;
  ledger: LedgerStore;
  chart: ChartReader;
  profile: ProfileReader;
  money: MoneyRepository;
  headings: HeadingRepository;
  allocationReader: AllocationReader;
  allocationWriter: AllocationWriter;
  /**
   * The business's own GST number, shown on its tax invoices; read from the profile identifiers (see `salesLookupsFrom`).
   * A registered business without one cannot issue a tax invoice.
   */
  supplierGstNumber?: (businessId: BusinessId) => Promise<string | null>;
  /**
   * Finds or creates the customer as a purchases contact so the debtors lines carry `contactId` for ageing
   * (see `salesLookupsFrom`). Without it only an invoice given a `contactId` is grouped by customer.
   */
  customerContactId?: (businessId: BusinessId, customerName: string) => Promise<string | null>;
  /** ISO date of today; the clock when absent. */
  today?: () => string;
}

/** The runtime wiring of the two lookups: the business's own GST number from the profile, and the customer as a purchases contact. */
export function salesLookupsFrom(persistence: Pick<PersistenceContext, "profileRepository" | "purchasesRepository">): Pick<SalesDependencies, "supplierGstNumber" | "customerContactId"> {
  return {
    supplierGstNumber: async (businessId) => {
      const stored = (await persistence.profileRepository.findProfile(businessId))?.identifiers.gstNumber;
      return stored ? decryptIdentifier(stored) : null;
    },
    customerContactId: (businessId, customerName) => contactIdForCustomer(persistence.purchasesRepository, businessId, customerName),
  };
}

export function salesDependenciesFrom(persistence: PersistenceContext, extra: Pick<SalesDependencies, "supplierGstNumber" | "customerContactId" | "today"> = {}): SalesDependencies {
  return {
    ...salesLookupsFrom(persistence),
    tenancy: persistence.tenancyRepository,
    sales: persistence.salesRepository,
    ledger: persistence.ledgerStore,
    chart: persistence.chartReader,
    profile: persistence.profileReader,
    money: persistence.moneyRepository,
    headings: persistence.headingRepository,
    allocationReader: persistence.allocationReader,
    allocationWriter: persistence.allocationWriter,
    ...extra,
  };
}

export const todayOf = (deps: Pick<SalesDependencies, "today">): string => deps.today?.() ?? new Date().toISOString().slice(0, 10);

export interface AuthorizedContext {
  businessId: BusinessId;
  actorId: UserId;
}

/** Resolves the actor and requires an active membership with the capability, or a business that is not operational is refused. */
export async function authorize(
  businessId: unknown,
  actor: OnboardingActor,
  deps: Pick<SalesDependencies, "tenancy">,
  capability: "read_finance" | "edit_finance",
): Promise<AuthorizedContext> {
  const actorId = await resolveOnboardingActor(deps.tenancy, actor);
  if (typeof businessId !== "string" || !businessId.trim()) throw new SalesError("BUSINESS_ACCESS_DENIED");
  let membership;
  try {
    const asked = askAhead(() => createTenantContext(deps.tenancy).getMembership(actorId, businessId as BusinessId));
    await requireBusinessOperational(deps.tenancy, businessId as BusinessId);
    membership = await asked();
  } catch {
    throw new SalesError("BUSINESS_ACCESS_DENIED");
  }
  if (!membership || membership.status !== "active" || !membership.isActive) throw new SalesError("BUSINESS_ACCESS_DENIED");
  try {
    requireCapability(membership, capability);
  } catch {
    throw new SalesError("INSUFFICIENT_CAPABILITY");
  }
  return { businessId: businessId as BusinessId, actorId };
}

export async function audit(
  deps: Pick<SalesDependencies, "tenancy">,
  context: AuthorizedContext,
  event: { type: string; entityId: string; metadata?: Record<string, unknown> },
): Promise<void> {
  await deps.tenancy.transaction((transaction) => transaction.appendAuditEvent({ businessId: context.businessId, actorId: context.actorId, ...event }));
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isoDate(value: unknown): string {
  const match = typeof value === "string" ? ISO_DATE.exec(value) : null;
  if (!match) throw new SalesError("INVALID_SALES_REQUEST", "date");
  const [year, month, day] = match.slice(1).map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) throw new SalesError("INVALID_SALES_REQUEST", "date");
  return value as string;
}

/** The optional client key of a create: null when the request carried none. */
export function optionalClientKey(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (!isClientKey(value)) throw new SalesError("INVALID_SALES_REQUEST", "clientKey");
  return value;
}

export function positivePence(value: unknown, field: string, options: { allowZero?: boolean } = {}): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || (value === 0 && !options.allowZero)) throw new SalesError("INVALID_SALES_REQUEST", field);
  return value;
}

export function boundedText(value: unknown, field: string, max: number, options: { optional?: boolean } = {}): string | null {
  if (value === undefined || value === null || value === "") {
    if (options.optional) return null;
    throw new SalesError("INVALID_SALES_REQUEST", field);
  }
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed || trimmed.length > max) throw new SalesError("INVALID_SALES_REQUEST", field);
  return trimmed;
}

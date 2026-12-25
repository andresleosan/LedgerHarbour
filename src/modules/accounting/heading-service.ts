import { randomUUID } from "node:crypto";
import { defaultOnboardingRepository, type OnboardingRepository } from "../tenancy/business-service";
import { BusinessLifecycleError, LIFECYCLE_ERROR_CODES, requireOperationalMembership } from "../tenancy/business-lifecycle-service";
import { AuthorizationError, requireCapability } from "../permissions/authorize";
import type { Capability } from "../permissions/capabilities";
import type { BusinessId, UserId } from "../tenancy/types";
import { resolveOnboardingActor, type OnboardingActor } from "../tenancy/business-service";
import { STANDARD_HEADING_POSITION, isStandardHeading } from "./standard-heading";
import { isPlaceholderName, matchHeadings, type HeadingRenameQuestion, type HeadingRenames } from "./heading-match";

export const HEADING_GROUPS = ["income", "cost_of_sales", "expenses", "assets", "liabilities", "equity"] as const;
export type HeadingGroup = (typeof HEADING_GROUPS)[number];
export const HEADING_VALUE_TYPES = ["text", "number"] as const;
export type HeadingValueType = (typeof HEADING_VALUE_TYPES)[number];
export const TEMPLATE_BLOCKED_REASONS = ["blank_heading", "marked_do_not_use", "total_not_read", "total_read_twice", "truncated_formula"] as const;
export type TemplateBlockedReason = (typeof TEMPLATE_BLOCKED_REASONS)[number];
export type HeadingBlockedReason = TemplateBlockedReason | "missing_from_template";

/** Heading as produced by the template reader; accepted structurally. */
export interface TemplateHeadingInput {
  position: number;
  templateValue: string;
  valueType: HeadingValueType;
  group: HeadingGroup;
  order: number;
  blockedReason: TemplateBlockedReason | null;
}

export interface AccountHeading {
  id: string;
  businessId: BusinessId;
  position: number;
  templateValue: string;
  valueType: HeadingValueType;
  group: HeadingGroup;
  sortOrder: number;
  displayName: string;
  isActive: boolean;
  blockedReason: HeadingBlockedReason | null;
  createdAt: string;
  updatedAt: string;
}

export { STANDARD_HEADING_POSITION, isStandardHeading } from "./standard-heading";

export interface HeadingImportResult {
  inserted: number;
  updated: number;
  unchanged: number;
  missing: number;
  headings: AccountHeading[];
}

export const HEADING_ERROR_CODES = {
  INVALID_HEADING: "INVALID_HEADING",
  INVALID_HEADING_IMPORT: "INVALID_HEADING_IMPORT",
  HEADING_NOT_FOUND: "HEADING_NOT_FOUND",
  HEADING_BLOCKED: "HEADING_BLOCKED",
  BUSINESS_ACCESS_DENIED: "BUSINESS_ACCESS_DENIED",
  INACTIVE_BUSINESS: "INACTIVE_BUSINESS",
  INSUFFICIENT_CAPABILITY: "INSUFFICIENT_CAPABILITY",
  HEADING_REPOSITORY_CONFLICT: "HEADING_REPOSITORY_CONFLICT",
} as const;

export type HeadingErrorCode = (typeof HEADING_ERROR_CODES)[keyof typeof HEADING_ERROR_CODES];

const messages: Record<HeadingErrorCode, string> = {
  INVALID_HEADING: "The heading details are invalid.",
  INVALID_HEADING_IMPORT: "The template headings are invalid.",
  HEADING_NOT_FOUND: "Heading not found.",
  HEADING_BLOCKED: "This heading is blocked by the template and cannot be used.",
  BUSINESS_ACCESS_DENIED: "Business access denied.",
  INACTIVE_BUSINESS: "This business is inactive.",
  INSUFFICIENT_CAPABILITY: "You do not have permission to manage headings.",
  HEADING_REPOSITORY_CONFLICT: "The heading changed elsewhere.",
};

export class HeadingError extends Error {
  readonly name = "HeadingError";

  constructor(readonly code: HeadingErrorCode) {
    super(messages[code]);
  }
}

export interface HeadingRepository {
  transaction<T>(operation: () => Promise<T>): Promise<T>;
  create(heading: AccountHeading): Promise<AccountHeading>;
  update(heading: AccountHeading, businessId: BusinessId): Promise<AccountHeading>;
  findById(id: string, businessId: BusinessId): Promise<AccountHeading | null>;
  /** Ordered by sort order, then position. */
  listByBusinessId(businessId: BusinessId): Promise<AccountHeading[]>;
}

export interface InMemoryHeadingRepository extends HeadingRepository {
  readonly headings: Map<string, AccountHeading>;
}

export function compareHeadings(left: AccountHeading, right: AccountHeading): number {
  return left.sortOrder - right.sortOrder || left.position - right.position;
}

class MemoryHeadingRepository implements InMemoryHeadingRepository {
  readonly headings = new Map<string, AccountHeading>();
  private tail: Promise<void> = Promise.resolve();

  async transaction<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.tail;
    let release!: () => void;
    this.tail = new Promise((resolve) => { release = resolve; });
    await previous;
    const snapshot = new Map([...this.headings].map(([id, heading]) => [id, { ...heading }]));
    try {
      return await operation();
    } catch (error) {
      this.headings.clear();
      snapshot.forEach((heading, id) => this.headings.set(id, heading));
      throw error;
    } finally {
      release();
    }
  }

  async create(heading: AccountHeading): Promise<AccountHeading> {
    const duplicate = [...this.headings.values()].some((stored) => stored.id === heading.id || (stored.businessId === heading.businessId && stored.position === heading.position));
    if (duplicate) throw new HeadingError(HEADING_ERROR_CODES.HEADING_REPOSITORY_CONFLICT);
    this.headings.set(heading.id, { ...heading });
    return { ...heading };
  }

  async update(heading: AccountHeading, businessId: BusinessId): Promise<AccountHeading> {
    if (heading.businessId !== businessId || this.headings.get(heading.id)?.businessId !== businessId) throw new HeadingError(HEADING_ERROR_CODES.HEADING_NOT_FOUND);
    if ([...this.headings.values()].some((stored) => stored.id !== heading.id && stored.businessId === businessId && stored.position === heading.position)) throw new HeadingError(HEADING_ERROR_CODES.HEADING_REPOSITORY_CONFLICT);
    this.headings.set(heading.id, { ...heading });
    return { ...heading };
  }

  async findById(id: string, businessId: BusinessId): Promise<AccountHeading | null> {
    const heading = this.headings.get(id);
    return heading?.businessId === businessId ? { ...heading } : null;
  }

  async listByBusinessId(businessId: BusinessId): Promise<AccountHeading[]> {
    return [...this.headings.values()].filter((heading) => heading.businessId === businessId).sort(compareHeadings).map((heading) => ({ ...heading }));
  }
}

export function createHeadingRepository(): InMemoryHeadingRepository {
  return new MemoryHeadingRepository();
}

const HEADING_REPOSITORY_KEY = Symbol.for("ledgerharbour.lh014.headingRepository");
type GlobalState = typeof globalThis & { [key: symbol]: unknown };

export function resolveDefaultHeadingRepository(): HeadingRepository {
  const state = globalThis as GlobalState;
  const existing = state[HEADING_REPOSITORY_KEY] as HeadingRepository | undefined;
  if (existing && typeof existing.findById === "function" && typeof existing.listByBusinessId === "function") return existing;
  const repository = createHeadingRepository();
  Object.defineProperty(state, HEADING_REPOSITORY_KEY, { configurable: false, enumerable: false, writable: false, value: repository });
  return repository;
}

export interface HeadingDependencies {
  tenancyRepository?: OnboardingRepository;
  headings?: HeadingRepository;
}

function mapBoundaryError(error: unknown): HeadingError {
  if (error instanceof HeadingError) return error;
  if (error instanceof BusinessLifecycleError && error.code === LIFECYCLE_ERROR_CODES.INACTIVE_BUSINESS) return new HeadingError(HEADING_ERROR_CODES.INACTIVE_BUSINESS);
  if (error instanceof BusinessLifecycleError) return new HeadingError(HEADING_ERROR_CODES.BUSINESS_ACCESS_DENIED);
  if (error instanceof AuthorizationError) return new HeadingError(error.code === "CAPABILITY_REQUIRED" ? HEADING_ERROR_CODES.INSUFFICIENT_CAPABILITY : HEADING_ERROR_CODES.BUSINESS_ACCESS_DENIED);
  return new HeadingError(HEADING_ERROR_CODES.HEADING_REPOSITORY_CONFLICT);
}

export async function requireHeadingCapability(businessId: BusinessId, actorId: UserId, repository: OnboardingRepository, capability: Capability): Promise<void> {
  try {
    const membership = await requireOperationalMembership(repository, actorId, businessId);
    requireCapability(membership, capability);
  } catch (error) {
    throw mapBoundaryError(error);
  }
}

function validateBusinessId(value: unknown): BusinessId {
  if (typeof value !== "string" || !value.trim()) throw new HeadingError(HEADING_ERROR_CODES.INVALID_HEADING);
  return value as BusinessId;
}

function defaultDisplayName(templateValue: string, position: number): string {
  return templateValue.trim().slice(0, 100) || `Heading ${position}`;
}

export function validateHeadingImport(headings: unknown): TemplateHeadingInput[] {
  if (!Array.isArray(headings) || headings.length === 0) throw new HeadingError(HEADING_ERROR_CODES.INVALID_HEADING_IMPORT);
  const positions = new Set<number>();
  for (const heading of headings as TemplateHeadingInput[]) {
    const valid = typeof heading === "object" && heading !== null
      && Number.isInteger(heading.position) && heading.position > 0 && !positions.has(heading.position)
      && typeof heading.templateValue === "string"
      && HEADING_VALUE_TYPES.includes(heading.valueType)
      && HEADING_GROUPS.includes(heading.group)
      && Number.isInteger(heading.order)
      && (heading.blockedReason === null || TEMPLATE_BLOCKED_REASONS.includes(heading.blockedReason));
    if (!valid) throw new HeadingError(HEADING_ERROR_CODES.INVALID_HEADING_IMPORT);
    positions.add(heading.position);
  }
  return headings as TemplateHeadingInput[];
}

function validateDisplayName(value: unknown): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || name.length > 100) throw new HeadingError(HEADING_ERROR_CODES.INVALID_HEADING);
  return name;
}

function resolveDependencies(dependencies: HeadingDependencies) {
  return {
    tenancy: dependencies.tenancyRepository ?? defaultOnboardingRepository,
    headings: dependencies.headings ?? resolveDefaultHeadingRepository(),
  };
}

export async function listHeadings(businessId: BusinessId, actor: OnboardingActor, dependencies: HeadingDependencies = {}): Promise<AccountHeading[]> {
  const { tenancy, headings } = resolveDependencies(dependencies);
  const actorId = await resolveOnboardingActor(tenancy, actor);
  await requireHeadingCapability(validateBusinessId(businessId), actorId, tenancy, "read_finance");
  try {
    return await headings.listByBusinessId(businessId);
  } catch (error) {
    throw mapBoundaryError(error);
  }
}

/** The new workbook has other names for categories already in use: nothing is written until the person says which is which. */
export class HeadingRenameError extends Error {
  readonly name = "HeadingRenameError";
  readonly code = "HEADINGS_RENAMED";
  constructor(readonly question: HeadingRenameQuestion) {
    super("Some categories in use have another name in the new workbook.");
  }
}

/** Headings with no column of their own (their name is gone and its column has another) wait above any sheet column. */
const PARKED_POSITION = 20_000;

/**
 * Applies the template import rules: each heading keeps its identity by its name (see `matchHeadings`), wherever its column is
 * now, and those the workbook no longer has are deactivated. `used` are the headings something stands on; losing the name of
 * one is asked about (`HeadingRenameError`) unless `renames` answers. Callers run it inside a heading repository transaction
 * and write their own audit event.
 */
export async function applyHeadingImport(headings: HeadingRepository, businessId: BusinessId, incoming: TemplateHeadingInput[], now: string, options: { used?: ReadonlySet<string>; renames?: HeadingRenames } = {}): Promise<{ inserted: number; updated: number; unchanged: number; missing: number }> {
  const stored = (await headings.listByBusinessId(businessId)).filter((heading) => !isStandardHeading(heading));
  const isCustomised = (heading: AccountHeading) => heading.displayName !== defaultDisplayName(heading.templateValue, heading.position);
  const { matched, question } = matchHeadings(stored, incoming, options.used ?? new Set(), options.renames);
  if (question) throw new HeadingRenameError(question);

  // Positions are unique: whoever leaves a column goes above the sheet first, so the one that takes it finds it free.
  const positions = new Set(stored.map((heading) => heading.position));
  let parked = PARKED_POSITION;
  const park = () => { while (positions.has(parked)) parked += 1; positions.add(parked); if (parked >= STANDARD_HEADING_POSITION) throw new HeadingError(HEADING_ERROR_CODES.INVALID_HEADING_IMPORT); return parked; };
  const columns = new Set(incoming.map((item) => item.position));
  const staying = new Set([...matched].filter(([position, heading]) => position === heading.position).map(([, heading]) => heading.id));
  for (const heading of stored) {
    if (columns.has(heading.position) && !staying.has(heading.id)) await headings.update({ ...heading, position: park() }, businessId);
  }

  let inserted = 0;
  let updated = 0;
  let unchanged = 0;
  let missing = 0;
  for (const item of incoming) {
    const existing = matched.get(item.position);
    const fields = { position: item.position, templateValue: item.templateValue, valueType: item.valueType, group: item.group, sortOrder: item.order, blockedReason: item.blockedReason, updatedAt: now };
    if (!existing) {
      await headings.create({
        ...fields,
        id: randomUUID(),
        businessId,
        displayName: defaultDisplayName(item.templateValue, item.position),
        isActive: item.blockedReason === null && !isPlaceholderName(item),
        createdAt: now,
      });
      inserted += 1;
      continue;
    }
    const next: AccountHeading = {
      ...existing,
      ...fields,
      displayName: isCustomised(existing) ? existing.displayName : defaultDisplayName(item.templateValue, item.position),
      // Back in the workbook after an import without it: in use again.
      isActive: item.blockedReason === null && (existing.isActive || (existing.blockedReason === "missing_from_template" && !isPlaceholderName(item))),
    };
    const changed = (Object.keys(next) as (keyof AccountHeading)[]).filter((key) => key !== "updatedAt" && next[key] !== existing[key]);
    // Only a heading whose stored fields change is rewritten; one that only moved to another column is not counted as updated
    // (a nameless one shows its column as its name).
    if (changed.length > 0) await headings.update(next, businessId);
    if (changed.some((key) => key !== "position" && key !== "sortOrder" && !(key === "displayName" && !item.templateValue.trim()))) updated += 1;
    else unchanged += 1;
  }
  const kept = new Set([...matched.values()].map((heading) => heading.id));
  for (const absent of stored.filter((heading) => !kept.has(heading.id))) {
    const current = await headings.findById(absent.id, businessId);
    await headings.update({ ...absent, position: current?.position ?? absent.position, isActive: false, blockedReason: "missing_from_template", updatedAt: now }, businessId);
    missing += 1;
  }
  return { inserted, updated, unchanged, missing };
}

export async function importHeadings(businessId: BusinessId, input: TemplateHeadingInput[], actor: OnboardingActor, dependencies: HeadingDependencies = {}): Promise<HeadingImportResult> {
  const { tenancy, headings } = resolveDependencies(dependencies);
  const actorId = await resolveOnboardingActor(tenancy, actor);
  validateBusinessId(businessId);
  const incoming = validateHeadingImport(input);
  await requireHeadingCapability(businessId, actorId, tenancy, "edit_finance");
  const now = new Date().toISOString();
  try {
    return await headings.transaction(async () => {
      const { inserted, updated, unchanged, missing } = await applyHeadingImport(headings, businessId, incoming, now);
      await tenancy.transaction((transaction) => transaction.appendAuditEvent({ businessId, actorId, type: "account_heading_imported", entityId: businessId, metadata: { inserted, updated, unchanged, missing } }));
      return { inserted, updated, unchanged, missing, headings: await headings.listByBusinessId(businessId) };
    });
  } catch (error) {
    throw mapBoundaryError(error);
  }
}

async function changeHeading(
  businessId: BusinessId,
  headingId: string,
  actor: OnboardingActor,
  dependencies: HeadingDependencies,
  change: (heading: AccountHeading) => { heading: AccountHeading; auditType: string },
): Promise<AccountHeading> {
  const { tenancy, headings } = resolveDependencies(dependencies);
  const actorId = await resolveOnboardingActor(tenancy, actor);
  await requireHeadingCapability(validateBusinessId(businessId), actorId, tenancy, "edit_finance");
  try {
    return await headings.transaction(async () => {
      const current = typeof headingId === "string" ? await headings.findById(headingId, businessId) : null;
      if (!current) throw new HeadingError(HEADING_ERROR_CODES.HEADING_NOT_FOUND);
      const { heading, auditType } = change(current);
      const saved = await headings.update({ ...heading, updatedAt: new Date().toISOString() }, businessId);
      await tenancy.transaction((transaction) => transaction.appendAuditEvent({ businessId, actorId, type: auditType, entityId: saved.id }));
      return saved;
    });
  } catch (error) {
    throw mapBoundaryError(error);
  }
}

export async function renameHeading(businessId: BusinessId, headingId: string, displayName: string, actor: OnboardingActor, dependencies: HeadingDependencies = {}): Promise<AccountHeading> {
  const name = validateDisplayName(displayName);
  return changeHeading(businessId, headingId, actor, dependencies, (heading) => ({ heading: { ...heading, displayName: name }, auditType: "account_heading_renamed" }));
}

export async function setHeadingActive(businessId: BusinessId, headingId: string, isActive: boolean, actor: OnboardingActor, dependencies: HeadingDependencies = {}): Promise<AccountHeading> {
  if (typeof isActive !== "boolean") throw new HeadingError(HEADING_ERROR_CODES.INVALID_HEADING);
  return changeHeading(businessId, headingId, actor, dependencies, (heading) => {
    if (isActive && heading.blockedReason !== null) throw new HeadingError(HEADING_ERROR_CODES.HEADING_BLOCKED);
    return { heading: { ...heading, isActive }, auditType: isActive ? "account_heading_activated" : "account_heading_deactivated" };
  });
}

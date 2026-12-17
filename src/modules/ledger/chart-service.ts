import { randomUUID } from "node:crypto";

import { HEADING_ERROR_CODES } from "../accounting/heading-service";
import { isStandardHeading } from "../accounting/standard-heading";
import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import type { StoredAccount } from "./account-seed";
import { BANK_PREFIX } from "./account-seed";
import { LedgerServiceError, requireLedgerCapability } from "./ledger-access";
import { runtimeLedgerDeps, type LedgerDeps } from "./ledger-deps";

const MAX_NAME = 100;

function cleanName(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > MAX_NAME) throw new LedgerServiceError("INVALID_REQUEST");
  return value.trim();
}

const sameName = (left: string, right: string) => left.trim().toLowerCase() === right.trim().toLowerCase();

export async function chartOf(d: LedgerDeps, businessId: BusinessId): Promise<StoredAccount[]> {
  const profile = await d.profiles.profileAt(businessId, d.today());
  await d.repository.ensureChart(businessId, profile.legalForm);
  return d.repository.listAccounts(businessId);
}

export interface ChartView {
  /** Categories the owner sees: bank and cash accounts follow their money accounts and are not listed. */
  accounts: StoredAccount[];
  /** Heading id to account key. */
  headingMap: Record<string, string>;
}

export async function listChart(businessId: BusinessId, actor: OnboardingActor, deps?: LedgerDeps): Promise<ChartView> {
  const d = deps ?? (await runtimeLedgerDeps());
  await requireLedgerCapability(businessId, actor, d.tenancy, "read_finance");
  const accounts = (await chartOf(d, businessId)).filter((account) => !account.key.startsWith(BANK_PREFIX));
  return { accounts, headingMap: Object.fromEntries(await d.repository.listHeadingMap(businessId)) };
}

function slug(name: string): string {
  return name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "category";
}

/**
 * The owner renames a category; the key every entry points at never changes. The standard category made from it takes
 * the new name too, as that is the name shown when sorting; a workbook heading connected to it keeps the workbook's.
 */
export async function renameAccount(businessId: BusinessId, key: string, name: unknown, actor: OnboardingActor, deps?: LedgerDeps): Promise<StoredAccount> {
  const d = deps ?? (await runtimeLedgerDeps());
  const actorId = await requireLedgerCapability(businessId, actor, d.tenancy, "edit_finance");
  const clean = cleanName(name);
  if (key.startsWith(BANK_PREFIX)) throw new LedgerServiceError("INVALID_REQUEST");
  const chart = await chartOf(d, businessId);
  if (chart.some((account) => account.key !== key && account.isActive && !account.key.startsWith(BANK_PREFIX) && sameName(account.name, clean))) throw new LedgerServiceError("CONFLICT");
  const renamed = await d.headings.transaction(async () => {
    const account = await d.repository.renameAccount(businessId, key, clean);
    if (!account) throw new LedgerServiceError("NOT_FOUND");
    const now = new Date().toISOString();
    for (const heading of await d.headings.listByBusinessId(businessId)) {
      if (isStandardHeading(heading) && heading.templateValue === key) await d.headings.update({ ...heading, displayName: clean, updatedAt: now }, businessId);
    }
    return account;
  });
  await d.tenancy.appendAuditEvent({ businessId, actorId, type: "ledger_account_renamed", entityId: key, metadata: {} });
  return renamed;
}

/**
 * A category of the owner's own under an existing one; it takes the parent's type, report line and form field. Under a
 * standard category (a business without the workbook) it becomes a standard category too, mapped to it, so it can be
 * chosen when sorting; under a workbook heading or a balance-sheet account it waits to be mapped like any account.
 */
export async function addAccount(businessId: BusinessId, input: { name: unknown; parentKey: unknown }, actor: OnboardingActor, deps?: LedgerDeps): Promise<StoredAccount> {
  const d = deps ?? (await runtimeLedgerDeps());
  const actorId = await requireLedgerCapability(businessId, actor, d.tenancy, "edit_finance");
  const name = cleanName(input?.name);
  const parentKey = input?.parentKey;
  if (typeof parentKey !== "string" || parentKey.startsWith(BANK_PREFIX)) throw new LedgerServiceError("INVALID_REQUEST");
  // A request at the same moment that took the same key or heading position rolls this one back; the next try sees what it made.
  // ponytail: three tries cover one owner's clicks; a busier business would need a lock per business.
  for (let attempt = 1; ; attempt += 1) {
    let created: StoredAccount;
    try {
      created = await d.headings.transaction(() => insertCategory(d, businessId, name, parentKey));
    } catch (error) {
      if (attempt === 3 || (error as { code?: unknown } | undefined)?.code !== HEADING_ERROR_CODES.HEADING_REPOSITORY_CONFLICT) throw error;
      continue;
    }
    await d.tenancy.appendAuditEvent({ businessId, actorId, type: "ledger_account_added", entityId: created.key, metadata: { parentKey } });
    return created;
  }
}

/** Runs inside one transaction. The heading goes first: the memory store rolls back only headings, so a retry never finds half of it. */
async function insertCategory(d: LedgerDeps, businessId: BusinessId, name: string, parentKey: string): Promise<StoredAccount> {
  const chart = await chartOf(d, businessId);
  const parent = chart.find((account) => account.key === parentKey && account.isActive);
  if (!parent) throw new LedgerServiceError("NOT_FOUND");
  if (chart.some((account) => account.isActive && !account.key.startsWith(BANK_PREFIX) && sameName(account.name, name))) throw new LedgerServiceError("CONFLICT");
  const taken = new Set(chart.map((account) => account.key));
  let key = `custom.${slug(name)}`;
  for (let suffix = 2; taken.has(key); suffix += 1) key = `custom.${slug(name)}_${suffix}`;
  const headings = await d.headings.listByBusinessId(businessId);
  const parentHeading = headings.find((heading) => isStandardHeading(heading) && heading.templateValue === parent.key);
  const now = new Date().toISOString();
  const heading = parentHeading ? await d.headings.create({
    id: randomUUID(), businessId, position: Math.max(...headings.map((stored) => stored.position)) + 1, templateValue: key, valueType: "number",
    group: parentHeading.group, sortOrder: parentHeading.sortOrder, displayName: name, isActive: true, blockedReason: null, createdAt: now, updatedAt: now,
  }) : null;
  const created = await d.repository.insertAccount(businessId, {
    key,
    name,
    type: parent.type,
    reportLine: parent.reportLine,
    selfEmploymentField: parent.selfEmploymentField,
    defaultGstTreatment: parent.defaultGstTreatment,
    taxTreatment: parent.taxTreatment,
    parentKey: parent.key,
    isSystem: false,
    isActive: true,
    sortOrder: parent.sortOrder + 1,
  });
  if (heading) await d.repository.setHeadingAccount(businessId, heading.id, key);
  return created;
}

/** Maps a template heading to an account once; `accountKey: null` removes the mapping. */
export async function mapHeading(businessId: BusinessId, headingId: string, accountKey: string | null, actor: OnboardingActor, deps?: LedgerDeps): Promise<void> {
  const d = deps ?? (await runtimeLedgerDeps());
  const actorId = await requireLedgerCapability(businessId, actor, d.tenancy, "edit_finance");
  if (!(await d.headings.findById(headingId, businessId))) throw new LedgerServiceError("NOT_FOUND");
  if (accountKey !== null) {
    if (typeof accountKey !== "string" || accountKey.startsWith(BANK_PREFIX)) throw new LedgerServiceError("INVALID_REQUEST");
    if (!(await chartOf(d, businessId)).some((account) => account.key === accountKey && account.isActive)) throw new LedgerServiceError("NOT_FOUND");
  }
  await d.repository.setHeadingAccount(businessId, headingId, accountKey);
  await d.tenancy.appendAuditEvent({ businessId, actorId, type: "ledger_heading_mapped", entityId: headingId, metadata: { accountKey } });
}

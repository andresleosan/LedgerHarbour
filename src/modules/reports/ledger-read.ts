import type { Account, AccountKey, AccountType, ChartReader, JournalEntry, LedgerStore, SourceKind } from "../ledger/contract";
import { getPersistenceContext } from "../persistence/repository-factory";
import type { ProfileReader } from "../profile/contract";
import type { BusinessId } from "../tenancy/types";
import { assertIsoDate } from "./dates";
import type { Drill, Figure, GstCategory } from "./types";
import { ReportError } from "./types";

/** What the reports read: the ledger contract, the chart, the profile and two small lookups. */
export interface ReportDeps {
  ledger: LedgerStore;
  chart: ChartReader;
  profile: ProfileReader;
  /** Names of the money accounts, for the `bank:<id>` ledger accounts. */
  moneyAccounts: (businessId: BusinessId) => Promise<Array<{ id: string; name: string }>>;
  /** The dates of one financial year, or null when the business has no such year. */
  year: (businessId: BusinessId, yearId: string) => Promise<{ startDate: string; endDate: string } | null>;
  /** Names of suppliers and customers by contact id; ids it does not know are left out. */
  contactNames?: (businessId: BusinessId, ids: string[]) => Promise<Map<string, string>>;
}

export function defaultReportDeps(): ReportDeps {
  const persistence = getPersistenceContext();
  return {
    ledger: persistence.ledgerStore,
    chart: persistence.chartReader,
    profile: persistence.profileReader,
    moneyAccounts: async (businessId) => (await persistence.moneyRepository.listAccounts(businessId)).map((account) => ({ id: account.id, name: account.name })),
    year: async (businessId, yearId) => persistence.moneyRepository.findYear(yearId, businessId),
    contactNames: async (businessId, ids) => {
      const byId = new Map((await persistence.purchasesRepository.listContacts(businessId)).map((contact) => [contact.id, contact]));
      const names = new Map<string, string>();
      for (const id of ids) {
        // A merged contact is shown under the contact it was merged into.
        let contact = byId.get(id);
        for (let hops = 0; contact?.mergedIntoId && hops < 5; hops += 1) contact = byId.get(contact.mergedIntoId) ?? contact;
        if (contact) names.set(id, contact.name);
      }
      return names;
    },
  };
}

export interface AccountInfo {
  key: AccountKey;
  name: string;
  type: AccountType;
  reportLine: string;
  isBank: boolean;
}

const BANK_PREFIX = "bank:";
const PREFIX_TYPES: Array<[string, AccountType, string]> = [
  ["income.", "income", "income.other"],
  ["cos.", "cost_of_sales", "cost_of_sales.other"],
  ["expense.", "expense", "expenses.other"],
];

/** Chart accounts plus the bank accounts the chart does not list; a key nobody knows is read by its prefix. */
export class AccountCatalog {
  private readonly known = new Map<AccountKey, AccountInfo>();
  private readonly bankNames = new Map<string, string>();

  static async load(businessId: BusinessId, deps: ReportDeps): Promise<AccountCatalog> {
    const catalog = new AccountCatalog();
    for (const account of await deps.chart.listAccounts(businessId)) catalog.known.set(account.key, fromAccount(account));
    for (const account of await deps.moneyAccounts(businessId)) catalog.bankNames.set(account.id, account.name);
    return catalog;
  }

  info(key: AccountKey): AccountInfo {
    const known = this.known.get(key);
    // PostgreSQL keeps the bank accounts in the chart as well: the name is the one the owner sees today.
    if (known) return known.isBank ? { ...known, name: this.bankNames.get(key.slice(BANK_PREFIX.length)) ?? known.name } : known;
    if (key.startsWith(BANK_PREFIX)) return { key, name: this.bankNames.get(key.slice(BANK_PREFIX.length)) ?? key, type: "asset", reportLine: "assets.bank", isBank: true };
    const prefixed = PREFIX_TYPES.find(([prefix]) => key.startsWith(prefix));
    if (prefixed) return { key, name: key, type: prefixed[1], reportLine: prefixed[2], isBank: false };
    return { key, name: key, type: "asset", reportLine: "assets.current", isBank: false };
  }

  knownKeys(): AccountKey[] {
    return [...this.known.keys()];
  }
}

function fromAccount(account: Account): AccountInfo {
  return { key: account.key, name: account.name, type: account.type, reportLine: account.reportLine, isBank: account.key.startsWith(BANK_PREFIX) };
}

export const isProfitAndLoss = (type: AccountType) => type === "income" || type === "cost_of_sales" || type === "expense";

const CHARGED_KINDS: SourceKind[] = ["sales_invoice", "sales_credit_note", "takings", "settlement", "private_use", "input_gst_reversal"];
const RECLAIMED_KINDS: SourceKind[] = ["purchase_invoice", "bad_debt_relief"];

/** How a line on the GST control account counts in the GST account. */
export function gstCategoryOf(entry: JournalEntry, line: { debitPence: number }): GstCategory {
  if (CHARGED_KINDS.includes(entry.sourceKind)) return "charged";
  if (RECLAIMED_KINDS.includes(entry.sourceKind)) return "reclaimed";
  if (entry.sourceKind === "movement" || entry.sourceKind === "transfer") {
    // A payment to or a refund from the tax office has only the bank and the GST account in it.
    if (entry.lines.every((candidate) => candidate.account === "gst_control" || candidate.account.startsWith(BANK_PREFIX))) return "paid";
    // What takes an entry back counts where that entry did: a purchase taken back is less to reclaim, not one more sale.
    return (line.debitPence > 0) === (entry.reversesEntryId === null) ? "reclaimed" : "charged";
  }
  return "adjusted";
}

interface LineRef {
  entry: JournalEntry;
  debit: number;
  credit: number;
  contactId: string | null;
}

/** Every entry's lines grouped by account, for the figure, drill-down and ageing code to share. */
export class LedgerIndex {
  private readonly byAccount = new Map<AccountKey, LineRef[]>();
  readonly entries: JournalEntry[];
  /** Entries taken back on their own day, and what took them back: together they move no money and carry no GST. */
  private readonly corrected = new Set<string>();

  constructor(entries: JournalEntry[]) {
    this.entries = entries;
    const dates = new Map(entries.map((entry) => [entry.id, entry.date]));
    for (const entry of entries) {
      if (entry.reversesEntryId !== null && dates.get(entry.reversesEntryId) === entry.date) this.corrected.add(entry.id).add(entry.reversesEntryId);
    }
    for (const entry of entries) {
      const entryContact = entry.lines.find((line) => line.contactId)?.contactId ?? null;
      for (const line of entry.lines) {
        const refs = this.byAccount.get(line.account) ?? [];
        refs.push({ entry, debit: line.debitPence, credit: line.creditPence, contactId: line.contactId ?? entryContact });
        this.byAccount.set(line.account, refs);
      }
    }
  }

  accounts(): AccountKey[] {
    return [...this.byAccount.keys()];
  }

  linesOf(account: AccountKey): LineRef[] {
    return this.byAccount.get(account) ?? [];
  }

  /** The lines a drill selects, grouped by entry in the order the entries come. */
  select(drill: Drill): Map<string, { entry: JournalEntry; pence: number }> {
    const hits = new Map<string, { entry: JournalEntry; pence: number }>();
    for (const account of new Set(drill.accounts)) {
      for (const ref of this.linesOf(account)) {
        const { entry } = ref;
        if (entry.date > drill.to || (drill.from && entry.date < drill.from)) continue;
        if (drill.opening && entry.date === drill.to && entry.sourceKind !== "opening_position") continue;
        if ((drill.side || drill.gstCategory) && this.corrected.has(entry.id)) continue;
        if (drill.side && entry.sourceKind === "opening_position" && entry.date === drill.from) continue;
        if (drill.sourceKinds && !drill.sourceKinds.includes(entry.sourceKind)) continue;
        if (drill.contactId !== undefined && ref.contactId !== drill.contactId) continue;
        if (drill.gstCategory && gstCategoryOf(entry, { debitPence: ref.debit }) !== drill.gstCategory) continue;
        if (drill.side === "debit" && ref.debit === 0) continue;
        if (drill.side === "credit" && ref.credit === 0) continue;
        const value = drill.side === "debit" ? ref.debit : drill.side === "credit" ? ref.credit : (ref.debit - ref.credit) * drill.sign;
        const hit = hits.get(entry.id);
        if (hit) hit.pence += value;
        else hits.set(entry.id, { entry, pence: value });
      }
    }
    return hits;
  }

  figure(drill: Drill): Figure {
    const hits = this.select(drill);
    let pence = 0;
    for (const hit of hits.values()) pence += hit.pence;
    return { pence, entryIds: [...hits.keys()], drill };
  }
}

export async function loadIndex(businessId: BusinessId, deps: ReportDeps, filter: { from?: string; to: string }): Promise<LedgerIndex> {
  return new LedgerIndex(await deps.ledger.listEntries(businessId, filter));
}

export interface DrillEntry {
  id: string;
  date: string;
  narrative: string;
  sourceKind: SourceKind;
  documentId: string | null;
  /** The document's download address, when the entry came from one. */
  documentHref: string | null;
  pence: number;
}

/** The entries behind a figure, with the amount each contributes; the amounts add up to the figure. */
export async function drillDown(businessId: BusinessId, drill: Drill, deps: ReportDeps = defaultReportDeps()): Promise<{ entries: DrillEntry[]; totalPence: number }> {
  assertIsoDate(drill.to, "to");
  if (drill.from !== undefined) assertIsoDate(drill.from, "from");
  const index = await loadIndex(businessId, deps, { from: drill.from, to: drill.to });
  const hits = [...index.select(drill).values()].sort((a, b) => a.entry.date.localeCompare(b.entry.date) || a.entry.createdAt.localeCompare(b.entry.createdAt));
  const entries = hits.map(({ entry, pence }): DrillEntry => ({
    id: entry.id,
    date: entry.date,
    narrative: entry.narrative,
    sourceKind: entry.sourceKind,
    documentId: entry.documentId ?? null,
    documentHref: entry.documentId ? `/api/documents/${encodeURIComponent(entry.documentId)}/download` : null,
    pence,
  }));
  return { entries, totalPence: entries.reduce((sum, entry) => sum + entry.pence, 0) };
}

export function invalid(message: string): never {
  throw new ReportError("INVALID_REQUEST", message);
}

import { formatPence } from "../accounting/money";
import { buildYearExport } from "../accounting/export-service";
import { computeGstReturn } from "../gst/return";
import { periodsEndingIn } from "../gst/checks";
import type { JournalEntry } from "../ledger/contract";
import { computeTrialBalance } from "../ledger/trial-balance";
import type { OnboardingActor } from "../tenancy/business-service";
import { toCsv } from "../shared/csv";
import { balanceSheet, profitAndLoss, type BalanceSheet, type ProfitAndLoss } from "../reports";
import type { BusinessId } from "../tenancy/types";
import { assetRegister } from "../yearend/assets";
import { yearEndUnpaid } from "../yearend/unpaid";
import { loadYear } from "../yearend/deps";
import { authorizeFiling } from "./pack";
import type { FilingDeps } from "./deps";
import { zipFiles, type ZipEntry } from "./zip";

const encoder = new TextEncoder();
const text = (name: string, content: string): ZipEntry => ({ name, data: encoder.encode(content) });
const pounds = (pence: number) => formatPence(pence);

function profitRows(report: ProfitAndLoss): string[][] {
  const rows: string[][] = [["Section", "Line", "Account", "Amount"]];
  for (const section of report.sections) {
    for (const line of section.lines) for (const account of line.accounts) rows.push([section.key, line.key, account.name, pounds(account.current.pence)]);
    rows.push([section.key, "", "Total", pounds(section.current.pence)]);
  }
  rows.push(["", "", "Gross profit", pounds(report.grossProfit.current.pence)], ["", "", "Net profit", pounds(report.netProfit.current.pence)]);
  return rows;
}

function balanceRows(report: BalanceSheet): string[][] {
  const rows: string[][] = [["Section", "Line", "Account", "Amount"]];
  for (const section of report.sections) {
    for (const line of section.lines) {
      if (line.accounts.length === 0) rows.push([section.key, line.key, "", pounds(line.current.pence)]);
      for (const account of line.accounts) rows.push([section.key, line.key, account.name, pounds(account.current.pence)]);
    }
    rows.push([section.key, "", "Total", pounds(section.current.pence)]);
  }
  return rows;
}

function ledgerRows(entries: JournalEntry[]): string[][] {
  const rows: string[][] = [["Date", "Entry", "Version", "Source", "Source id", "Narrative", "Account", "Debit", "Credit", "Contact", "Document"]];
  for (const entry of entries) {
    for (const line of entry.lines) {
      rows.push([entry.date, entry.id, String(entry.version), entry.sourceKind, entry.sourceId, entry.narrative, line.account, pounds(line.debitPence), pounds(line.creditPence), line.contactId ?? "", entry.documentId ?? ""]);
    }
  }
  return rows;
}

async function readAll(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
  }
  const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

const safeFileName = (name: string) => name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 100) || "document";

/**
 * FIL-14. Everything an accountant needs for one financial year as one archive: the trial balance, the ledger, the
 * statements, the asset register, the unpaid lists, the GST workings, every document of the business, and the filled
 * workbook when one is given. It checks no actor: the route authorises first (`exportHandoff`). Needs the dependencies of
 * the runtime context unless they are passed.
 */
export async function handoffArchive(businessId: BusinessId, yearId: string, options: { deps?: FilingDeps; workbook?: Uint8Array | null } = {}): Promise<Uint8Array> {
  const deps = options.deps ?? (await import("./deps")).runtimeFilingDeps();
  const year = await loadYear(deps.yearEnd, businessId, yearId);
  const range = { from: year.startDate, to: year.endDate };
  const files: ZipEntry[] = [];
  const notes: string[] = [`Handoff for the financial year ${range.from} to ${range.to}.`, "Amounts are pounds. Debit and credit columns of the ledger are those of the books."];

  const trial = await computeTrialBalance(businessId, range, deps.ledger);
  files.push(text("trial-balance.csv", toCsv([["Account key", "Account", "Opening", "Movement", "Closing"], ...trial.map((row) => [row.account.key, row.account.name, pounds(row.openingPence), pounds(row.movementPence), pounds(row.closingPence)])])));
  files.push(text("ledger.csv", toCsv(ledgerRows(await deps.ledger.ledger.listEntries(businessId, range)))));
  files.push(text("profit-and-loss.csv", toCsv(profitRows(await profitAndLoss(businessId, range, { comparative: false, monthly: false }, deps.reports)))));
  files.push(text("balance-sheet.csv", toCsv(balanceRows(await balanceSheet(businessId, range.to, { comparative: false }, deps.reports)))));

  const register = await assetRegister(deps.yearEnd, businessId, range.to);
  files.push(text("asset-register.csv", toCsv([["Asset", "Acquired", "Cost", "Accumulated depreciation", "Book value"], ...register.map((row) => [row.asset.description, row.asset.acquiredOn, pounds(row.asset.costPence), pounds(row.accumulatedDepreciationPence), pounds(row.bookValuePence)])])));

  const unpaid = await yearEndUnpaid(deps.yearEnd, businessId, yearId);
  const unpaidRows = (side: typeof unpaid.creditors) => [["Contact", "Reference", "Date", "Owed"], ...side.items.map((item) => [item.contactName ?? "", item.reference ?? "", item.date, pounds(item.owedPence)]), ["Total", "", "", pounds(side.totalPence)]];
  files.push(text("unpaid-suppliers.csv", toCsv(unpaidRows(unpaid.creditors))), text("unpaid-customers.csv", toCsv(unpaidRows(unpaid.debtors))));

  const profile = await deps.gst.profiles.profileAt(businessId, range.to);
  if (profile.gst.registered) {
    const periods = profile.gst.scheme === "annual" ? [range] : periodsEndingIn(range, profile.gst.frequency);
    for (const period of periods) {
      const result = await computeGstReturn(businessId, period, deps.gst);
      files.push(text(`gst-workings/${period.from}_${period.to}.csv`, toCsv([
        ["Box", "Amount", "Entries"],
        ...result.boxes.map((pence, index) => [String(index + 1), pounds(pence), (result.lines[(index + 1) as 1] ?? []).join(" ")]),
        ...result.warnings.map((warning) => ["Note", "", warning]),
      ])));
    }
  }

  const documents = await deps.documents.listByBusinessId(businessId);
  const manifest: string[][] = [["Document", "File", "Original name", "Uploaded", "Status"]];
  for (const document of documents) {
    const path = `documents/${document.id}-${safeFileName(document.originalFileName)}`;
    try {
      files.push({ name: path, data: await readAll(await deps.storage.get(document.privateObjectKey)) });
      manifest.push([document.id, path, document.originalFileName, document.createdAt, document.status]);
    } catch {
      manifest.push([document.id, "", document.originalFileName, document.createdAt, "file not found in storage"]);
      notes.push(`The file of document ${document.id} could not be read from storage.`);
    }
  }
  files.push(text("documents.csv", toCsv(manifest)));
  if (options.workbook) files.push({ name: "accountants-workbook.xlsx", data: options.workbook });
  else notes.push("No accountant's workbook is included: no template is loaded, or the export is blocked.");
  files.unshift(text("README.txt", `${notes.join("\n")}\n`));
  return zipFiles(files);
}

/**
 * The archive for a person: needs `read_finance`, adds the filled workbook when a template is loaded and the export is not
 * blocked, and audits the export (CTL-2).
 */
export async function exportHandoff(businessId: BusinessId, yearId: string, actor: OnboardingActor, overrides: Partial<FilingDeps> = {}): Promise<Uint8Array> {
  const { actorId, deps } = await authorizeFiling(businessId, actor, "read_finance", overrides);
  let workbook: Uint8Array | null = null;
  try {
    workbook = (await buildYearExport(businessId, yearId, actorId, deps.workbook)).bytes;
  } catch {
    workbook = null;
  }
  const bytes = await handoffArchive(businessId, yearId, { deps, workbook });
  await deps.tenancy.appendAuditEvent({ businessId, actorId, type: "handoff_exported", entityId: yearId, metadata: { financialYearId: yearId, withWorkbook: workbook !== null } });
  return bytes;
}

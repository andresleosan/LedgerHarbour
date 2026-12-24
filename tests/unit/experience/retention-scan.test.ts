import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative as relativeTo, sep } from "node:path";

import { describe, expect, it } from "vitest";

/** A path from the repository root with "/" on every system, as the lists below are written. */
const relative = (from: string, to: string) => relativeTo(from, to).split(sep).join("/");

/**
 * CTL-4: no code path deletes a record or document younger than ten years. The app has no purge job. This test walks `src`
 * for anything that removes data (a database DELETE, a file or object removal, a membership removal) and requires each site
 * to be listed with the reason it is not the removal of a business record. A new site fails here until someone reads it.
 *
 * `finding` marks a hard delete of owner data that this task does not own and did not change: it is reported, not excused.
 */
type Entry = { reason: string; finding?: true };

const SITES: Record<string, Entry> = {
  "src/modules/invoices/postgres-invoice-coding-repository.ts": { reason: "the coding rows of one invoice are replaced by the new coding in the same transaction; the invoice stays" },
  "src/modules/purchases/repository.ts": { reason: "the lines of one invoice are replaced by the new lines in the same transaction; the invoice stays" },
  "src/modules/payroll/repository.ts": { reason: "the lines of a draft pay run are rewritten when it is recalculated; the run stays" },
  "src/modules/ledger/repository.ts": { reason: "a mapping between a heading and a ledger account is replaced when the owner remaps it; no entry is touched" },
  "src/modules/invoices/local-ocr-provider.ts": { reason: "a temporary working directory of the reader, not a stored document" },
  "src/modules/security/postgres-rate-limit.ts": { reason: "expired rate-limit windows, not business data" },
  "src/modules/documents/local-private-storage.ts": { reason: "the storage adapter's own removal; its callers are listed below" },
  "src/modules/documents/document-service.ts": { reason: "the stored copy of an upload that failed, or of a failed upload replaced by an identical file (same checksum); the document record stays" },
  "src/modules/documents/r2-private-storage.ts": { reason: "the storage adapter's own removal of an object; its callers are the ones listed above (a failed upload, an identical replacement, a replaced template)" },
  "src/modules/accounting/template-service.ts": { reason: "the workbook template the owner uploaded, replaced by a newer one; not a record of the books" },
  "src/modules/tenancy/business-service.ts": { reason: "the in-memory repository's membership removal: access, not a record" },
  "src/modules/tenancy/postgres-tenancy-repository.ts": { reason: "membership removal: access, not a record; the audit events of that person stay" },
  "src/modules/tenancy/membership-service.ts": { reason: "the owner removes a bookkeeper's or manager's access" },
  "src/modules/experience/invitations.ts": { reason: "the owner removes an accountant's or a viewer's access" },
  "src/db/migration-runner.ts": { reason: "the migration ledger row of a rolled-back migration" },
  "src/modules/bank/repository.ts": { reason: "FINDING: removing an allocation deletes the row that matched a bank line to an invoice; the ledger entries are reversed, but the matching record itself is gone", finding: true },
  "src/modules/accounting/postgres-currency-repository.ts": { reason: "FINDING: a currency row is deleted; no amount is stored in it, but it is owner configuration younger than ten years", finding: true },
  "src/app/api/businesses/[businessId]/invitations/[invitationId]/route.ts": { reason: "withdraws an invitation: the row stays, marked revoked" },
  "src/app/api/businesses/[businessId]/invited-members/[membershipId]/route.ts": { reason: "removes an accountant's or a viewer's access" },
  "src/app/api/businesses/[businessId]/movements/[movementId]/route.ts": { reason: "soft delete: the movement keeps a deletedAt stamp" },
  "src/app/api/businesses/[businessId]/transfers/[transferGroupId]/route.ts": { reason: "soft delete: the movements keep a deletedAt stamp" },
  "src/app/api/businesses/[businessId]/statement-imports/tray/[movementId]/route.ts": { reason: "soft delete of a statement line: it keeps a deletedAt stamp" },
  "src/app/api/businesses/[businessId]/statement-readings/[readingId]/route.ts": { reason: "discards a statement reading: the row stays, marked discarded, and its PDF stays among the stored documents" },
  "src/app/api/platform/administrators/[membershipId]/route.ts": { reason: "removes a platform administrator's access, not a business record" },
  "src/app/api/documents/[documentId]/reading/route.ts": { reason: "LH-082: stops a reading that waits for the local reader; the reading is marked failed (cancelled) and the document stays among the stored documents" },
  "src/app/api/documents/[documentId]/route.ts": { reason: "takes a paper uploaded by mistake off the lists and out of reach: its row stays, marked, and the stored file is never touched" },
  "src/modules/documents/statement-detect.ts": { reason: "the temporary folder where one PDF is looked at to tell whether it is a statement; the stored document is never touched" },
  "src/modules/documents/upload-checks.ts": { reason: "LH-082: the temporary folder where one uploaded PDF is asked for its pages and its password; the stored document is never touched" },
  "src/modules/worker/input.ts": { reason: "LH-082: the temporary folder of one photo conversion for the local reader; the stored document is never touched" },
};

const PATTERN = /(db\(\)|\bdb|\btx|\bdatabase|\btransaction)\.delete\(|DELETE FROM|\brm\(|unlink\(|storage\.delete|DeleteObject|\.delete\?\.\(|deleteMembership\(|export (async )?function DELETE/;

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return name === "migrations" ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

describe("retention of records (CTL-4)", () => {
  const found = sourceFiles(join(process.cwd(), "src")).filter((file) => PATTERN.test(readFileSync(file, "utf8"))).map((file) => relative(process.cwd(), file)).sort();

  it("has no place that removes data without being listed here with its reason", () => {
    expect(found.filter((file) => !(file in SITES))).toEqual([]);
  });

  it("lists no site that no longer exists", () => {
    expect(Object.keys(SITES).filter((file) => !found.includes(file))).toEqual([]);
  });

  it("keeps the findings visible", () => {
    const findings = Object.entries(SITES).filter(([, entry]) => entry.finding).map(([file]) => file);
    expect(findings).toEqual(["src/modules/bank/repository.ts", "src/modules/accounting/postgres-currency-repository.ts"]);
  });

  it("has no purge job: nothing schedules a removal of old records", () => {
    const names = sourceFiles(join(process.cwd(), "src")).map((file) => relative(process.cwd(), file));
    expect(names.filter((file) => /purge|retention-job|cleanup-old/i.test(file) && !file.startsWith("src/modules/experience/retention"))).toEqual([]);
  });
});

/**
 * Fixture of the tenant-isolation sweep (SEC-1). It fills one business with a real record of every kind a route parameter
 * names, only through the route handlers, and returns a map `parameter name -> real id`. A parameter that a route uses in
 * a destructive way (void, delete, approve) has its own record under the key `name@METHOD pattern`, so the owner's
 * "teeth" call on one route does not use up the record of another route.
 */
import { randomUUID } from "node:crypto";

import { buildSyntheticTemplate } from "../fixtures/workbook/synthetic-template";
import { callRoute, type CallResult, type HttpMethod } from "../acceptance/harness";
import type { AuthIdentity } from "../../src/modules/auth/auth-provider";
import type { PersistenceContext } from "../../src/modules/persistence/repository-factory";
import type { BusinessId } from "../../src/modules/tenancy/types";

export type Ids = Record<string, string>;

export interface Seeded {
  businessId: string;
  businessName: string;
  label: string;
  base: string;
  owner: AuthIdentity;
  ids: Ids;
  /** The `drill` of a report figure, as JSON, for `reports/entries`. */
  drill: string;
  /** Words that only this business's records contain: a response to a stranger must never carry them. */
  secrets: string[];
  /** Records the owner's own routes refused to create (the id is then a placeholder): each is a finding of its own. */
  seedFailures: string[];
}

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function pdfForm(label: string): FormData {
  const bytes = new TextEncoder().encode(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% ${label}\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`);
  const form = new FormData();
  form.set("file", new File([bytes as BlobPart], `${label}.pdf`, { type: "application/pdf" }));
  return form;
}

/** A one-page PDF, as a statement the fake reader reads (LH-080). */
export function statementPdfForm(label: string): FormData {
  const bytes = new TextEncoder().encode(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\n% ${label}\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`);
  const form = new FormData();
  form.set("file", new File([bytes as BlobPart], `${label}.pdf`, { type: "application/pdf" }));
  return form;
}

export async function templateForm(): Promise<FormData> {
  const form = new FormData();
  form.set("file", new File([new Uint8Array(await buildSyntheticTemplate())], "accounts.xlsx", { type: XLSX }));
  return form;
}

/**
 * Seeds a business through its owner's routes. `label` only keeps names apart. The business must already exist (approved) and
 * the harness' two vi.mock blocks must be installed by the test file.
 */
/** A person linked as a platform administrator (the only one who can approve a project). Works in both persistence modes. */
export async function makePlatformAdmin(persistence: PersistenceContext): Promise<AuthIdentity> {
  const suffix = randomUUID().slice(0, 8);
  const identity: AuthIdentity = { provider: "firebase", providerUserId: `iso-platform-${suffix}`, email: `iso-platform-${suffix}@example.test`, displayName: "Isolation platform admin", emailVerified: true };
  const userId = await persistence.tenancyRepository.upsertUser(identity);
  const member = await persistence.platformRepository.createMember({ id: randomUUID(), normalizedEmail: identity.email!.toLowerCase() });
  await persistence.platformRepository.linkMemberToUser(member.id, userId);
  return identity;
}

export async function seedBusiness(persistence: PersistenceContext, businessId: BusinessId, businessName: string, owner: AuthIdentity, label: string, platformAdmin: AuthIdentity): Promise<Seeded> {
  const base = `/api/businesses/${businessId}`;
  const call = (method: HttpMethod, path: string, body?: unknown, raw?: FormData): Promise<CallResult<any>> => callRoute(method, `${base}${path}`, body, { as: owner, ...(raw ? { raw } : {}) });
  const ok = async (method: HttpMethod, path: string, body?: unknown, raw?: FormData): Promise<any> => {
    const result = await call(method, path, body, raw);
    if (result.status >= 300) throw new Error(`[seed ${label}] ${method} ${path} answered ${result.status}: ${result.text.slice(0, 300)}`);
    return result.body;
  };
  const ids: Ids = {};
  const seedFailures: string[] = [];
  /** Like `ok`, but a refusal is recorded and the placeholder id is used, so the sweep can still run and show the damage. */
  const okOrNote = async (what: string, method: HttpMethod, path: string, body?: unknown): Promise<any> => {
    const result = await call(method, path, body);
    if (result.status < 300) return result.body;
    seedFailures.push(`${what}: ${method} ${path} answered ${result.status} ${result.text.slice(0, 160)}`);
    return { id: `unavailable-${what}` };
  };

  // A year, the template, two money accounts, the headings and an employer profile.
  const year = await ok("POST", "/financial-years", { startDate: "2026-01-01", endDate: "2026-12-31" });
  ids.yearId = year.id;
  await ok("POST", "/template", undefined, await templateForm());
  const bank = await ok("POST", "/money-accounts", { name: "Main bank", kind: "bank", sheetName: "Current Account" });
  const cash = await ok("POST", "/money-accounts", { name: "Till cash", kind: "cash", sheetName: "Cash Float" });
  ids.accountId = bank.id;
  ids["cashAccountId"] = cash.id;
  const headings: Array<{ id: string; displayName: string }> = await ok("GET", "/headings");
  const heading = (name: string) => headings.find((candidate) => candidate.displayName === name)!.id;
  for (const [name, account] of Object.entries({ "Sales": "income.sales", "Sundry income": "income.other", "Stock bought": "cos.purchases", "Premises": "expense.premises", "Staff costs": "expense.wages", "Phone": "expense.office", "Owner capital": "owner_capital", "Owner drawings": "owner_drawings" })) {
    await ok("PUT", `/ledger/headings/${heading(name)}`, { accountKey: account });
  }
  ids.headingId = heading("Phone");
  ids["headingId@PUT ledger/headings/[headingId]"] = heading("Stock bought");
  ids["headingId@PATCH headings/[headingId]"] = heading("Sundry income");
  await ok("PUT", "/profile", { answers: [
    { key: "legal_form", value: "sole_trader", effectiveFrom: "2026-01-01" },
    { key: "employer", value: "true", effectiveFrom: "2026-01-01" },
  ] });

  // Money movements: an ordinary one, and a statement import (periods and tray rows).
  const movement = async (narrative: string, amount: string) => (await ok("POST", "/movements", { accountId: bank.id, date: "2026-03-01", narrative, headingId: heading("Sales"), amount })).id as string;
  ids.movementId = await movement("Till takings one", "100.00");
  ids["movementId@PATCH movements/[movementId]"] = await movement("Till takings two", "110.00");
  ids["movementId@DELETE movements/[movementId]"] = await movement("Till takings three", "120.00");
  const csv = `Date,Description,Amount\n2026-03-02,Till takings,1000.00\n2026-03-03,Rent ${label},-250.00\n2026-03-04,Phone ${label},-30.00\n2026-03-05,Gas ${label},-40.00\n2026-03-06,Loan payment ${label},-100.00\n2026-03-07,Supplier payment ${label},-60.00\n2026-03-08,Customer receipt ${label},100.00\n2026-03-09,Stationery ${label},-12.00\n2026-03-10,Printer ink ${label},-15.00\n`;
  await ok("POST", "/statement-imports", { accountId: bank.id, csv });
  // Statement PDFs read by the fake reader (LH-080): one to look at, confirm and correct, one to discard.
  ids.readingId = (await ok("POST", "/statement-readings", undefined, statementPdfForm(`statement-${label}-${randomUUID().slice(0, 6)}`))).id;
  ids["readingId@DELETE statement-readings/[readingId]"] = (await ok("POST", "/statement-readings", undefined, statementPdfForm(`discard-${label}-${randomUUID().slice(0, 6)}`))).id;
  const tray: Array<{ id: string; narrative: string }> = await ok("GET", `/statement-imports/tray?yearId=${year.id}`);
  const trayRow = (prefix: string) => tray.find((row) => row.narrative.startsWith(prefix))!;
  const tray1 = trayRow("Rent");
  const tray2 = trayRow("Phone");
  const tray3 = trayRow("Gas");
  ids["movementId@POST bank/loans/repayments"] = trayRow("Loan payment").id;
  ids["movementId@POST bank/allocations"] = trayRow("Customer receipt").id;
  ids["movementId@PATCH statement-imports/tray/[movementId]"] = tray1.id;
  ids["movementId@DELETE statement-imports/tray/[movementId]"] = tray2.id;
  ids["movementId@PATCH bank/movements/[movementId]/kind"] = tray3.id;
  ids["movementId@POST review/[movementId]"] = trayRow("Stationery").id;
  ids["movementId@POST review/[movementId]/proposal"] = trayRow("Printer ink").id;
  const periods: Array<{ period: { id: string } }> = await ok("GET", `/bank/periods?accountId=${bank.id}`);
  ids.periodId = periods[0].period.id;

  // Transfers.
  for (const [key, amount] of [["transferGroupId", "10.00"], ["transferGroupId@PATCH transfers/[transferGroupId]", "11.00"], ["transferGroupId@DELETE transfers/[transferGroupId]", "12.00"]] as const) {
    const made = await ok("POST", "/transfers", { fromAccountId: bank.id, toAccountId: cash.id, date: "2026-03-10", amount, headingId: heading("Owner capital"), narrative: "Cash float" });
    ids[key] = (made.transferGroupId ?? made.groupId ?? made.id) as string;
  }

  // Sales: invoices (one per destructive route), takings, settlements.
  const invoice = async (customer: string) => (await ok("POST", "/sales/invoices", { customerName: customer, issueDate: "2026-03-15", lines: [{ description: "Work", netPence: 10000 }] })).id as string;
  ids.invoiceId = await invoice(`Customer ${label} Ltd`);
  ids["invoiceId@POST sales/invoices/[invoiceId]/credit-notes"] = await invoice(`Credit ${label} Ltd`);
  ids["invoiceId@POST sales/invoices/[invoiceId]/void"] = await invoice(`Void ${label} Ltd`);
  ids["invoiceId@POST sales/invoices/[invoiceId]/write-off"] = await invoice(`Write ${label} Ltd`);
  ids["invoiceId@POST sales/invoices/[invoiceId]/relief"] = await invoice(`Relief ${label} Ltd`);
  const taking = async (gross: number) => (await ok("POST", "/sales/takings", { date: "2026-03-16", rows: [{ method: "card", grossPence: gross }] }))[0].id as string;
  ids.takingId = await taking(1000);
  ids["takingId@POST sales/takings/[takingId]/void"] = await taking(2000);
  const settlement = async (gross: number) => (await ok("POST", "/sales/settlements", { date: "2026-03-17", provider: `Pay ${label}`, grossPence: gross })).id as string;
  ids.settlementId = await settlement(1000);
  ids["settlementId@POST sales/settlements/[settlementId]/void"] = await settlement(2000);

  // A document (a supplier paper).
  const upload = await ok("POST", "/documents", undefined, pdfForm(`doc-${label}-${randomUUID().slice(0, 6)}`));
  ids.documentId = upload.id;
  // A second paper, read into a supplier invoice (the fake reader), for the routes that take an invoice id.
  const paper = await ok("POST", "/documents", undefined, pdfForm(`paper-${label}-${randomUUID().slice(0, 6)}`));
  ids["documentId@POST documents/[documentId]/process"] = (await ok("POST", "/documents", undefined, pdfForm(`process-${label}-${randomUUID().slice(0, 6)}`))).id;
  ids["documentId@POST documents/[documentId]/manual-invoice"] = (await ok("POST", "/documents", undefined, pdfForm(`manual-${label}-${randomUUID().slice(0, 6)}`))).id;
  const processed = await callRoute("POST", `/api/documents/${paper.id}/process`, {}, { as: owner });
  if (processed.status >= 300) throw new Error(`[seed ${label}] process answered ${processed.status}: ${processed.text.slice(0, 200)}`);
  const documentList = await ok("GET", "/documents");
  const withInvoice = (documentList.documents as Array<{ id: string; invoiceId: string | null }>).find((entry) => entry.id === paper.id);
  if (!withInvoice?.invoiceId) throw new Error(`[seed ${label}] the paper made no invoice`);
  ids["invoiceId:record"] = withInvoice.invoiceId;
  // One of its own for each write that ends an invoice.
  for (const end of ["void", "discard"]) {
    const other = await ok("POST", "/documents", undefined, pdfForm(`${end}-${label}-${randomUUID().slice(0, 6)}`));
    await callRoute("POST", `/api/documents/${other.id}/process`, {}, { as: owner });
    const again = await ok("GET", "/documents");
    ids[`invoiceId:record@POST invoices/[invoiceId]/${end}`] = (again.documents as Array<{ id: string; invoiceId: string | null }>).find((entry) => entry.id === other.id)!.invoiceId!;
  }

  // Bank: a coding rule, a loan.
  const rule = await ok("POST", "/bank/rules", { descriptionContains: `Rent ${label}`, headingId: heading("Premises") });
  ids.ruleId = rule.id;
  // «Por revisar»: a later line the rule files by itself, to undo and to change the rule's text against.
  await ok("POST", "/statement-imports", { accountId: bank.id, csv: `Date,Description,Amount\n2026-03-20,Rent ${label} April,-251.00\n` });
  const filed: { byRule: Array<{ movementId: string; narrative: string }> } = await ok("GET", "/review");
  ids["movementId@POST review/[movementId]/undo"] = filed.byRule.find((line) => line.narrative.startsWith(`Rent ${label}`))!.movementId;
  const loan = await ok("POST", "/bank/loans", { lender: `Lender ${label} Ltd`, principalPence: 100000, drawnOn: "2026-02-01" });
  ids.loanId = loan.id;

  // GST correction.
  const correction = await okOrNote("gst correction", "POST", "/gst/corrections", { originalFrom: "2026-01-01", originalTo: "2026-03-31", description: `Missed claim ${label}`, gstEffectPence: 1_000_000, box: 7, date: "2026-05-10" });
  ids.adjustmentId = correction.id;

  // Payroll: employees and runs.
  const employee = async (name: string) => (await ok("POST", "/payroll/employees", { fullName: name, tin: `TIN-${randomUUID().slice(0, 6)}`, socialSecurityNumber: `SSN-${randomUUID().slice(0, 6)}`, payBasis: "salary", monthlySalary: "3000.00", itisRatePercent: "20", itisNoticeDate: "2026-01-02" })).id as string;
  ids.employeeId = await employee(`Alex ${label}`);
  ids["employeeId@PATCH payroll/employees/[employeeId]"] = await employee(`Blake ${label}`);
  ids["employeeId@POST payroll/employees/[employeeId]/identifiers"] = ids.employeeId;
  const draft = await ok("POST", "/payroll/runs", { period: "2026-01", runDate: "2026-01-31", lines: [{ employeeId: ids.employeeId }] });
  ids["runId@POST payroll/runs/[runId]/post"] = draft.id;
  const posted = await ok("POST", "/payroll/runs", { period: "2026-02", runDate: "2026-02-28", lines: [{ employeeId: ids.employeeId }] });
  await ok("POST", `/payroll/runs/${posted.id}/post`);
  ids.runId = posted.id;
  const toVoid = await ok("POST", "/payroll/runs", { period: "2026-03", runDate: "2026-03-31", lines: [{ employeeId: ids.employeeId }] });
  await ok("POST", `/payroll/runs/${toVoid.id}/post`);
  ids["runId@POST payroll/runs/[runId]/void"] = toVoid.id;

  // Filing packs (one per destructive route), and the invitation, project, membership.
  const pack = async (kind: string, periodKey: string) => (await ok("POST", "/filings/packs", { kind, periodKey })).pack.id as string;
  ids.packId = await pack("self_employment", "2026");
  ids["packId@POST filings/packs/[packId]/approve"] = await pack("employer_return", "2026-02");
  ids["packId@POST filings/packs/[packId]/filed"] = await pack("employer_return", "2026-03");
  ids["packId@POST filings/packs/[packId]/paid"] = await pack("employer_return", "2026-01");
  // The filed/paid routes act on an approved pack.
  for (const key of ["packId@POST filings/packs/[packId]/filed", "packId@POST filings/packs/[packId]/paid"]) await ok("POST", `/filings/packs/${ids[key]}/approve`, {});
  ids.invitationId = (await ok("POST", "/invitations", { email: `invitee-${label}@example.test`, role: "viewer" })).invitation.id;

  // A category, a currency, an account of the chart, a person asking to join.
  ids.categoryId = (await ok("POST", "/categories", { name: `Category ${label}` })).id;
  ids.currencyId = (await ok("POST", "/currencies", { name: `Currency ${label}`, symbol: "Z$", decimalCount: 2 })).id;
  ids.key = (await ok("POST", "/ledger/accounts", { name: `Account ${label}`, parentKey: "expense.other" })).key;
  ids.figureKey = "gst.box.1";
  ids.report = "profit-and-loss";
  const asker: AuthIdentity = { provider: "firebase", providerUserId: `iso-asker-${randomUUID().slice(0, 8)}`, email: `iso-asker-${randomUUID().slice(0, 8)}@example.test`, displayName: "Asker", emailVerified: true };
  ids.joinRequestId = (await callRoute<{ id: string }>("POST", `${base}/join-requests`, { requestedRole: "administrator" }, { as: asker })).body?.id;

  const projects = await ok("POST", "/projects", { name: `Project ${label}` });
  ids.projectId = projects.id;
  const approved = await callRoute("POST", `/api/platform/projects/${projects.id}/approve`, { reason: "Isolation fixture" }, { as: platformAdmin });
  if (approved.status >= 300) throw new Error(`[seed ${label}] project approval answered ${approved.status}: ${approved.text.slice(0, 200)}`);

  const persistenceRepo = persistence.tenancyRepository;
  const makeMember = async (role: "viewer" | "administrator" | "accountant", name: string) => {
    const identity: AuthIdentity = { provider: "firebase", providerUserId: `iso-${name}-${randomUUID().slice(0, 8)}`, email: `iso-${name}-${randomUUID().slice(0, 8)}@example.test`, displayName: name, emailVerified: true };
    const userId = await persistenceRepo.upsertUser(identity);
    const membershipId = randomUUID();
    await persistenceRepo.createMembership({ membershipId, userId, businessId, role: role as never, isActive: true, status: "active" });
    return { membershipId, userId };
  };
  const admin = await makeMember("administrator", "admin-one");
  ids.membershipId = admin.membershipId;
  ids.memberUserId = admin.userId;
  ids["membershipId@PATCH members/[membershipId]"] = admin.membershipId;
  ids["membershipId@POST ownership/transfer"] = (await makeMember("administrator", "admin-two")).membershipId;
  ids["membershipId@DELETE invited-members/[membershipId]"] = (await makeMember("viewer", "viewer-one")).membershipId;

  // Contacts: a supplier paper approved by hand would take several steps; the sales invoice may have made one.
  const contacts = await ok("GET", "/contacts");
  const listed: Array<{ id: string }> = contacts.contacts ?? [];
  if (listed[0]) ids.contactId = listed[0].id;
  if (listed[1]) ids["contactId@merge"] = listed[1].id;

  const pnl = await call("GET", "/reports/profit-and-loss?from=2026-01-01&to=2026-12-31");
  const drill = pnl.body?.report?.netProfit?.current?.drill;
  const missing = Object.entries(ids).filter(([, value]) => typeof value !== "string" || value === "");
  if (missing.length) throw new Error(`[seed ${label}] no id for ${missing.map(([key]) => key).join(", ")}`);
  return {
    businessId, businessName, label, base, owner, ids,
    drill: JSON.stringify(drill ?? { kind: "account", account: "income.sales", from: "2026-01-01", to: "2026-12-31" }),
    seedFailures,
    secrets: [`Customer ${label} Ltd`, `Alex ${label}`, `Lender ${label}`, `Category ${label}`, `Project ${label}`, `Missed claim ${label}`, `Pay ${label}`, `Rent ${label}`, businessName],
  };
}

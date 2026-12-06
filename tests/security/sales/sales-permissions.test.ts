import { randomUUID } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AuthIdentity } from "../../../src/modules/auth/auth-provider";
import { getCurrentIdentity } from "../../../src/modules/auth/session";
import { getPersistenceContext, resetPersistenceContextForTests } from "../../../src/modules/persistence/repository-factory";
import { issueSalesInvoice } from "../../../src/modules/sales/invoices";
import { salesDependenciesFrom } from "../../../src/modules/sales/context";
import type { BusinessId, UserId } from "../../../src/modules/tenancy/types";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

vi.mock("../../../src/modules/auth/session", () => ({ getCurrentIdentity: vi.fn() }));

import { GET as listInvoices, POST as postInvoice } from "../../../src/app/api/businesses/[businessId]/sales/invoices/route";
import { GET as getInvoice } from "../../../src/app/api/businesses/[businessId]/sales/invoices/[invoiceId]/route";
import { GET as getPdf } from "../../../src/app/api/businesses/[businessId]/sales/invoices/[invoiceId]/pdf/route";
import { POST as postCredit } from "../../../src/app/api/businesses/[businessId]/sales/invoices/[invoiceId]/credit-notes/route";
import { POST as postVoid } from "../../../src/app/api/businesses/[businessId]/sales/invoices/[invoiceId]/void/route";
import { POST as postWriteOff } from "../../../src/app/api/businesses/[businessId]/sales/invoices/[invoiceId]/write-off/route";
import { POST as postRelief } from "../../../src/app/api/businesses/[businessId]/sales/invoices/[invoiceId]/relief/route";
import { GET as listTakings, POST as postTakings } from "../../../src/app/api/businesses/[businessId]/sales/takings/route";
import { POST as voidTaking } from "../../../src/app/api/businesses/[businessId]/sales/takings/[takingId]/void/route";
import { GET as listSettlements, POST as postSettlement } from "../../../src/app/api/businesses/[businessId]/sales/settlements/route";
import { POST as importSettlements } from "../../../src/app/api/businesses/[businessId]/sales/settlements/import/route";
import { POST as voidSettlement } from "../../../src/app/api/businesses/[businessId]/sales/settlements/[settlementId]/void/route";
import { POST as postConfirmation } from "../../../src/app/api/businesses/[businessId]/sales/unpaid-confirmation/route";

const identity = (name: string, suffix: string): AuthIdentity => ({ providerUserId: `sales-sec-${name}-${suffix}`, email: `sales-sec-${name}-${suffix}@example.test`, displayName: name, emailVerified: true });
const request = (body?: unknown) => new Request("https://example.test/api", { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const context = (businessId: string, extra: Record<string, string> = {}) => ({ params: Promise.resolve({ businessId, ...extra }) }) as never;
const asUser = (who: AuthIdentity | null) => vi.mocked(getCurrentIdentity).mockResolvedValue(who);

const invoiceBody = { customerName: "Invented Customer Ltd", issueDate: "2026-02-10", lines: [{ description: "Work", netPence: 1000 }] };
const takingsBody = { date: "2026-02-10", rows: [{ method: "card", grossPence: 1000 }] };
const settlementBody = { date: "2026-02-10", provider: "Invented Pay", grossPence: 1000 };

async function seed() {
  const persistence = getPersistenceContext();
  const suffix = randomUUID().slice(0, 8);
  const [owner, other, viewer] = [identity("owner", suffix), identity("other", suffix), identity("viewer", suffix)];
  const business = await createApprovedBusiness(persistence.tenancyRepository, `Sales Security A ${suffix}`, owner);
  const otherBusiness = await createApprovedBusiness(persistence.tenancyRepository, `Sales Security B ${suffix}`, other);
  const ownerId = await persistence.tenancyRepository.upsertUser(owner);
  const viewerId = await persistence.tenancyRepository.upsertUser(viewer);
  (persistence.tenancyRepository as unknown as { memberships: unknown[] }).memberships.push({ membershipId: "m-viewer", userId: viewerId, businessId: business.id, role: "viewer", isActive: true, status: "active" });
  const deps = salesDependenciesFrom(persistence);
  const invoice = await issueSalesInvoice(business.id, invoiceBody, ownerId, deps);
  return { owner, other, viewer, business, otherBusiness, invoice, ownerId: ownerId as UserId };
}


describe("sales routes", () => {
  beforeEach(async () => {
    await resetPersistenceContextForTests();
    vi.mocked(getCurrentIdentity).mockReset();
  });

  const routes = (seeded: Awaited<ReturnType<typeof seed>>, businessId: BusinessId) => {
    const invoiceId = seeded.invoice.id;
    const inv = { invoiceId };
    return [
      ["GET invoices", () => listInvoices(request(), context(businessId)), false],
      ["POST invoices", () => postInvoice(request(invoiceBody), context(businessId)), true],
      ["GET invoice", () => getInvoice(request(), context(businessId, inv)), false],
      ["GET pdf", () => getPdf(request(), context(businessId, inv)), false],
      ["POST credit note", () => postCredit(request({ date: "2026-02-11", creditPence: 100 }), context(businessId, inv)), true],
      ["POST void", () => postVoid(request({}), context(businessId, inv)), true],
      ["POST write off", () => postWriteOff(request({ date: "2026-03-01" }), context(businessId, inv)), true],
      ["POST relief", () => postRelief(request({ date: "2026-09-01" }), context(businessId, inv)), true],
      ["GET takings", () => listTakings(request(), context(businessId)), false],
      ["POST takings", () => postTakings(request(takingsBody), context(businessId)), true],
      ["POST void taking", () => voidTaking(request({}), context(businessId, { takingId: "nope" })), true],
      ["GET settlements", () => listSettlements(request(), context(businessId)), false],
      ["POST settlements", () => postSettlement(request(settlementBody), context(businessId)), true],
      ["POST import", () => importSettlements(request({ provider: "Invented Pay", csv: "date,gross\n2026-02-10,10.00" }), context(businessId)), true],
      ["POST void settlement", () => voidSettlement(request({}), context(businessId, { settlementId: "nope" })), true],
      ["POST confirmation", () => postConfirmation(request({ from: "2026-01-01", to: "2026-12-31" }), context(businessId)), true],
    ] as Array<[string, () => Promise<Response>, boolean]>;
  };

  it("answers 401 with no signed-in user", async () => {
    const seeded = await seed();
    asUser(null);
    for (const [name, call] of routes(seeded, seeded.business.id)) expect((await call()).status, name).toBe(401);
  });

  it("answers 404 for a user who belongs to another business, and never reads across businesses", async () => {
    const seeded = await seed();
    asUser(seeded.other);
    for (const [name, call] of routes(seeded, seeded.business.id)) expect((await call()).status, name).toBe(404);
    // Own business, the other business's invoice id: not found, not forbidden.
    asUser(seeded.other);
    const response = await getInvoice(request(), context(seeded.otherBusiness.id, { invoiceId: seeded.invoice.id }));
    expect(response.status).toBe(404);
  });

  it("lets a viewer read and refuses every write with 403", async () => {
    const seeded = await seed();
    asUser(seeded.viewer);
    for (const [name, call, writes] of routes(seeded, seeded.business.id)) {
      const status = (await call()).status;
      if (writes) expect(status, name).toBe(403);
      else expect(status, name).toBe(200);
    }
  });

  it("lets the owner issue and read an invoice and fetch its PDF", async () => {
    const seeded = await seed();
    asUser(seeded.owner);
    const created = await postInvoice(request(invoiceBody), context(seeded.business.id));
    expect(created.status).toBe(201);
    const pdf = await getPdf(request(), context(seeded.business.id, { invoiceId: seeded.invoice.id }));
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });

  it("rejects an unknown field and a non-integer amount", async () => {
    const seeded = await seed();
    asUser(seeded.owner);
    expect((await postInvoice(request({ ...invoiceBody, businessId: "x" }), context(seeded.business.id))).status).toBe(400);
    expect((await postInvoice(request({ ...invoiceBody, lines: [{ description: "Work", netPence: 10.5 }] }), context(seeded.business.id))).status).toBe(400);
  });
});


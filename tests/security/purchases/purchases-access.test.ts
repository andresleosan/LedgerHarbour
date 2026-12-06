import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getPurchaseDetail, listContactInvoices, listContacts, listOtherDocuments, mergeContacts, saveInvoiceLines, updateContact } from "../../../src/modules/purchases/purchases-service";
import { syntheticBusiness } from "../../helpers/synthetic-books";
import { purchasesFixture, type PurchasesFixture } from "../../helpers/synthetic/purchases";

// Tenant isolation (SEC-1): a member of business B reaches nothing of business A through the purchases services.
describe("purchases services refuse another business's member", () => {
  let a: PurchasesFixture;
  let outsider: Awaited<ReturnType<typeof syntheticBusiness>>;
  let contactId: string;
  let invoiceId: string;

  beforeAll(async () => {
    a = await purchasesFixture("memory");
    outsider = await syntheticBusiness("S1", a.context);
    const invoice = await a.read({ fields: { supplier: "Private Plumbing" } });
    contactId = invoice.contactId!;
    invoiceId = invoice.id;
  });
  afterAll(async () => a.close());

  const denied = { code: "BUSINESS_ACCESS_DENIED" };

  it("lists, edits and merges nothing", async () => {
    await expect(listContacts(a.businessId, outsider.ownerId, a.deps)).rejects.toMatchObject(denied);
    await expect(updateContact(a.businessId, contactId, { name: "Mine now" }, outsider.ownerId, a.deps)).rejects.toMatchObject(denied);
    await expect(mergeContacts(a.businessId, contactId, contactId, outsider.ownerId, a.deps)).rejects.toMatchObject(denied);
    await expect(listContactInvoices(a.businessId, contactId, outsider.ownerId, a.deps)).rejects.toMatchObject(denied);
    await expect(listOtherDocuments(a.businessId, outsider.ownerId, {}, a.deps)).rejects.toMatchObject(denied);
  });

  it("reads and changes no invoice lines", async () => {
    await expect(getPurchaseDetail(invoiceId, outsider.ownerId, a.deps)).rejects.toBeDefined();
    await expect(saveInvoiceLines(invoiceId, [], outsider.ownerId, a.deps)).rejects.toBeDefined();
  });

  it("does not let a contact of one business be merged through another", async () => {
    const own = await a.context.purchasesRepository.findContactById(outsider.businessId, contactId);
    expect(own).toBeNull();
    await expect(mergeContacts(outsider.businessId, contactId, contactId, outsider.ownerId, a.deps)).rejects.toMatchObject({ code: expect.stringMatching(/CONTACT_NOT_FOUND|INVALID_MERGE/) });
  });
});

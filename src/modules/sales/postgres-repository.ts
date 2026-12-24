import { randomUUID } from "node:crypto";

import { and, asc, eq, sql } from "drizzle-orm";

import type { Database } from "../../db/client";
import { salesInvoiceLines, salesInvoices, settlements, takings } from "../../db/schema";
import { databaseForOperation, transactionWithDatabase } from "../../db/transaction-scope";
import { formatPence, parsePounds } from "../accounting/money";
import { belongsToKey } from "../shared/client-key";
import { settlingInDatabase } from "../shared/settling";
import type { GstTreatment } from "../gst/contract";
import type { BusinessId, UserId } from "../tenancy/types";
import type { NewSalesInvoice, SalesRepository } from "./repository";
import type { Settlement, SalesInvoice, SalesInvoiceLine, Taking, TakingKind, TakingMethod } from "./types";

type InvoiceRow = typeof salesInvoices.$inferSelect;
type LineRow = typeof salesInvoiceLines.$inferSelect;
type TakingRow = typeof takings.$inferSelect;
type SettlementRow = typeof settlements.$inferSelect;

const pence = (value: string) => parsePounds(value);
const iso = (value: Date | null) => (value ? value.toISOString() : null);

function toLine(row: LineRow): SalesInvoiceLine {
  return {
    lineNo: row.lineNo,
    description: row.description,
    quantity: row.quantity.includes(".") ? row.quantity.replace(/0+$/, "").replace(/\.$/, "") : row.quantity,
    netPence: pence(row.netAmount),
    gstPence: pence(row.gstAmount),
    gstTreatment: (row.gstTreatment ?? "standard") as GstTreatment,
    accountKey: row.accountKey ?? "",
  };
}

function toInvoice(row: InvoiceRow, lines: LineRow[]): SalesInvoice {
  return {
    id: row.id,
    businessId: row.businessId as BusinessId,
    serialNumber: row.serialNumber,
    ...(row.clientKey ? { clientKey: row.clientKey } : {}),
    kind: row.kind as SalesInvoice["kind"],
    creditForId: row.creditForId,
    contactId: row.contactId,
    customerName: row.customerName,
    issueDate: row.issueDate,
    taxPointDate: row.taxPointDate,
    dueDate: row.dueDate,
    reference: row.reference,
    notes: row.notes,
    netPence: pence(row.netAmount),
    gstPence: pence(row.gstAmount),
    grossPence: pence(row.grossAmount),
    paidPence: pence(row.paidAmount),
    paidOn: row.paidOn,
    status: row.status as SalesInvoice["status"],
    issuedAt: iso(row.issuedAt),
    voidedAt: iso(row.voidedAt),
    writtenOffOn: row.writtenOffOn,
    badDebtNetPence: pence(row.badDebtNetAmount),
    badDebtGstPence: pence(row.badDebtGstAmount),
    reliefAcceptedOn: row.reliefAcceptedOn,
    createdBy: row.createdBy as UserId | null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    lines: lines.sort((left, right) => left.lineNo - right.lineNo).map(toLine),
  };
}

const date = (value: string | null) => (value ? new Date(value) : null);

function invoiceValues(invoice: SalesInvoice) {
  return {
    kind: invoice.kind,
    creditForId: invoice.creditForId,
    contactId: invoice.contactId,
    customerName: invoice.customerName,
    issueDate: invoice.issueDate,
    taxPointDate: invoice.taxPointDate,
    dueDate: invoice.dueDate,
    reference: invoice.reference,
    notes: invoice.notes,
    netAmount: formatPence(invoice.netPence),
    gstAmount: formatPence(invoice.gstPence),
    grossAmount: formatPence(invoice.grossPence),
    paidAmount: formatPence(invoice.paidPence),
    paidOn: invoice.paidOn,
    status: invoice.status,
    issuedAt: date(invoice.issuedAt),
    voidedAt: date(invoice.voidedAt),
    writtenOffOn: invoice.writtenOffOn,
    badDebtNetAmount: formatPence(invoice.badDebtNetPence),
    badDebtGstAmount: formatPence(invoice.badDebtGstPence),
    reliefAcceptedOn: invoice.reliefAcceptedOn,
    createdBy: invoice.createdBy,
  };
}

function toTaking(row: TakingRow): Taking {
  return {
    id: row.id,
    businessId: row.businessId as BusinessId,
    ...(row.clientKey ? { clientKey: row.clientKey } : {}),
    takingDate: row.takingDate,
    method: row.method as TakingMethod,
    kind: row.kind as TakingKind,
    grossPence: pence(row.grossAmount),
    gstPence: pence(row.gstAmount),
    gstTreatment: row.gstTreatment as GstTreatment | null,
    movementId: row.movementId,
    serviceChargeCompulsory: row.serviceChargeCompulsory,
    serviceChargePassedToStaff: row.serviceChargePassedToStaff,
    notes: row.notes,
    voidedAt: iso(row.voidedAt),
    createdBy: row.createdBy as UserId | null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function takingValues(taking: Taking) {
  return {
    takingDate: taking.takingDate,
    method: taking.method,
    kind: taking.kind,
    grossAmount: formatPence(taking.grossPence),
    gstAmount: formatPence(taking.gstPence),
    gstTreatment: taking.gstTreatment,
    movementId: taking.movementId,
    serviceChargeCompulsory: taking.serviceChargeCompulsory,
    serviceChargePassedToStaff: taking.serviceChargePassedToStaff,
    notes: taking.notes,
    voidedAt: date(taking.voidedAt),
    createdBy: taking.createdBy,
  };
}

function toSettlement(row: SettlementRow): Settlement {
  return {
    id: row.id,
    businessId: row.businessId as BusinessId,
    settlementDate: row.settlementDate,
    provider: row.provider,
    reference: row.reference,
    grossPence: pence(row.grossAmount),
    feesPence: pence(row.feesAmount),
    refundsPence: pence(row.refundsAmount),
    payoutPence: pence(row.payoutAmount),
    voidedAt: iso(row.voidedAt),
    createdBy: row.createdBy as UserId | null,
    createdAt: row.createdAt.toISOString(),
  };
}

function settlementValues(settlement: Settlement) {
  return {
    settlementDate: settlement.settlementDate,
    provider: settlement.provider,
    reference: settlement.reference,
    grossAmount: formatPence(settlement.grossPence),
    feesAmount: formatPence(settlement.feesPence),
    refundsAmount: formatPence(settlement.refundsPence),
    payoutAmount: formatPence(settlement.payoutPence),
    voidedAt: date(settlement.voidedAt),
    createdBy: settlement.createdBy,
  };
}

export function createPostgresSalesRepository(database: Database): SalesRepository {
  const db = () => databaseForOperation(database);

  async function loadInvoices(businessId: BusinessId, id?: string): Promise<SalesInvoice[]> {
    const where = id ? and(eq(salesInvoices.businessId, businessId), eq(salesInvoices.id, id)) : eq(salesInvoices.businessId, businessId);
    const rows = await db().select().from(salesInvoices).where(where).orderBy(asc(salesInvoices.serialNumber));
    if (rows.length === 0) return [];
    const lineWhere = id ? and(eq(salesInvoiceLines.businessId, businessId), eq(salesInvoiceLines.salesInvoiceId, id)) : eq(salesInvoiceLines.businessId, businessId);
    const lines = await db().select().from(salesInvoiceLines).where(lineWhere);
    return rows.map((row) => toInvoice(row, lines.filter((line) => line.salesInvoiceId === row.id)));
  }

  return {
    transaction: (operation) => transactionWithDatabase(database, operation),
    settling: settlingInDatabase(database),

    async createInvoice(invoice: NewSalesInvoice) {
      return transactionWithDatabase(database, async () => {
        // One writer per business at a time, so two requests cannot take the same number.
        await db().execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`sales_serial:${invoice.businessId}`}))`);
        const [last] = await db().select({ top: sql<number>`coalesce(max(${salesInvoices.serialNumber}), 0)` }).from(salesInvoices).where(eq(salesInvoices.businessId, invoice.businessId));
        const serialNumber = Number(last?.top ?? 0) + 1;
        await db().insert(salesInvoices).values({ id: invoice.id, businessId: invoice.businessId, serialNumber, clientKey: invoice.clientKey ?? null, ...invoiceValues({ ...invoice, serialNumber }), createdAt: new Date(invoice.createdAt), updatedAt: new Date(invoice.updatedAt) });
        if (invoice.lines.length > 0) {
          await db().insert(salesInvoiceLines).values(invoice.lines.map((line) => ({
            id: randomUUID(),
            businessId: invoice.businessId,
            salesInvoiceId: invoice.id,
            lineNo: line.lineNo,
            description: line.description,
            quantity: line.quantity,
            netAmount: formatPence(line.netPence),
            gstAmount: formatPence(line.gstPence),
            gstTreatment: line.gstTreatment,
            accountKey: line.accountKey,
          })));
        }
        return (await loadInvoices(invoice.businessId, invoice.id))[0];
      });
    },
    async findInvoice(businessId, id) {
      return (await loadInvoices(businessId, id))[0] ?? null;
    },
    async findInvoiceByClientKey(businessId, clientKey) {
      const [row] = await db().select({ id: salesInvoices.id }).from(salesInvoices).where(and(eq(salesInvoices.businessId, businessId), eq(salesInvoices.clientKey, clientKey)));
      return row ? (await loadInvoices(businessId, row.id))[0] ?? null : null;
    },
    listInvoices: (businessId) => loadInvoices(businessId),
    async saveInvoice(invoice) {
      const updated = await db().update(salesInvoices).set({ ...invoiceValues(invoice), updatedAt: new Date() })
        .where(and(eq(salesInvoices.businessId, invoice.businessId), eq(salesInvoices.id, invoice.id))).returning({ id: salesInvoices.id });
      if (updated.length === 0) throw new Error("sales invoice not found");
      return (await loadInvoices(invoice.businessId, invoice.id))[0];
    },

    async createTaking(taking) {
      const [row] = await db().insert(takings).values({ id: taking.id, businessId: taking.businessId, clientKey: taking.clientKey ?? null, ...takingValues(taking), createdAt: new Date(taking.createdAt), updatedAt: new Date(taking.updatedAt) }).returning();
      return toTaking(row);
    },
    async findTaking(businessId, id) {
      const [row] = await db().select().from(takings).where(and(eq(takings.businessId, businessId), eq(takings.id, id)));
      return row ? toTaking(row) : null;
    },
    async findTakingsByClientKey(businessId, clientKey) {
      const rows = await db().select().from(takings).where(and(eq(takings.businessId, businessId), sql`starts_with(${takings.clientKey}, ${`${clientKey}/`})`));
      return rows.filter((row) => belongsToKey(row.clientKey, clientKey)).sort((left, right) => Number(left.clientKey!.slice(clientKey.length + 1)) - Number(right.clientKey!.slice(clientKey.length + 1))).map(toTaking);
    },
    async listTakings(businessId) {
      const rows = await db().select().from(takings).where(eq(takings.businessId, businessId)).orderBy(asc(takings.takingDate), asc(takings.createdAt), asc(takings.id));
      return rows.map(toTaking);
    },
    async saveTaking(taking) {
      const [row] = await db().update(takings).set({ ...takingValues(taking), updatedAt: new Date() })
        .where(and(eq(takings.businessId, taking.businessId), eq(takings.id, taking.id))).returning();
      if (!row) throw new Error("taking not found");
      return toTaking(row);
    },

    async createSettlement(settlement) {
      const [row] = await db().insert(settlements).values({ id: settlement.id, businessId: settlement.businessId, ...settlementValues(settlement), createdAt: new Date(settlement.createdAt) }).returning();
      return toSettlement(row);
    },
    async findSettlement(businessId, id) {
      const [row] = await db().select().from(settlements).where(and(eq(settlements.businessId, businessId), eq(settlements.id, id)));
      return row ? toSettlement(row) : null;
    },
    async findSettlementByReference(businessId, provider, reference) {
      const [row] = await db().select().from(settlements).where(and(
        eq(settlements.businessId, businessId),
        eq(settlements.provider, provider),
        eq(settlements.reference, reference),
        sql`${settlements.voidedAt} IS NULL`,
      ));
      return row ? toSettlement(row) : null;
    },
    async listSettlements(businessId) {
      const rows = await db().select().from(settlements).where(eq(settlements.businessId, businessId)).orderBy(asc(settlements.settlementDate), asc(settlements.createdAt), asc(settlements.id));
      return rows.map(toSettlement);
    },
    async saveSettlement(settlement) {
      const [row] = await db().update(settlements).set(settlementValues(settlement))
        .where(and(eq(settlements.businessId, settlement.businessId), eq(settlements.id, settlement.id))).returning();
      if (!row) throw new Error("settlement not found");
      return toSettlement(row);
    },
  };
}

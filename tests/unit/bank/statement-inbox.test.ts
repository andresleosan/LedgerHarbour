import { describe, expect, it } from "vitest";

import { createStatementInboxSource } from "@/modules/bank/checks";
import { createMemoryStatementReadingRepository, type StatementReadingRecord } from "@/modules/bank/reading-repository";
import type { BusinessId, UserId } from "@/modules/tenancy/types";

const business = "b1" as BusinessId;
const record = (id: string, over: Partial<StatementReadingRecord> = {}): StatementReadingRecord => ({
  id, businessId: business, documentId: `doc-${id}`, sha256: id.padEnd(64, "0"), status: "ready", attempts: 1, reading: null, accountNumberEncrypted: null, corrections: [],
  failure: null, moneyAccountId: null, statementPeriodId: null, createdBy: "u1" as UserId, startedAt: null, createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T10:00:00.000Z", ...over,
});

describe("a statement read and not confirmed", () => {
  it("waits in To review, with the way back to it, until it is confirmed", async () => {
    const readings = createMemoryStatementReadingRepository();
    await readings.create(record("r1", { reading: { bankName: "Banco Ejemplo" } as StatementReadingRecord["reading"] }));
    await readings.create(record("r2", { status: "reading" }));
    await readings.create(record("r3", { businessId: "b2" as BusinessId }));
    const source = createStatementInboxSource(async () => ({ readings }));
    const items = await source.list(business, "u1" as UserId);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "statement_to_confirm", href: "/business/b1/movements/import?reading=r1", es: { title: "Extracto de Banco Ejemplo por confirmar" } });
    const stored = await readings.find(business, "r1");
    await readings.update({ ...stored!, status: "confirmed" }, stored!);
    expect(await source.list(business, "u1" as UserId)).toEqual([]);
  });
});

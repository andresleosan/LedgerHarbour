import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { listDistributionRecords, recordDistribution, VOUCHER_NOTICE } from "../../../src/modules/filings/distributions";
import { distributionsBuilder } from "../../../src/modules/filings/kinds/distributions";
import { buildPack } from "../../../src/modules/filings/pack";
import { extractPdfText } from "../../../src/modules/pdf/extract-text";
import { filingHarness, MODES, type FilingHarness } from "../../helpers/synthetic/filings";

const flat = (text: string) => text.replace(/\s+/g, " ");

function seamDeps(h: FilingHarness) {
  return { ...h.deps, builders: { distributions: distributionsBuilder } };
}

for (const [name, create] of MODES) {
  describe(`Distributions record: ${name}`, () => {
    it("lists both distributions with dates, amounts and the voucher notice, and records the same one only once", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("C1", mode);
        const deps = seamDeps(h);
        const documentId = randomUUID();
        await h.deps.documents.create({
          id: documentId, businessId: h.businessId, uploaderId: h.ownerId, privateObjectKey: `private/${documentId}`, originalFileName: "voucher.pdf",
          originalMimeType: "application/pdf", originalSizeBytes: 10, checksum: `sum-${documentId}`, status: "uploaded", createdAt: new Date().toISOString(),
        });

        const first = await recordDistribution(h.businessId, h.ownerId, { date: "2026-06-30", shareholderName: "Jane Example", amountPence: 250_000, voucherDocumentId: documentId, notes: "Interim" }, deps);
        await recordDistribution(h.businessId, h.ownerId, { date: "2026-12-15", shareholderName: "Sam Sample", amountPence: 125_050 }, deps);
        const again = await recordDistribution(h.businessId, h.ownerId, { date: "2026-06-30", shareholderName: " Jane Example ", amountPence: 250_000, notes: "Interim" }, deps);
        expect(again.id).toBe(first.id);
        await recordDistribution(h.businessId, h.ownerId, { date: "2025-12-15", shareholderName: "Jane Example", amountPence: 99_900 }, deps);

        const rows = await listDistributionRecords(h.businessId, h.ownerId, { from: "2026-01-01", to: "2026-12-31" }, deps);
        expect(rows.map((row) => [row.date, row.shareholderName, row.amountPence])).toEqual([["2026-06-30", "Jane Example", 250_000], ["2026-12-15", "Sam Sample", 125_050]]);
        const audit = (await h.persistence.tenancyRepository.listAuditEvents(h.businessId)).filter((event) => event.type === "distribution_recorded");
        expect(audit).toHaveLength(3);

        const pack = await buildPack(h.businessId, "distributions", "2026", h.ownerId, deps);
        expect(pack.figures.find((figure) => figure.key === "total")?.value).toBe(375_050);
        expect(pack.figures.find((figure) => figure.key === "voucher_notice")).toMatchObject({ kind: "text", value: VOUCHER_NOTICE });
        expect(pack.figures.filter((figure) => /^distribution_\d+$/.test(figure.key)).map((figure) => figure.value)).toEqual([250_000, 125_050]);
        expect(pack.figures.filter((figure) => /_voucher$/.test(figure.key)).map((figure) => figure.value)).toEqual(["yes", "no"]);
        expect(pack.officialUrl).toBeNull();
        expect(pack.financialYearId).toBeNull();

        const text = flat(extractPdfText(pack.pdf!));
        for (const expected of ["2026-06-30", "Jane Example", "£2,500.00", "2026-12-15", "Sam Sample", "£1,250.50", "£3,750.50", flat(VOUCHER_NOTICE)]) expect(text).toContain(expected);
        expect(text).not.toContain("2025-12-15");
        expect(text).not.toMatch(/debit|credit|journal|nominal/i);
        expect(pack.csv).toContain("Jane Example,2500.00");

        const rebuilt = await buildPack(h.businessId, "distributions", "2026", h.ownerId, deps);
        expect(rebuilt.id).toBe(pack.id);
      } finally {
        await mode.close();
      }
    }, 90_000);

    it("lets a viewer list but not record, and rejects bad input and a voucher of another business", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("C1", mode);
        const other = await filingHarness("C1", mode);
        const deps = seamDeps(h);
        const viewer = await h.addMember("viewer");
        await recordDistribution(h.businessId, h.ownerId, { date: "2026-03-01", shareholderName: "Jane Example", amountPence: 10_000 }, deps);

        await expect(recordDistribution(h.businessId, viewer, { date: "2026-03-02", shareholderName: "Jane Example", amountPence: 10_000 }, deps)).rejects.toMatchObject({ code: "INSUFFICIENT_CAPABILITY" });
        await expect(listDistributionRecords(h.businessId, viewer, undefined, deps)).resolves.toHaveLength(1);
        await expect(buildPack(h.businessId, "distributions", "2026", viewer, deps)).rejects.toMatchObject({ code: "INSUFFICIENT_CAPABILITY" });

        const bad = (patch: Record<string, unknown>) => recordDistribution(h.businessId, h.ownerId, { date: "2026-03-03", shareholderName: "Jane Example", amountPence: 100, ...patch } as never, deps);
        await expect(bad({ date: "2026-02-30" })).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        await expect(bad({ amountPence: 0 })).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        await expect(bad({ amountPence: 10.5 })).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        await expect(bad({ shareholderName: "  " })).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        await expect(bad({ shareholderName: "x".repeat(201) })).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        await expect(bad({ notes: "n".repeat(501) })).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        await expect(bad({ voucherDocumentId: randomUUID() })).rejects.toMatchObject({ code: "INVALID_REQUEST" });

        const foreignId = randomUUID();
        await h.deps.documents.create({
          id: foreignId, businessId: other.businessId, uploaderId: other.ownerId, privateObjectKey: `private/${foreignId}`, originalFileName: "voucher.pdf",
          originalMimeType: "application/pdf", originalSizeBytes: 10, checksum: `sum-${foreignId}`, status: "uploaded", createdAt: new Date().toISOString(),
        });
        await expect(bad({ voucherDocumentId: foreignId })).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        await expect(listDistributionRecords(h.businessId, h.ownerId, undefined, deps)).resolves.toHaveLength(1);
      } finally {
        await mode.close();
      }
    }, 90_000);

    it("builds an empty record for a year with no distributions", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("C1", mode);
        const pack = await buildPack(h.businessId, "distributions", "2026", h.ownerId, seamDeps(h));
        expect(pack.figures.find((figure) => figure.key === "total")?.value).toBe(0);
        expect(flat(extractPdfText(pack.pdf!))).toContain("No distributions are recorded for 2026.");
        await expect(buildPack(h.businessId, "distributions", "2026-Q1", h.ownerId, seamDeps(h))).rejects.toMatchObject({ code: "INVALID_REQUEST" });
      } finally {
        await mode.close();
      }
    }, 90_000);
  });
}

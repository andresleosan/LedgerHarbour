import { describe, expect, it } from "vitest";

import { buildPack, downloadPack } from "../../../src/modules/filings/pack";
import { extractPdfText } from "../../../src/modules/pdf/extract-text";
import { saveProfileAnswers } from "../../../src/modules/profile/service";
import { profileDepsFor } from "../../helpers/synthetic/profile";
import { workedQuarter } from "../../helpers/synthetic/gst";
import { filingHarness, MODES, type FilingHarness } from "../../helpers/synthetic/filings";

const TIN = "TIN-4455667";
const GST_NUMBER = "GST-9988776";

/** Task 6's worked quarter, moved to October to December so the return falls due on 2027-01-31. */
async function postFourthQuarter(h: FilingHarness) {
  for (const posting of workedQuarter()) {
    const moved = posting.date.replace("-07-", "-10-").replace("-08-", "-11-").replace("-09-", "-12-");
    const lines = posting.lines.map((line) => (line.account === "bank:main" ? { ...line, account: `bank:${h.bankAccountId}` } : line));
    await h.ledger.post({ businessId: h.businessId, ...posting, date: moved, lines });
  }
}

for (const [name, create] of MODES) {
  describe(`GST filing pack: ${name}`, () => {
    it("prints the eight figures in form order, the identifiers unmasked on the pack only, the form address, the pay-by date and the amount", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S2", mode);
        await saveProfileAnswers(h.businessId, { identifiers: { tin: TIN, gstNumber: GST_NUMBER } }, h.ownerId, profileDepsFor(h.persistence));
        await postFourthQuarter(h);

        const pack = await buildPack(h.businessId, "gst_return", "2026-Q4", h.ownerId, h.deps);
        expect(pack.figures.filter((figure) => figure.key.startsWith("box")).map((figure) => figure.value)).toEqual([1_200_000, 200_000, 1_000_000, 400_000, 80_000, 50_000, 19_000, 31_000]);
        expect(pack.officialUrl).toBe("https://empret.jsytax.je/gstsecure/its_gstwebret.aspx");
        expect(pack.payByDate).toBe("2027-01-31");
        expect(pack.payPence).toBe(31_000);

        const pdf = extractPdfText(pack.pdf!);
        expect(pdf).toContain(GST_NUMBER);
        expect(pdf).toContain(TIN);
        expect(pdf).toContain("https://empret.jsytax.je/gstsecure/its_gstwebret.aspx");
        expect(pdf).toContain("2027-01-31");
        expect(pdf).toContain("£310.00");
        const positions = [1, 2, 3, 4, 5, 6, 7, 8].map((box) => pdf.indexOf(`Box ${box}:`));
        expect(positions.every((position, index) => position >= 0 && (index === 0 || position > positions[index - 1]))).toBe(true);
        expect(pack.csv).toContain(GST_NUMBER);

        // Stored figures and the audit trail carry the masked form only.
        const stored = JSON.stringify(pack.figures);
        expect(stored).not.toContain(GST_NUMBER);
        expect(stored).not.toContain(TIN);
        expect(pack.figures.find((figure) => figure.key === "gst_number")?.value).toBe("********776");
        expect(JSON.stringify(await h.persistence.tenancyRepository.listAuditEvents(h.businessId))).not.toContain(GST_NUMBER);
        expect(pack.ruleRows.every((rule) => rule.sourceUrl !== "" && rule.readOn !== "")).toBe(true);
        const csv = await downloadPack(h.businessId, pack.id, "csv", h.ownerId, h.deps);
        expect(csv.contentType).toContain("text/csv");
      } finally {
        await mode.close();
      }
    }, 90_000);

    it("masks the identifiers when a bookkeeper builds it and refuses to approve until the owner builds it again", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S2", mode);
        await saveProfileAnswers(h.businessId, { identifiers: { tin: TIN, gstNumber: GST_NUMBER } }, h.ownerId, profileDepsFor(h.persistence));
        await postFourthQuarter(h);
        const bookkeeper = await h.addMember("general_admin");
        const masked = await buildPack(h.businessId, "gst_return", "2026-Q4", bookkeeper, h.deps);
        expect(extractPdfText(masked.pdf!)).not.toContain(GST_NUMBER);
        expect(extractPdfText(masked.pdf!)).toContain("776");
        const { approvePack } = await import("../../../src/modules/filings/pack");
        await expect(approvePack(h.businessId, masked.id, h.ownerId, h.deps)).rejects.toMatchObject({ code: "IDENTIFIERS_MASKED" });
        const owner = await buildPack(h.businessId, "gst_return", "2026-Q4", h.ownerId, h.deps);
        expect(owner.id).toBe(masked.id);
        expect(extractPdfText(owner.pdf!)).toContain(GST_NUMBER);
        await expect(downloadPack(h.businessId, owner.id, "pdf", bookkeeper, h.deps)).rejects.toMatchObject({ code: "INSUFFICIENT_CAPABILITY" });
        await expect(approvePack(h.businessId, owner.id, h.ownerId, h.deps)).resolves.toMatchObject({ status: "approved" });
      } finally {
        await mode.close();
      }
    }, 90_000);

    it("cannot be approved while the registration numbers are missing", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S2", mode);
        await postFourthQuarter(h);
        const pack = await buildPack(h.businessId, "gst_return", "2026-Q4", h.ownerId, h.deps);
        const { approvePack } = await import("../../../src/modules/filings/pack");
        await expect(approvePack(h.businessId, pack.id, h.ownerId, h.deps)).rejects.toMatchObject({ code: "NOT_READY" });
        await expect(buildPack(h.businessId, "gst_return", "2026-Q3", h.ownerId, h.deps).then((built) => built.figures.find((figure) => figure.key === "box8")?.value)).resolves.toBe(0);
      } finally {
        await mode.close();
      }
    }, 90_000);
  });
}

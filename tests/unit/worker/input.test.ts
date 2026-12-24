import { createHash } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import { imageMagickCommand, isPassThroughJpeg, PASS_THROUGH_MAX_PIXELS, WorkerInputError, workerCanPrepare, workerInput, workerInputType, type WorkerInputSources } from "../../../src/modules/worker/input";
import { countPdfPages } from "../../../src/modules/documents/pdf-pages";
import { jpegInfo } from "../../../src/modules/worker/jpeg";
import type { WorkerJob } from "../../../src/modules/worker/queue";
import { inventedJpeg } from "./jpeg-fixture";

// LH-082: which bytes a job hands to the local reader. Invented documents only.
const pdf = new TextEncoder().encode("%PDF-1.4 invented statement");
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

function job(kind: WorkerJob["kind"], subjectId: string, businessId = "biz-a"): WorkerJob {
  const at = "2026-12-20T10:00:00.000Z";
  return {
    id: "00000000-0000-4000-8000-000000000001", businessId, kind, subjectId, status: "claimed", attempts: 1, payload: null, failure: null, workerId: "pc-test",
    leaseUntil: at, progressPage: null, progressPages: null, createdAt: at, updatedAt: at, expiresAt: at,
  };
}

function sources(overrides: { readingStatus?: string; documentBusiness?: string; mimeType?: string; photo?: Uint8Array; checksum?: string } = {}): WorkerInputSources {
  const stored = overrides.mimeType?.startsWith("image/") ? overrides.photo ?? png : pdf;
  const checksum = overrides.checksum === undefined ? createHash("sha256").update(stored).digest("hex") : overrides.checksum;
  return {
    reading: async (businessId, id) => (businessId === "biz-a" && id === "reading-1" ? { documentId: "doc-1", status: (overrides.readingStatus ?? "reading") as never } : null),
    document: async (id) => (id === "doc-1" ? { businessId: (overrides.documentBusiness ?? "biz-a") as never, privateObjectKey: "key-1", originalMimeType: overrides.mimeType ?? "application/pdf", checksum } : null),
    bytes: async (key) => (key === "key-1" ? stored : new Uint8Array()),
  };
}

const fakeJpeg = async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
/** Whether ImageMagick is installed, as the test wants it. */
const converter = (installed: boolean) => async () => installed;
const text = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");

describe("workerInput", () => {
  it("a statement job hands over its reading's pdf as stored", async () => {
    const file = await workerInput(job("statement_read", "reading-1"), sources());
    expect(file.mimeType).toBe("application/pdf");
    expect(Buffer.from(file.bytes).equals(Buffer.from(pdf))).toBe(true);
    expect(await workerInputType(job("statement_read", "reading-1"), sources())).toBe("application/pdf");
  });

  it("an invoice pdf goes as it is and a photo as a jpeg", async () => {
    expect((await workerInput(job("invoice_read", "doc-1"), sources(), fakeJpeg, converter(false))).mimeType).toBe("application/pdf");
    const photo = await workerInput(job("invoice_read", "doc-1"), sources({ mimeType: "image/png" }), fakeJpeg, converter(true));
    expect(photo.mimeType).toBe("image/jpeg");
    expect([photo.bytes[0], photo.bytes[1]]).toEqual([0xff, 0xd8]);
    expect(await workerInputType(job("invoice_read", "doc-1"), sources({ mimeType: "image/heic" }))).toBe("image/jpeg");
  });

  it("the photo of a statement goes inside a PDF of one page, which is all the reader takes of one (LH-082)", async () => {
    const photo = inventedJpeg({ width: 1200, height: 1600, orientation: 6 });
    const given = sources({ mimeType: "image/jpeg", photo });
    const file = await workerInput(job("statement_read", "reading-1"), given, fakeJpeg, converter(false));
    expect(file.mimeType).toBe("application/pdf");
    expect(countPdfPages(file.bytes)).toBe(1);
    expect(text(file.bytes)).toContain("/DCTDecode");
    // The page lies the way the photo was taken, turned.
    expect(text(file.bytes)).toContain("/MediaBox [0 0 842 631.5]");
    expect(await workerInputType(job("statement_read", "reading-1"), given)).toBe("application/pdf");
    expect((await workerInput(job("statement_read", "reading-1"), given, fakeJpeg, converter(false))).bytes).toEqual(file.bytes);
  });

  it("hands over as it is a paper from before fingerprints were kept, and says so (LH-082)", async () => {
    const said = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const checksum of ["", null as unknown as string]) expect((await workerInput(job("invoice_read", "doc-1"), sources({ checksum }))).bytes).toEqual(pdf);
    expect(said).toHaveBeenCalledWith("stored document has no fingerprint", expect.any(String));
    said.mockRestore();
  });

  it("never hands over something other than what was uploaded (LH-082)", async () => {
    await expect(workerInput(job("invoice_read", "doc-1"), sources({ checksum: "0".repeat(64) }))).rejects.toMatchObject({ code: "altered" });
    // A download cut short is asked for again.
    let asked = 0;
    const given = sources();
    const cut: WorkerInputSources = { ...given, bytes: async (key) => (asked++ === 0 ? pdf.slice(0, 5) : given.bytes(key)) };
    expect((await workerInput(job("invoice_read", "doc-1"), cut)).bytes).toEqual(pdf);
  });

  it("a discarded reading has nothing to hand over", async () => {
    await expect(workerInput(job("statement_read", "reading-1"), sources({ readingStatus: "discarded" }))).rejects.toMatchObject({ code: "missing" });
  });

  it("never hands over another business's document", async () => {
    await expect(workerInput(job("invoice_read", "doc-1"), sources({ documentBusiness: "biz-b" }))).rejects.toMatchObject({ code: "missing" });
    await expect(workerInput(job("statement_read", "reading-1", "biz-b"), sources())).rejects.toMatchObject({ code: "missing" });
  });

  it("a photo that cannot be converted is unreadable, and so is a paper of another type", async () => {
    const broken = async () => { throw new Error("convert failed"); };
    await expect(workerInput(job("invoice_read", "doc-1"), sources({ mimeType: "image/png" }), broken, converter(true))).rejects.toBeInstanceOf(WorkerInputError);
    await expect(workerInput(job("invoice_read", "doc-1"), sources({ mimeType: "image/png" }), async () => png, converter(true))).rejects.toMatchObject({ code: "unreadable" });
    await expect(workerInput(job("invoice_read", "doc-1"), sources({ mimeType: "text/plain" }))).rejects.toMatchObject({ code: "unreadable" });
  });

  it("a JPEG within the limits goes without ImageMagick, its place and camera data dropped and its orientation kept", async () => {
    const photo = inventedJpeg({ width: 2400, height: 1800, orientation: 6, comment: "INVENTED-COMMENT" });
    const neverCalled = async () => { throw new Error("the converter must not run"); };
    const file = await workerInput(job("invoice_read", "doc-1"), sources({ mimeType: "image/jpeg", photo }), neverCalled, converter(false));
    expect(file.mimeType).toBe("image/jpeg");
    expect(jpegInfo(file.bytes)).toEqual({ width: 2400, height: 1800, orientation: 6 });
    expect(text(file.bytes)).not.toContain("GPS-INVENTED-POS");
    expect(text(file.bytes)).not.toContain("INVENTED-COMMENT");
  });

  it("an upright JPEG goes as it is even with ImageMagick; a turned one is turned by it when it is there", async () => {
    const upright = inventedJpeg({ width: 1200, height: 900 });
    const neverCalled = async () => { throw new Error("the converter must not run"); };
    expect((await workerInput(job("invoice_read", "doc-1"), sources({ mimeType: "image/jpeg", photo: upright }), neverCalled, converter(true))).mimeType).toBe("image/jpeg");
    let converted = 0;
    const turned = inventedJpeg({ width: 1200, height: 900, orientation: 8 });
    await workerInput(job("invoice_read", "doc-1"), sources({ mimeType: "image/jpeg", photo: turned }), async () => { converted += 1; return upright; }, converter(true));
    expect(converted).toBe(1);
  });

  it("without ImageMagick, a phone photo larger than 2400 px goes as it is, metadata dropped, orientation kept", async () => {
    const big = inventedJpeg({ width: 8064, height: 6048, orientation: 6, comment: "INVENTED-COMMENT" });
    const neverCalled = async () => { throw new Error("the converter must not run"); };
    const file = await workerInput(job("invoice_read", "doc-1"), sources({ mimeType: "image/jpeg", photo: big }), neverCalled, converter(false));
    expect(file.mimeType).toBe("image/jpeg");
    expect(jpegInfo(file.bytes)).toEqual({ width: 8064, height: 6048, orientation: 6 });
    expect(text(file.bytes)).not.toContain("GPS-INVENTED-POS");
    expect(text(file.bytes)).not.toContain("INVENTED-COMMENT");
    // With ImageMagick it is made smaller and upright before the download.
    let converted = 0;
    await workerInput(job("invoice_read", "doc-1"), sources({ mimeType: "image/jpeg", photo: big }), async () => { converted += 1; return inventedJpeg({ width: 2400, height: 1800 }); }, converter(true));
    expect(converted).toBe(1);
  });

  it("without ImageMagick, a JPEG of more than 50 megapixels or another kind of photo cannot be handed over, and says why", async () => {
    expect(PASS_THROUGH_MAX_PIXELS).toBe(50_000_000);
    const huge = inventedJpeg({ width: 10_000, height: 5_001 });
    expect(isPassThroughJpeg(huge, "image/jpeg")).toBe(false);
    expect(isPassThroughJpeg(inventedJpeg({ width: 10_000, height: 5_000 }), "image/jpeg")).toBe(true);
    await expect(workerInput(job("invoice_read", "doc-1"), sources({ mimeType: "image/jpeg", photo: huge }), fakeJpeg, converter(false))).rejects.toMatchObject({ code: "converter_missing" });
    await expect(workerInput(job("invoice_read", "doc-1"), sources({ mimeType: "image/png" }), fakeJpeg, converter(false))).rejects.toMatchObject({ code: "converter_missing" });
    // A file named .jpg that is not a JPEG is not passed through either.
    expect(isPassThroughJpeg(png, "image/jpeg")).toBe(false);
  });

  it("says before queueing whether the paper can reach the reader on this machine", async () => {
    expect(await workerCanPrepare(pdf, "application/pdf", converter(false))).toBe(true);
    expect(await workerCanPrepare(inventedJpeg({ width: 2000, height: 1000 }), "image/jpeg", converter(false))).toBe(true);
    expect(await workerCanPrepare(inventedJpeg({ width: 4000, height: 3000 }), "image/jpeg", converter(false))).toBe(true);
    expect(await workerCanPrepare(inventedJpeg({ width: 12_000, height: 9_000 }), "image/jpeg", converter(false))).toBe(false);
    expect(await workerCanPrepare(inventedJpeg({ width: 12_000, height: 9_000 }), "image/jpeg", converter(true))).toBe(true);
    expect(await workerCanPrepare(png, "image/heic", converter(false))).toBe(false);
    expect(await workerCanPrepare(png, "text/plain", converter(true))).toBe(false);
  });

  it("a proposal has no file", async () => {
    await expect(workerInput(job("line_proposal", "anything"), sources())).rejects.toMatchObject({ code: "missing" });
  });

  it("never calls the windows convert tool", () => {
    expect(imageMagickCommand("win32")).toBe("magick");
    expect(imageMagickCommand("linux")).toBe("convert");
  });
});

import { describe, expect, it } from "vitest";

import { imageMagickCommand, WorkerInputError, workerInput, workerInputType, type WorkerInputSources } from "../../../src/modules/worker/input";
import type { WorkerJob } from "../../../src/modules/worker/queue";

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

function sources(overrides: { readingStatus?: string; documentBusiness?: string; mimeType?: string } = {}): WorkerInputSources {
  return {
    reading: async (businessId, id) => (businessId === "biz-a" && id === "reading-1" ? { documentId: "doc-1", status: (overrides.readingStatus ?? "reading") as never } : null),
    document: async (id) => (id === "doc-1" ? { businessId: (overrides.documentBusiness ?? "biz-a") as never, privateObjectKey: "key-1", originalMimeType: overrides.mimeType ?? "application/pdf" } : null),
    bytes: async (key) => (key === "key-1" ? (overrides.mimeType?.startsWith("image/") ? png : pdf) : new Uint8Array()),
  };
}

const fakeJpeg = async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);

describe("workerInput", () => {
  it("a statement job hands over its reading's pdf as stored", async () => {
    const file = await workerInput(job("statement_read", "reading-1"), sources());
    expect(file.mimeType).toBe("application/pdf");
    expect(Buffer.from(file.bytes).equals(Buffer.from(pdf))).toBe(true);
    expect(await workerInputType(job("statement_read", "reading-1"), sources())).toBe("application/pdf");
  });

  it("an invoice pdf goes as it is and a photo as a jpeg", async () => {
    expect((await workerInput(job("invoice_read", "doc-1"), sources(), fakeJpeg)).mimeType).toBe("application/pdf");
    const photo = await workerInput(job("invoice_read", "doc-1"), sources({ mimeType: "image/png" }), fakeJpeg);
    expect(photo.mimeType).toBe("image/jpeg");
    expect([photo.bytes[0], photo.bytes[1]]).toEqual([0xff, 0xd8]);
    expect(await workerInputType(job("invoice_read", "doc-1"), sources({ mimeType: "image/heic" }))).toBe("image/jpeg");
  });

  it("a discarded reading has nothing to hand over", async () => {
    await expect(workerInput(job("statement_read", "reading-1"), sources({ readingStatus: "discarded" }))).rejects.toMatchObject({ code: "missing" });
  });

  it("never hands over another business's document", async () => {
    await expect(workerInput(job("invoice_read", "doc-1"), sources({ documentBusiness: "biz-b" }))).rejects.toMatchObject({ code: "missing" });
    await expect(workerInput(job("statement_read", "reading-1", "biz-b"), sources())).rejects.toMatchObject({ code: "missing" });
  });

  it("a photo that cannot be converted is unreadable, and so is a statement that is not a pdf", async () => {
    const broken = async () => { throw new Error("convert failed"); };
    await expect(workerInput(job("invoice_read", "doc-1"), sources({ mimeType: "image/png" }), broken)).rejects.toBeInstanceOf(WorkerInputError);
    await expect(workerInput(job("invoice_read", "doc-1"), sources({ mimeType: "image/png" }), async () => png)).rejects.toMatchObject({ code: "unreadable" });
    await expect(workerInput(job("statement_read", "reading-1"), sources({ mimeType: "image/png" }))).rejects.toMatchObject({ code: "unreadable" });
    await expect(workerInput(job("invoice_read", "doc-1"), sources({ mimeType: "text/plain" }))).rejects.toMatchObject({ code: "unreadable" });
  });

  it("a proposal has no file", async () => {
    await expect(workerInput(job("line_proposal", "anything"), sources())).rejects.toMatchObject({ code: "missing" });
  });

  it("never calls the windows convert tool", () => {
    expect(imageMagickCommand("win32")).toBe("magick");
    expect(imageMagickCommand("linux")).toBe("convert");
  });
});

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import type { StatementReadingRecord } from "../bank/reading-repository";
import type { Document } from "../documents/document-service";
import { MAX_UPLOAD_SIZE_BYTES } from "../documents/file-validation";
// The same limits, time and formats as the Tesseract reader.
import { CONVERT_LIMITS, IMAGE_FORMATS, MAX_EDGE, TIME_LIMIT_MS } from "../invoices/local-ocr-provider";
import { imageConverterAvailable, imageMagickCommand } from "../invoices/tool-probe";
import type { PersistenceContext } from "../persistence/repository-factory";
import type { BusinessId } from "../tenancy/types";
import { jpegAsPdf } from "../pdf/photo";
import { jpegInfo, stripJpegMetadata } from "./jpeg";
import type { WorkerJob } from "./queue";

export { imageMagickCommand };

/** LH-082: what the local reader downloads for a statement or an invoice job. Photos always arrive as JPEG. */
export type WorkerFileType = "application/pdf" | "image/jpeg";
export interface WorkerFile {
  bytes: Uint8Array;
  mimeType: WorkerFileType;
}

/**
 * Where a job's document comes from. Small on purpose, so a test (or another store) can stand in for the app's
 * repositories: a statement job's subject is the reading's id, an invoice job's subject is the document's id.
 */
export interface WorkerInputSources {
  reading(businessId: BusinessId, readingId: string): Promise<Pick<StatementReadingRecord, "documentId" | "status"> | null>;
  document(documentId: string): Promise<Pick<Document, "businessId" | "privateObjectKey" | "originalMimeType" | "checksum"> | null>;
  bytes(objectKey: string): Promise<Uint8Array>;
}

export function persistenceInputSources(
  persistence: Pick<PersistenceContext, "statementReadingRepository" | "documentRepository" | "storage">,
): WorkerInputSources {
  return {
    reading: (businessId, readingId) => persistence.statementReadingRepository.find(businessId, readingId),
    document: (documentId) => persistence.documentRepository.findById(documentId),
    bytes: async (objectKey) => new Uint8Array(await new Response(await persistence.storage.get(objectKey)).arrayBuffer()),
  };
}

/**
 * "missing": the document is gone or no longer belongs to the job. "unreadable": it is there but cannot be handed over.
 * "altered": what the store gives back is not what was uploaded.
 * "converter_missing": the photo needs ImageMagick to be handed over (it is not a JPEG, or is too big) and there is none.
 */
export class WorkerInputError extends Error {
  readonly name = "WorkerInputError";
  constructor(readonly code: "missing" | "unreadable" | "altered" | "converter_missing") {
    super(code);
  }
}

async function sourceOf(job: WorkerJob, sources: WorkerInputSources) {
  if (job.kind === "line_proposal") throw new WorkerInputError("missing");
  let documentId = job.subjectId;
  if (job.kind === "statement_read") {
    const reading = await sources.reading(job.businessId as BusinessId, job.subjectId);
    // Only a reading still waiting for its read; a discarded one has nothing to hand over.
    if (!reading || reading.status !== "reading") throw new WorkerInputError("missing");
    documentId = reading.documentId;
  }
  const document = await sources.document(documentId);
  // The document must be the job's business's: a job never reaches another business's papers.
  if (!document || document.businessId !== job.businessId) throw new WorkerInputError("missing");
  const mimeType = document.originalMimeType;
  if (mimeType !== "application/pdf" && !IMAGE_FORMATS.has(mimeType)) throw new WorkerInputError("unreadable");
  return document;
}

export const sha256Of = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** The paper exactly as it was uploaded, by its fingerprint; a download that came wrong is asked for once more. */
async function uploadedBytes(document: Pick<Document, "privateObjectKey" | "checksum">, job: WorkerJob, sources: WorkerInputSources): Promise<Uint8Array> {
  if (!document.checksum) {
    // Stored before fingerprints were kept: there is nothing to compare with, and the paper can be read all the same.
    console.warn("stored document has no fingerprint", JSON.stringify({ jobId: job.id, kind: job.kind }));
    return sources.bytes(document.privateObjectKey);
  }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const bytes = await sources.bytes(document.privateObjectKey);
    if (sha256Of(bytes) === document.checksum) return bytes;
  }
  throw new WorkerInputError("altered");
}

const HANDED_KEPT = 200;
/** The fingerprint of the last file handed over for each job, in this process. */
const handed = new Map<string, string>();

export function noteHandedInput(jobId: string, sha256: string): void {
  handed.delete(jobId);
  handed.set(jobId, sha256);
  if (handed.size > HANDED_KEPT) handed.delete(handed.keys().next().value!);
}

/** Whether a result that names the file it read (`X-Input-SHA256`) names another one. A reader that does not say, or a file handed over by another process, passes. */
export function readAnotherInput(jobId: string, sha256: string | null): boolean {
  const known = handed.get(jobId);
  return sha256 !== null && known !== undefined && known !== sha256.trim().toLowerCase();
}

/** The type the reader will receive for a job, told when the job is claimed. */
export async function workerInputType(job: WorkerJob, sources: WorkerInputSources): Promise<WorkerFileType> {
  const document = await sourceOf(job, sources);
  return job.kind === "statement_read" || document.originalMimeType === "application/pdf" ? "application/pdf" : "image/jpeg";
}

export type ImageToJpeg = (bytes: Uint8Array, mimeType: string) => Promise<Uint8Array>;

/** The longest edge the converter gives a photo (MAX_EDGE). A JPEG within it goes as it is even with ImageMagick. */
export const PASS_THROUGH_MAX_EDGE = Number(MAX_EDGE);

/**
 * The most pixels of a JPEG handed over as it is, without ImageMagick: 50 megapixels. The local reader decodes the photo
 * whole before scaling it down to its own size (worker/src/documents/image.ts), about 4 bytes a pixel, so this keeps one
 * photo under some 200 MB of the reader's memory. Phone cameras give 12 to 48 megapixels (a 48 MP photo is 8064 × 6048);
 * a 200 MP one, or a JPEG whose header claims a huge picture in a small file, is refused with a clear reason.
 */
export const PASS_THROUGH_MAX_PIXELS = 50_000_000;

/**
 * A photo that is already a JPEG the reader can take as it is: its markers hold together, it is within the upload size
 * (10 MB) and it has at most PASS_THROUGH_MAX_PIXELS, whatever its longest edge. Read from the header alone, in JavaScript.
 */
export function isPassThroughJpeg(bytes: Uint8Array, mimeType: string): boolean {
  if (mimeType !== "image/jpeg" || bytes.byteLength < 4 || bytes.byteLength > MAX_UPLOAD_SIZE_BYTES) return false;
  const info = jpegInfo(bytes);
  return info !== null && info.width * info.height <= PASS_THROUGH_MAX_PIXELS;
}

/**
 * Whether this app can hand the paper to the reader: a PDF always; a JPEG within the limits always; any other photo
 * (HEIC, PNG, TIFF, or a JPEG of more than PASS_THROUGH_MAX_PIXELS) only with ImageMagick installed. Checked before a job is queued, so the owner
 * hears it at once instead of after a wait.
 */
export async function workerCanPrepare(bytes: Uint8Array, mimeType: string, converter: () => Promise<boolean> = imageConverterAvailable): Promise<boolean> {
  if (mimeType === "application/pdf") return true;
  if (!IMAGE_FORMATS.has(mimeType)) return false;
  return isPassThroughJpeg(bytes, mimeType) || converter();
}

/** The file of a job. The reader takes statements as PDF only, so the photo of one goes inside a PDF of one page. */
export async function workerInput(
  job: WorkerJob,
  sources: WorkerInputSources,
  toJpeg: ImageToJpeg = imageToJpeg,
  converter: () => Promise<boolean> = imageConverterAvailable,
): Promise<WorkerFile> {
  const file = await paperOf(job, sources, toJpeg, converter);
  if (job.kind !== "statement_read" || file.mimeType === "application/pdf") return file;
  const info = jpegInfo(file.bytes);
  const bytes = info ? await jpegAsPdf(file.bytes, info).catch(() => null) : null;
  if (!bytes || bytes.byteLength > MAX_UPLOAD_SIZE_BYTES) throw new WorkerInputError("unreadable");
  return { bytes, mimeType: "application/pdf" };
}

/**
 * The paper of a statement or invoice job: a PDF as stored; a JPEG within the limits (10 MB, 50 megapixels) as it is,
 * only without its metadata (stripJpegMetadata: the place and camera data go, the orientation stays); any other photo, or a JPEG with an
 * orientation to apply, turned upright and into a JPEG by ImageMagick when it is installed.
 */
async function paperOf(job: WorkerJob, sources: WorkerInputSources, toJpeg: ImageToJpeg, converter: () => Promise<boolean>): Promise<WorkerFile> {
  const document = await sourceOf(job, sources);
  const bytes = await uploadedBytes(document, job, sources);
  if (bytes.byteLength < 1 || bytes.byteLength > MAX_UPLOAD_SIZE_BYTES) throw new WorkerInputError("unreadable");
  if (document.originalMimeType === "application/pdf") return { bytes, mimeType: "application/pdf" };
  const canConvert = await converter();
  if (isPassThroughJpeg(bytes, document.originalMimeType)) {
    const info = jpegInfo(bytes)!;
    const small = Math.max(info.width, info.height) <= PASS_THROUGH_MAX_EDGE;
    // No converter, or small and upright already: it goes as it is, its orientation tag telling the reader how to turn
    // it; the reader scales a large photo down itself. With a converter, a large or turned photo is made smaller and
    // upright here, which also shortens the download.
    if (!canConvert || (small && info.orientation === 1)) {
      const stripped = stripJpegMetadata(bytes);
      if (stripped) return { bytes: stripped, mimeType: "image/jpeg" };
    }
  }
  if (!canConvert) throw new WorkerInputError("converter_missing");
  let jpeg: Uint8Array;
  try {
    jpeg = await toJpeg(bytes, document.originalMimeType);
  } catch {
    throw new WorkerInputError("unreadable");
  }
  if (jpeg.byteLength < 2 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg.byteLength > MAX_UPLOAD_SIZE_BYTES) throw new WorkerInputError("unreadable");
  return { bytes: jpeg, mimeType: "image/jpeg" };
}

const runFile = promisify(execFile);

/** A photo (JPEG, PNG, HEIC or TIFF) upright, at most 2400 px on its long edge, as a JPEG of quality 90 without metadata. */
export async function imageToJpeg(bytes: Uint8Array, mimeType: string): Promise<Uint8Array> {
  const format = IMAGE_FORMATS.get(mimeType);
  if (!format) throw new WorkerInputError("unreadable");
  const directory = await mkdtemp(join(tmpdir(), "ledgerharbour-worker-"));
  try {
    const inputFile = join(directory, "input");
    const outputFile = join(directory, "page.jpg");
    await writeFile(inputFile, bytes, { mode: 0o600 });
    await runFile(imageMagickCommand(), [
      ...CONVERT_LIMITS,
      `${format}:${inputFile}[0]`,
      "-auto-orient", "-resize", `${MAX_EDGE}x${MAX_EDGE}>`,
      // A transparent PNG becomes white paper, and the photo's location and camera data stay behind.
      "-background", "white", "-alpha", "remove", "-strip",
      "-quality", "90",
      `jpeg:${outputFile}`,
    ], {
      cwd: directory,
      timeout: TIME_LIMIT_MS,
      killSignal: "SIGKILL",
      maxBuffer: 64 * 1024,
      env: {
        NODE_ENV: process.env.NODE_ENV,
        PATH: process.env.PATH,
        ...(process.platform === "win32" ? { SystemRoot: process.env.SystemRoot } : {}),
        LANG: "C.UTF-8",
        MAGICK_THREAD_LIMIT: "1",
        MAGICK_TEMPORARY_PATH: directory,
      },
    });
    return new Uint8Array(await readFile(outputFile));
  } catch {
    // Tool output can carry temporary paths; only the code leaves.
    throw new WorkerInputError("unreadable");
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}

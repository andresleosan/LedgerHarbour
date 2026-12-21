import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import type { StatementReadingRecord } from "../bank/reading-repository";
import type { Document } from "../documents/document-service";
import { MAX_UPLOAD_SIZE_BYTES } from "../documents/file-validation";
import type { PersistenceContext } from "../persistence/repository-factory";
import { sharedMemory } from "../shared/shared-memory";
import type { BusinessId } from "../tenancy/types";
import type { WorkerJobKind } from "./contract";
import type { WorkerJob, WorkerQueue } from "./queue";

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
  document(documentId: string): Promise<Pick<Document, "businessId" | "privateObjectKey" | "originalMimeType"> | null>;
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

/** "missing": the document is gone or no longer belongs to the job. "unreadable": it is there but cannot be handed over. */
export class WorkerInputError extends Error {
  readonly name = "WorkerInputError";
  constructor(readonly code: "missing" | "unreadable") {
    super(code);
  }
}

const IMAGE_FORMATS = new Map([
  ["image/jpeg", "jpeg"],
  ["image/png", "png"],
  ["image/heic", "heic"],
  ["image/tiff", "tiff"],
]);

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
  if (job.kind === "statement_read" && mimeType !== "application/pdf") throw new WorkerInputError("unreadable");
  if (mimeType !== "application/pdf" && !IMAGE_FORMATS.has(mimeType)) throw new WorkerInputError("unreadable");
  return document;
}

/** The type the reader will receive for a job, told when the job is claimed. */
export async function workerInputType(job: WorkerJob, sources: WorkerInputSources): Promise<WorkerFileType> {
  const document = await sourceOf(job, sources);
  return document.originalMimeType === "application/pdf" ? "application/pdf" : "image/jpeg";
}

export type ImageToJpeg = (bytes: Uint8Array, mimeType: string) => Promise<Uint8Array>;

/** The file of a statement or invoice job: a PDF as stored, a photo turned upright and into a JPEG. */
export async function workerInput(job: WorkerJob, sources: WorkerInputSources, toJpeg: ImageToJpeg = imageToJpeg): Promise<WorkerFile> {
  const document = await sourceOf(job, sources);
  const bytes = await sources.bytes(document.privateObjectKey);
  if (bytes.byteLength < 1 || bytes.byteLength > MAX_UPLOAD_SIZE_BYTES) throw new WorkerInputError("unreadable");
  if (document.originalMimeType === "application/pdf") return { bytes, mimeType: "application/pdf" };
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
// The same limits, time and environment as the Tesseract reader (local-ocr-provider.ts), which keeps them private.
const TIME_LIMIT_MS = 90_000;
const MAX_EDGE = "2400";
const CONVERT_LIMITS = [
  "-limit", "thread", "1",
  "-limit", "width", "12000",
  "-limit", "height", "12000",
  "-limit", "memory", "128MiB",
  "-limit", "map", "256MiB",
  "-limit", "disk", "128MiB",
  "-limit", "list-length", "16",
];

/** ImageMagick 6 on the server is `convert`; on Windows `convert` is a system tool, and ImageMagick 7 is `magick`. */
export function imageMagickCommand(platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? "magick" : "convert";
}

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

/**
 * Which job a job id names, for the routes that only get the id. The queue answers by kind and subject, so each claim is
 * remembered here (per process, like the queue's own waits) and the queue then says whether this worker still holds it.
 * ponytail: once the queue can find a job by its id, `heldJob` asks it directly and this index goes.
 */
interface ClaimIndex {
  jobs: Map<string, { kind: WorkerJobKind; subjectId: string }>;
}
const MAX_REMEMBERED = 1_000;
const claimIndex = () => sharedMemory<ClaimIndex>("workerClaimIndex", () => ({ jobs: new Map() }));

export function rememberClaim(job: Pick<WorkerJob, "id" | "kind" | "subjectId">): void {
  const { jobs } = claimIndex();
  jobs.delete(job.id);
  jobs.set(job.id, { kind: job.kind, subjectId: job.subjectId });
  while (jobs.size > MAX_REMEMBERED) jobs.delete(jobs.keys().next().value as string);
}

export function forgetClaim(jobId: string): void {
  claimIndex().jobs.delete(jobId);
}

export function claimedKind(jobId: string): WorkerJobKind | undefined {
  return claimIndex().jobs.get(jobId)?.kind;
}

/** The job, while `workerId` holds it with a lease that has not run out; null otherwise. */
export async function heldJob(queue: WorkerQueue, jobId: string, workerId: string, now: () => Date = () => new Date()): Promise<WorkerJob | null> {
  const remembered = claimIndex().jobs.get(jobId);
  if (!remembered) return null;
  const job = await queue.activeFor(remembered.kind, remembered.subjectId);
  if (!job || job.id !== jobId || job.status !== "claimed" || job.workerId !== workerId) return null;
  if (job.leaseUntil === null || Date.parse(job.leaseUntil) <= now().getTime()) return null;
  return job;
}

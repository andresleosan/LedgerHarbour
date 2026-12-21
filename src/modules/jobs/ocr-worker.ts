import type { OcrProvider } from "../invoices/ocr-provider";
import { OcrProviderError } from "../invoices/ocr-provider";
import { createOcrProvider, OcrConfigurationError } from "../invoices/ocr-provider-factory";
import {
  createInvoiceFromOcr,
  resolveDefaultDocumentRepository,
  resolveDefaultStorage,
  setDocumentState,
  type InvoiceRepository,
} from "../invoices/invoice-service";
import type { DocumentRepository } from "../documents/document-service";
import type { StorageAdapter } from "../documents/storage-adapter";
import type { WorkerQueue } from "../worker/queue";
import { defaultOnboardingRepository, type OnboardingRepository } from "../tenancy/business-service";
import { BusinessLifecycleError, requireBusinessOperational } from "../tenancy/business-lifecycle-service";
import { createTenantContext } from "../tenancy/tenant-context";
import {
  getJobDependencies,
  JOB_ERROR_CODES,
  JobError,
  MAX_RETRY_COUNT,
  type Job,
  type JobRepository,
  type JobServiceDependencies,
} from "./job-service";

const GENERIC_FAILURE = "OCR processing failed.";

export interface OcrWorkerDependencies extends JobServiceDependencies {
  tenancyRepository?: OnboardingRepository;
  documentRepository?: DocumentRepository;
  invoices?: InvoiceRepository;
  jobs?: JobRepository;
  storage?: StorageAdapter;
  ocrProvider?: OcrProvider;
  /** LH-082: the local reader's queue, for OCR_PROVIDER=worker; the runtime context's when left out. */
  workerQueue?: WorkerQueue;
}

/** The configured reader; the queue is looked up only when the local reader is the one configured. */
async function providerFor(input: OcrWorkerDependencies): Promise<OcrProvider> {
  if (input.ocrProvider) return input.ocrProvider;
  if (process.env.OCR_PROVIDER !== "worker") return createOcrProvider(process.env);
  // Loaded here, as the invoice service does: the persistence context imports the invoice modules.
  const queue = input.workerQueue ?? (await import("../persistence/repository-factory")).getPersistenceContext().workerQueue;
  return createOcrProvider(process.env, queue);
}

function bytesFrom(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Response(stream).arrayBuffer().then((buffer) => new Uint8Array(buffer));
}

async function failJob(job: Job, jobs: JobRepository): Promise<void> {
  const nextRetryCount = Math.min(MAX_RETRY_COUNT, job.retryCount + 1);
  await jobs.update({ ...job, status: "failed", retryCount: nextRetryCount, errorSummary: GENERIC_FAILURE, updatedAt: new Date().toISOString() });
}

async function failJobTerminal(job: Job, jobs: JobRepository): Promise<void> {
  await jobs.update({ ...job, status: "failed", retryCount: MAX_RETRY_COUNT, errorSummary: GENERIC_FAILURE, updatedAt: new Date().toISOString() });
}

export interface OcrWorker {
  processOcrJob(jobId: string): Promise<void>;
}

export function createOcrWorker(input: OcrWorkerDependencies = {}): OcrWorker {
  return {
    async processOcrJob(jobId) {
      const deps = getJobDependencies(input);
      const jobs = deps.jobs;
      const job = await jobs.findById(jobId);
      if (!job) throw new JobError(JOB_ERROR_CODES.JOB_NOT_FOUND);
      if (job.status === "completed" || (job.status === "failed" && job.retryCount >= MAX_RETRY_COUNT)) return;

      const document = await deps.documentRepository.findById(job.documentId);
      if (!document) {
        await failJob(job, jobs);
        return;
      }

      let processing: Job | null = null;
      try {
        if (job.businessId !== document.businessId) throw new Error("job business mismatch");
        const requesterMembership = await createTenantContext(deps.tenancyRepository).getMembership(job.requestedBy, document.businessId);
        if (requesterMembership?.status !== "active" || !requesterMembership.isActive) throw new Error("requester membership inactive");
        await requireBusinessOperational(deps.tenancyRepository, document.businessId);
        processing = await jobs.claim(job.id);
        if (!processing) return;
        const storage = input.storage ?? resolveDefaultStorage();
        const data = await bytesFrom(await storage.get(document.privateObjectKey));
        const provider = await providerFor(input);
        const result = await provider.extract({
          documentId: document.id,
          businessId: document.businessId,
          fileName: document.originalFileName,
          mimeType: document.originalMimeType,
          data,
        });
        const invoice = await createInvoiceFromOcr(document.businessId, document.id as import("../invoices/ocr-provider").DocumentId, result, {
          tenancyRepository: input.tenancyRepository ?? defaultOnboardingRepository,
          documentRepository: input.documentRepository ?? resolveDefaultDocumentRepository(),
          invoices: input.invoices,
        });
         await setDocumentState(deps.documentRepository, document.id as import("../invoices/ocr-provider").DocumentId, invoice.reviewState === "approved" ? "approved" : "needs_review");
        await jobs.update({ ...processing, status: "completed", errorSummary: null, updatedAt: new Date().toISOString() });
      } catch (error) {
        await setDocumentState(deps.documentRepository, document.id as import("../invoices/ocr-provider").DocumentId, "failed");
        if (error instanceof BusinessLifecycleError) {
          await failJob(processing ?? job, jobs);
          return;
        }
        if (error instanceof OcrConfigurationError || (error instanceof OcrProviderError && !error.retryable)) {
          await failJobTerminal(processing ?? job, jobs);
        } else {
          await failJob(processing ?? job, jobs);
        }
      }
    },
  };
}

export function processOcrJob(jobId: string, input: OcrWorkerDependencies = {}): Promise<void> {
  return createOcrWorker(input).processOcrJob(jobId);
}

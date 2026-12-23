"use client";

import { use, useEffect, useRef, useState, type DragEvent } from "react";
import { useRouter } from "next/navigation";

import { messages } from "@/i18n/config";
import { useUrlLocale } from "@/ui/useUrlLocale";
import { Button, ButtonLink, Field, Notice, PageHeader, ReaderStatus, Select, TextInput, type ReadyTally } from "@/ui/primitives";

import { detailsToCheck, InvoiceReading } from "../invoices/InvoiceReading";

import styles from "../_money/money.module.css";
import { useIsWide } from "../_money/useIsWide";
import { NotAnInvoice, OTHER_TYPES, statementHref } from "./NotAnInvoice";
import uploadStyles from "./upload.module.css";

type SafeDocument = { id: string; originalFileName: string; status: string };
/** "tracked": LH-082, the paper waits for the local reader; <InvoiceReading> follows it from here. "statement": a bank statement, not stored: the owner says. */
type UploadState = "queued" | "uploading" | "reading" | "tracked" | "done" | "failed" | "statement";
type UploadItem = {
  key: number; file: File; previewUrl: string | null; state: UploadState; documentId?: string; invoiceId?: string; errorCode?: string; retryAt?: number;
  other?: { type: string; year: string };
  /** The owner said it is an invoice, so it is not looked at as a statement again. */
  asInvoice?: boolean;
  /** Details left for the owner to check once it is read. */
  tally?: ReadyTally;
};
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ACCEPTED_FILES = ".pdf,.jpg,.jpeg,.png,.heic,.tif,.tiff,application/pdf,image/jpeg,image/png,image/heic,image/tiff";
const RATE_LIMIT_WAIT_MS = 60_000;
const stepValue: Record<UploadState, number> = { queued: 0, uploading: 1, reading: 2, tracked: 2, done: 3, failed: 3, statement: 1 };
/** LH-082: refusals that the paper's own reading state explains better (the reader's way out of each). */
const READER_REFUSALS = new Set(["PHOTO_NEEDS_CONVERTER", "BASIC_READER_MISSING"]);

const documentErrorMessageKeys = {
  INVALID_UPLOAD: "invalidUploadError",
  UPLOAD_FAILED: "storageError",
  DOCUMENT_STORAGE_FAILURE: "storageError",
  INVALID_UPLOAD_METADATA: "metadataError",
  EMPTY_DOCUMENT: "emptyError",
  DOCUMENT_TOO_LARGE: "sizeError",
  DOCUMENT_SIZE_MISMATCH: "sizeMismatchError",
  UNSUPPORTED_DOCUMENT_FORMAT: "formatError",
  DOCUMENT_MIME_EXTENSION_MISMATCH: "metadataMismatchError",
  DOCUMENT_SIGNATURE_MISMATCH: "corruptError",
  BUSINESS_ACCESS_DENIED: "accessError",
  INACTIVE_BUSINESS: "inactiveError",
  BUSINESS_NOT_FOUND: "businessError",
  DOCUMENT_DUPLICATE_CHECKSUM: "duplicateError",
  IDENTITY_REQUIRED: "identityError",
  DOCUMENT_NOT_FOUND: "downloadError",
  DOWNLOAD_FAILED: "downloadError",
  OCR_PROCESSING_FAILED: "processingError",
  RATE_LIMITED: "rateLimitError",
} as const satisfies Record<string, keyof typeof messages.en.documents>;

function messageForError(code: string | undefined, copy: typeof messages.en.documents): string {
  return copy[documentErrorMessageKeys[code as keyof typeof documentErrorMessageKeys] ?? "unknownError"];
}

async function errorCodeOf(response: Response, fallback: string): Promise<string> {
  const payload = await response.json().catch(() => null) as { error?: { code?: string } } | null;
  return payload?.error?.code ?? fallback;
}

const isBusy = (item: UploadItem) => item.state === "queued" || item.state === "uploading" || item.state === "reading";
const fileNameHint = (name: string) => <span className="sr-only"> {name}</span>;
/** A PDF cannot be photographed again: only a photo is offered "Take another photo". */
const isPhoto = (file: File) => file.type !== "application/pdf" && !/\.pdf$/i.test(file.name);

export default function UploadPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale, hrefFor } = useUrlLocale();
  const wide = useIsWide();
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const otherInputRef = useRef<HTMLInputElement>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const nextKeyRef = useRef(0);
  const previewUrlsRef = useRef<string[]>([]);
  const [items, setItems] = useState<UploadItem[]>([]);
  const [brokenPreviews, setBrokenPreviews] = useState<Set<number>>(new Set());
  const [otherType, setOtherType] = useState<string>(OTHER_TYPES[0]);
  const [otherOpen, setOtherOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [sending, setSending] = useState<number | null>(null);
  const [readerOff, setReaderOff] = useState(false);
  const [creating, setCreating] = useState<number | null>(null);
  const router = useRouter();
  const [paperYear, setPaperYear] = useState(() => String(new Date().getFullYear()));
  const [now, setNow] = useState(() => Date.now());
  const copy = messages[locale].documents;
  const purchasesCopy = messages[locale].purchases.upload;
  const capture = messages[locale].capture;

  // A link can ask for another kind of paper straight away.
  useEffect(() => { if (new URLSearchParams(window.location.search).get("paper") === "other") setOtherOpen(true); }, []);

  // Whether the reader on the owner's computer is answering; when it is set up but off, invoices use the basic reader.
  useEffect(() => {
    let active = true;
    void fetch(`/api/businesses/${businessId}/reader-status`).then(async (response) => {
      if (!response.ok) return;
      const status = await response.json() as { enabled?: boolean; online?: boolean };
      if (active) setReaderOff(Boolean(status.enabled) && !status.online);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [businessId]);

  useEffect(() => {
    const previewUrls = previewUrlsRef.current;
    return () => previewUrls.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  // While a file is still going up or being read, leaving the page would lose it.
  const working = items.some(isBusy);
  useEffect(() => {
    if (!working) return undefined;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [working]);

  // The 60 second wait after "too many uploads" ticks once a second, only while some item is waiting.
  const waiting = items.some((item) => item.retryAt !== undefined && item.retryAt > now);
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [waiting]);

  const update = (key: number, change: Partial<UploadItem>) => {
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...change } : item)));
  };
  const fail = (key: number, errorCode: string) => {
    const at = Date.now();
    setNow(at);
    update(key, { state: "failed", errorCode, retryAt: errorCode === "RATE_LIMITED" ? at + RATE_LIMIT_WAIT_MS : undefined });
  };

  // ponytail: stepwise states only; send the upload with XMLHttpRequest and upload.onprogress for byte progress.
  const run = async (item: UploadItem) => {
    const { key, file, other, documentId: storedId } = item;
    let documentId = storedId;
    if (!documentId) {
      if (file.size > MAX_FILE_BYTES) { fail(key, "DOCUMENT_TOO_LARGE"); return; }
      if (other && !/^\d{4}$/.test(other.year)) { fail(key, "INVALID_UPLOAD_METADATA"); return; }
      update(key, { state: "uploading" });
      try {
        const form = new FormData();
        form.set("file", file);
        if (other) { form.set("documentType", other.type); form.set("documentYear", other.year); }
        else if (!isPhoto(file) && !item.asInvoice) form.set("detectStatement", "1");
        const uploaded = await fetch(`/api/businesses/${businessId}/documents`, { method: "POST", body: form });
        if (!uploaded.ok) { fail(key, await errorCodeOf(uploaded, "UPLOAD_FAILED")); return; }
        const stored = await uploaded.json() as SafeDocument | { looksLike: "bank_statement" };
        if ("looksLike" in stored) { update(key, { state: "statement" }); return; }
        documentId = stored.id;
      } catch {
        fail(key, "UPLOAD_FAILED");
        return;
      }
    }
    try {
      // Other papers are only filed: nothing reads them, so there is no processing step.
      if (other) { update(key, { state: "done", documentId, errorCode: undefined, retryAt: undefined }); return; }
      update(key, { state: "reading", documentId, errorCode: undefined, retryAt: undefined });
      const processed = await fetch(`/api/documents/${documentId}/process`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (!processed.ok) {
        const code = await errorCodeOf(processed, "OCR_PROCESSING_FAILED");
        if (READER_REFUSALS.has(code)) { update(key, { state: "tracked" }); return; }
        fail(key, code === "RATE_LIMITED" ? code : "OCR_PROCESSING_FAILED");
        return;
      }
      // LH-082: the local reader took it; it is read while the owner does something else.
      const answer = await processed.json().catch(() => null) as { reading?: unknown } | null;
      if (answer?.reading) { update(key, { state: "tracked" }); return; }
      // The job does not carry the invoice it produced; the document list does.
      const listed = await fetch(`/api/businesses/${businessId}/documents`).then((response) => (response.ok ? response.json() : null)).catch(() => null) as
        { documents?: { id: string; invoiceId: string | null }[] } | null;
      const invoiceId = listed?.documents?.find((listedDocument) => listedDocument.id === documentId)?.invoiceId ?? undefined;
      update(key, { state: "done", invoiceId, tally: invoiceId ? await detailsToCheck(invoiceId) : undefined });
    } catch {
      fail(key, "UPLOAD_FAILED");
    }
  };

  const addFiles = (files: File[], other?: { type: string; year: string }) => {
    const added = files.map((file): UploadItem => {
      const previewUrl = file.type.startsWith("image/") ? URL.createObjectURL(file) : null;
      if (previewUrl) previewUrlsRef.current.push(previewUrl);
      return { key: nextKeyRef.current++, file, previewUrl, state: "queued", ...(other ? { other } : {}) };
    });
    setItems((current) => [...current, ...added]);
    for (const item of added) queueRef.current = queueRef.current.then(() => run(item));
  };
  const take = (input: HTMLInputElement, other?: { type: string; year: string }) => {
    const files = Array.from(input.files ?? []);
    input.value = "";
    addFiles(files, other);
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    addFiles(Array.from(event.dataTransfer.files));
  };

  // Files picked before hydration never reached onChange; queue them once React is attached.
  useEffect(() => {
    for (const input of [cameraInputRef.current, filesInputRef.current]) if (input?.files?.length) take(input);
  }, []);

  // A file that already reached the server is only read again; otherwise it is sent again.
  const tryAgain = (item: UploadItem) => {
    const next: UploadItem = { ...item, state: "queued", errorCode: undefined, retryAt: undefined, ...(item.other && !item.documentId ? { other: { ...item.other, year: paperYear.trim() } } : {}) };
    update(item.key, { state: "queued", errorCode: undefined, retryAt: undefined, other: next.other });
    queueRef.current = queueRef.current.then(() => run(next));
  };

  const isInvoice = (item: UploadItem) => {
    update(item.key, { state: "queued", asInvoice: true });
    queueRef.current = queueRef.current.then(() => run({ ...item, state: "queued", asInvoice: true }));
  };
  /** Starts reading the statement and opens it on the bank's page; with no reader on, that page takes it by hand. */
  const readStatement = async (item: UploadItem) => {
    setSending(item.key);
    let readingId: string | null = null;
    try {
      const form = new FormData();
      form.set("file", item.file);
      const response = await fetch(`/api/businesses/${businessId}/statement-readings`, { method: "POST", body: form });
      if (response.ok) readingId = (await response.json() as { id: string }).id;
    } catch { /* the bank's page offers it again */ }
    router.push(statementHref(hrefFor(`/business/${businessId}/movements/import`), readingId));
  };

  const remove = (item: UploadItem) => {
    if (item.previewUrl) {
      URL.revokeObjectURL(item.previewUrl);
      previewUrlsRef.current = previewUrlsRef.current.filter((url) => url !== item.previewUrl);
    }
    setItems((current) => current.filter((candidate) => candidate.key !== item.key));
  };

  /** A paper that could not be read gets an empty invoice, filled in one question per screen. */
  const fillByHand = async (item: UploadItem) => {
    if (!item.documentId) return;
    setCreating(item.key);
    try {
      const response = await fetch(`/api/documents/${item.documentId}/manual-invoice`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (response.ok) {
        const { invoiceId } = await response.json() as { invoiceId: string };
        router.push(`${hrefFor(`/business/${businessId}/invoices/${invoiceId}`)}&mode=manual`);
        return;
      }
      update(item.key, { errorCode: "UNKNOWN" });
    } catch {
      update(item.key, { errorCode: "UPLOAD_FAILED" });
    }
    setCreating(null);
  };

  const reviewHref = (item: UploadItem) => hrefFor(`/business/${businessId}/invoices${item.invoiceId ? `/${item.invoiceId}` : ""}`);

  const statusText = (item: UploadItem) => {
    if (item.state === "queued") return copy.queued;
    if (item.state === "uploading") return copy.uploading;
    if (item.state === "reading") return copy.reading;
    return item.other ? purchasesCopy.stored : copy.done;
  };

  return (
    <div className={`${styles.page} ${styles.narrow}`}>
      <PageHeader title={copy.title} />
      <section
        className={`${uploadStyles.drop} ${dragging ? uploadStyles.dropOver : ""}`} aria-labelledby="drop-title" data-testid="upload-drop"
        onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
        onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
        onDrop={drop}
      >
        <svg className={uploadStyles.dropIcon} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 16V4M7 9l5-5 5 5M4 16v4h16v-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <h2 className={uploadStyles.dropTitle} id="drop-title">{dragging ? capture.upload.dropNow : wide ? capture.upload.drop : capture.upload.dropPhone}</h2>
        <p className={uploadStyles.dropText}>{capture.upload.dropHint}</p>
        <input ref={cameraInputRef} hidden aria-label={copy.cameraLabel} type="file" accept="image/*" capture="environment" onChange={(event) => take(event.currentTarget)} />
        <input ref={filesInputRef} hidden aria-label={copy.fileLabel} type="file" multiple accept={ACCEPTED_FILES} onChange={(event) => take(event.currentTarget)} />
        <div className={uploadStyles.dropActions}>
          <Button variant={wide ? "secondary" : "primary"} onClick={() => cameraInputRef.current?.click()}>{copy.cameraAction}</Button>
          <Button variant={wide ? "primary" : "secondary"} onClick={() => filesInputRef.current?.click()}>{copy.chooseAction}</Button>
        </div>
        <p className={uploadStyles.small}>{copy.limit}</p>
        <p className={uploadStyles.small}>{capture.upload.tipsTitle}: {[capture.upload.tipFlat, capture.upload.tipEdges, capture.upload.tipOne].map((tip) => tip.charAt(0).toLowerCase() + tip.slice(1)).join(" · ")}</p>
        {readerOff ? <p className={uploadStyles.small}>{capture.upload.readerOffNote}</p> : null}
      </section>
      {items.length > 0 && (
        <div className="lh-card">
          <ul className={styles.queue} aria-label={copy.queueLabel}>
            {items.map((item) => {
              const secondsLeft = item.retryAt !== undefined ? Math.max(0, Math.ceil((item.retryAt - now) / 1000)) : 0;
              return (
                <li className={styles.queueItem} key={item.key}>
                  {item.previewUrl && !brokenPreviews.has(item.key)
                    ? <img className={styles.thumb} src={item.previewUrl} alt="" onError={() => setBrokenPreviews((current) => new Set(current).add(item.key))} />
                    : <span className={styles.thumbFallback} aria-hidden="true">{item.file.name.includes(".") ? item.file.name.split(".").pop()?.toUpperCase().slice(0, 4) : "FILE"}</span>}
                  <div className={uploadStyles.itemBody}>
                    <p className={styles.rowTitle}>{item.file.name}</p>
                    {(item.state === "queued" || item.state === "uploading") && <progress className={uploadStyles.progress} max={3} value={stepValue[item.state]} aria-hidden="true" />}
                    {item.state === "failed" ? <Notice tone="error">{messageForError(item.errorCode, copy)}</Notice>
                      : item.state === "tracked" && item.documentId ? (
                        <InvoiceReading
                          businessId={businessId}
                          documentId={item.documentId}
                          fileName={item.file.name}
                          onDiscarded={() => remove(item)}
                          onTakeAnother={!wide && isPhoto(item.file) ? () => { remove(item); cameraInputRef.current?.click(); } : undefined}
                        />
                      )
                      : item.state === "statement" ? (
                        <Notice tone="info" title={capture.upload.statementTitle}>
                          <div className="lh-row-actions">
                            <Button variant="primary" busy={sending === item.key} disabled={sending !== null} onClick={() => void readStatement(item)}>{capture.upload.statementAction}{fileNameHint(item.file.name)}</Button>
                            <Button disabled={sending !== null} onClick={() => isInvoice(item)}>{capture.upload.isInvoice}{fileNameHint(item.file.name)}</Button>
                          </div>
                        </Notice>
                      )
                      : item.state === "reading" ? <ReaderStatus state="reading" fallback={readerOff ? "tesseract" : undefined} />
                        : item.state === "done" && !item.other ? (
                          <ReaderStatus
                            state="ready"
                            tally={item.tally}
                            actions={<ButtonLink variant="primary" href={reviewHref(item)}>{item.invoiceId ? copy.reviewOne : copy.reviewLink}</ButtonLink>}
                          />
                        )
                          : <p className={styles.line} role="status" aria-live="polite">{statusText(item)}</p>}
                    <div className="lh-row-actions">
                      {item.state === "failed" && item.errorCode !== "DOCUMENT_DUPLICATE_CHECKSUM" && (
                        <Button variant="secondary" disabled={secondsLeft > 0} onClick={() => tryAgain(item)}>
                          {secondsLeft > 0 ? copy.tryAgainIn.replace("{s}", String(secondsLeft)) : copy.tryAgain}{fileNameHint(item.file.name)}
                        </Button>
                      )}
                      {item.state === "failed" && item.documentId && item.errorCode === "OCR_PROCESSING_FAILED" && (
                        <Button variant="primary" busy={creating === item.key} busyLabel={messages[locale].documentList.creating} onClick={() => void fillByHand(item)}>{capture.upload.fillByHand}{fileNameHint(item.file.name)}</Button>
                      )}
                      {item.state === "failed" && item.errorCode === "OCR_PROCESSING_FAILED" && !wide && isPhoto(item.file) && (
                        <Button variant="secondary" onClick={() => { remove(item); cameraInputRef.current?.click(); }}>{capture.upload.takeAnother}</Button>
                      )}
                      {item.state === "failed" && <Button variant="quiet" onClick={() => remove(item)}>{copy.remove}{fileNameHint(item.file.name)}</Button>}
                      {item.state === "done" && item.other && (
                        <ButtonLink variant="quiet" href={`${hrefFor(`/business/${businessId}/documents`)}#other-papers`}>{copy.seeDocuments}</ButtonLink>
                      )}
                    </div>
                    {item.documentId ? <div className={uploadStyles.itemMore}>
                      <a className={uploadStyles.itemLink} href={`/api/documents/${item.documentId}/download`}>{copy.download.replace("{name}", "").trim()}{fileNameHint(item.file.name)}</a>
                      {!item.other && !isBusy(item) ? <NotAnInvoice businessId={businessId} documentId={item.documentId} fileName={item.file.name} onKept={() => update(item.key, { state: "done", other: { type: "other", year: "" }, errorCode: undefined })} /> : null}
                    </div> : null}
                  </div>
                </li>
              );
            })}
          </ul>
          {items.length > 1 && !working ? <div><ButtonLink variant="quiet" href={`${hrefFor(`/business/${businessId}/invoices`)}&status=needs_review`}>{capture.upload.seeToReview}</ButtonLink></div> : null}
        </div>
      )}
      <details className={uploadStyles.fold} open={otherOpen} onToggle={(event) => setOtherOpen(event.currentTarget.open)}>
        <summary>{capture.upload.otherSummary}</summary>
        <div className={`lh-card ${styles.stack}`}>
          <p className={styles.muted}>{purchasesCopy.typeHint}</p>
          <Field label={capture.upload.otherType}>
            {(control) => <Select {...control} value={otherType} onChange={(event) => setOtherType(event.target.value)}>{OTHER_TYPES.map((type) => <option key={type} value={type}>{purchasesCopy.types[type]}</option>)}</Select>}
          </Field>
          <Field label={purchasesCopy.yearLabel}>
            {(control) => <TextInput {...control} inputMode="numeric" autoComplete="off" enterKeyHint="done" maxLength={4} value={paperYear} onChange={(event) => setPaperYear(event.target.value)} />}
          </Field>
          <input ref={otherInputRef} hidden aria-label={capture.upload.otherLabel} type="file" accept={ACCEPTED_FILES} data-testid="other-files" onChange={(event) => take(event.currentTarget, { type: otherType, year: paperYear.trim() })} />
          <div><Button variant="secondary" onClick={() => otherInputRef.current?.click()}>{capture.upload.otherAction}</Button></div>
        </div>
      </details>
    </div>
  );
}

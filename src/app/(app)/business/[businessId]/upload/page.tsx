"use client";

import { use, useEffect, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import { useUrlLocale } from "@/ui/useUrlLocale";
import { Button, ButtonLink, Field, Notice, PageHeader, Select, TextInput } from "@/ui/primitives";

import styles from "../_money/money.module.css";
import { useIsWide } from "../_money/useIsWide";
import uploadStyles from "./upload.module.css";

type SafeDocument = { id: string; originalFileName: string; status: string };
type UploadState = "queued" | "uploading" | "reading" | "done" | "failed";
type UploadItem = { key: number; file: File; previewUrl: string | null; state: UploadState; documentId?: string; invoiceId?: string; errorCode?: string; retryAt?: number; other?: { type: string; year: string } };
const OTHER_TYPES = ["loan", "asset_purchase", "licence", "payroll", "prior_accounts", "other"] as const;

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ACCEPTED_FILES = ".pdf,.jpg,.jpeg,.png,.heic,.tif,.tiff,application/pdf,image/jpeg,image/png,image/heic,image/tiff";
const RATE_LIMIT_WAIT_MS = 60_000;
const stepValue: Record<UploadState, number> = { queued: 0, uploading: 1, reading: 2, done: 3, failed: 3 };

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

export default function UploadPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale, hrefFor } = useUrlLocale();
  const wide = useIsWide();
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const nextKeyRef = useRef(0);
  const previewUrlsRef = useRef<string[]>([]);
  const [items, setItems] = useState<UploadItem[]>([]);
  const [brokenPreviews, setBrokenPreviews] = useState<Set<number>>(new Set());
  const [paperType, setPaperType] = useState("invoice");
  const [paperYear, setPaperYear] = useState(() => String(new Date().getFullYear()));
  const [now, setNow] = useState(() => Date.now());
  const copy = messages[locale].documents;
  const purchasesCopy = messages[locale].purchases.upload;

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
  const run = async ({ key, file, other, documentId: storedId }: UploadItem) => {
    let documentId = storedId;
    if (!documentId) {
      if (file.size > MAX_FILE_BYTES) { fail(key, "DOCUMENT_TOO_LARGE"); return; }
      if (other && !/^\d{4}$/.test(other.year)) { fail(key, "INVALID_UPLOAD_METADATA"); return; }
      update(key, { state: "uploading" });
      try {
        const form = new FormData();
        form.set("file", file);
        if (other) { form.set("documentType", other.type); form.set("documentYear", other.year); }
        const uploaded = await fetch(`/api/businesses/${businessId}/documents`, { method: "POST", body: form });
        if (!uploaded.ok) { fail(key, await errorCodeOf(uploaded, "UPLOAD_FAILED")); return; }
        documentId = (await uploaded.json() as SafeDocument).id;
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
        fail(key, code === "RATE_LIMITED" ? code : "OCR_PROCESSING_FAILED");
        return;
      }
      // The job does not carry the invoice it produced; the document list does.
      const listed = await fetch(`/api/businesses/${businessId}/documents`).then((response) => (response.ok ? response.json() : null)).catch(() => null) as
        { documents?: { id: string; invoiceId: string | null }[] } | null;
      const invoiceId = listed?.documents?.find((listedDocument) => listedDocument.id === documentId)?.invoiceId ?? undefined;
      update(key, { state: "done", invoiceId });
    } catch {
      fail(key, "UPLOAD_FAILED");
    }
  };

  const addFiles = (input: HTMLInputElement) => {
    const added = Array.from(input.files ?? []).map((file): UploadItem => {
      const previewUrl = file.type.startsWith("image/") ? URL.createObjectURL(file) : null;
      if (previewUrl) previewUrlsRef.current.push(previewUrl);
      return { key: nextKeyRef.current++, file, previewUrl, state: "queued", ...(paperType === "invoice" ? {} : { other: { type: paperType, year: paperYear.trim() } }) };
    });
    input.value = "";
    setItems((current) => [...current, ...added]);
    for (const item of added) queueRef.current = queueRef.current.then(() => run(item));
  };

  // Files picked before hydration never reached onChange; queue them once React is attached.
  useEffect(() => {
    for (const input of [cameraInputRef.current, filesInputRef.current]) if (input?.files?.length) addFiles(input);
  }, []);

  // A file that already reached the server is only read again; otherwise it is sent again.
  const tryAgain = (item: UploadItem) => {
    const next: UploadItem = { ...item, state: "queued", errorCode: undefined, retryAt: undefined, ...(item.other && !item.documentId ? { other: { ...item.other, year: paperYear.trim() } } : {}) };
    update(item.key, { state: "queued", errorCode: undefined, retryAt: undefined, other: next.other });
    queueRef.current = queueRef.current.then(() => run(next));
  };

  const remove = (item: UploadItem) => {
    if (item.previewUrl) {
      URL.revokeObjectURL(item.previewUrl);
      previewUrlsRef.current = previewUrlsRef.current.filter((url) => url !== item.previewUrl);
    }
    setItems((current) => current.filter((candidate) => candidate.key !== item.key));
  };

  const statusText = (item: UploadItem) => {
    if (item.state === "queued") return copy.queued;
    if (item.state === "uploading") return copy.uploading;
    if (item.state === "reading") return copy.reading;
    return item.other ? purchasesCopy.stored : copy.done;
  };

  return (
    <div className={`${styles.page} ${styles.narrow}`}>
      <PageHeader title={copy.title} description={copy.description} />
      <div className={`lh-card ${styles.stack}`}>
        <Field label={purchasesCopy.typeLabel} hint={paperType === "invoice" ? undefined : purchasesCopy.typeHint}>
          {(control) => (
            <Select {...control} value={paperType} onChange={(event) => setPaperType(event.target.value)}>
              <option value="invoice">{purchasesCopy.types.invoice}</option>
              {OTHER_TYPES.map((type) => <option key={type} value={type}>{purchasesCopy.types[type]}</option>)}
            </Select>
          )}
        </Field>
        {paperType !== "invoice" && (
          <Field label={purchasesCopy.yearLabel}>
            {(control) => <TextInput {...control} inputMode="numeric" maxLength={4} value={paperYear} onChange={(event) => setPaperYear(event.target.value)} />}
          </Field>
        )}
        <div className="lh-inset">
          <input ref={cameraInputRef} hidden aria-label={copy.cameraLabel} type="file" accept="image/*" capture="environment" onChange={(event) => addFiles(event.currentTarget)} />
          <input ref={filesInputRef} hidden aria-label={copy.fileLabel} type="file" multiple accept={ACCEPTED_FILES} onChange={(event) => addFiles(event.currentTarget)} />
          <div className="lh-actions">
            <Button variant={wide ? "secondary" : "primary"} onClick={() => cameraInputRef.current?.click()}>{copy.cameraAction}</Button>
            <Button variant={wide ? "primary" : "secondary"} onClick={() => filesInputRef.current?.click()}>{copy.chooseAction}</Button>
          </div>
          <p className={`${styles.muted} ${uploadStyles.limit}`}>{copy.limit}</p>
        </div>
      </div>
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
                    {item.state !== "failed" && <progress className={uploadStyles.progress} max={3} value={stepValue[item.state]} aria-hidden="true" />}
                    {item.state === "failed"
                      ? <Notice tone="error">{messageForError(item.errorCode, copy)}</Notice>
                      : <p className={styles.line} role="status" aria-live="polite">{statusText(item)}</p>}
                    <div className="lh-row-actions">
                      {item.state === "failed" && item.errorCode !== "DOCUMENT_DUPLICATE_CHECKSUM" && (
                        <Button variant="secondary" disabled={secondsLeft > 0} onClick={() => tryAgain(item)}>
                          {secondsLeft > 0 ? copy.tryAgainIn.replace("{s}", String(secondsLeft)) : copy.tryAgain}{fileNameHint(item.file.name)}
                        </Button>
                      )}
                      {item.state === "failed" && <Button variant="quiet" onClick={() => remove(item)}>{copy.remove}{fileNameHint(item.file.name)}</Button>}
                      {item.documentId && (
                        <ButtonLink variant="quiet" href={`/api/documents/${item.documentId}/download`}>{copy.download.replace("{name}", "").trim()}{fileNameHint(item.file.name)}</ButtonLink>
                      )}
                      {item.state === "done" && !item.other && (
                        <ButtonLink variant="quiet" href={hrefFor(`/business/${businessId}/invoices${item.invoiceId ? `/${item.invoiceId}` : ""}`)}>{item.invoiceId ? copy.reviewOne : copy.reviewLink}</ButtonLink>
                      )}
                      {item.state === "done" && item.other && (
                        <ButtonLink variant="quiet" href={`${hrefFor(`/business/${businessId}/documents`)}#other-papers`}>{copy.seeDocuments}</ButtonLink>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

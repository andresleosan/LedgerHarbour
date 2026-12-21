"use client";

import { use, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { messages } from "@/i18n/config";
import { useUrlLocale } from "@/ui/useUrlLocale";
import { Button, ButtonLink, ChoiceCards, Field, Notice, PageHeader, ReaderStatus, TextInput, type ReadyTally } from "@/ui/primitives";

import type { InvoicePaper } from "../invoices/[invoiceId]/capture-shared";
import { detailsToCheck, InvoiceReading } from "../invoices/InvoiceReading";

import styles from "../_money/money.module.css";
import { useIsWide } from "../_money/useIsWide";
import uploadStyles from "./upload.module.css";

type SafeDocument = { id: string; originalFileName: string; status: string };
/** "tracked": LH-082, the paper waits for the local reader; <InvoiceReading> follows it from here. */
type UploadState = "queued" | "uploading" | "reading" | "tracked" | "done" | "failed";
type UploadItem = {
  key: number; file: File; previewUrl: string | null; state: UploadState; documentId?: string; invoiceId?: string; errorCode?: string; retryAt?: number;
  other?: { type: string; year: string };
  /** LH-082: how the paper is shown for review (a receipt is the same invoice record). */
  paper: InvoicePaper;
  /** Details left for the owner to check once it is read. */
  tally?: ReadyTally;
};
const OTHER_TYPES = ["loan", "asset_purchase", "licence", "payroll", "prior_accounts", "other"] as const;
/** What the owner says the paper is: the first three are read, a statement goes to the bank page, the rest are filed. */
type PaperChoice = "invoice" | "receipt" | "bank_statement" | "other";
const PAPER_CHOICES: PaperChoice[] = ["invoice", "receipt", "bank_statement", "other"];
const LAST_PAPER_KEY = "lh-upload-paper";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ACCEPTED_FILES = ".pdf,.jpg,.jpeg,.png,.heic,.tif,.tiff,application/pdf,image/jpeg,image/png,image/heic,image/tiff";
const RATE_LIMIT_WAIT_MS = 60_000;
const stepValue: Record<UploadState, number> = { queued: 0, uploading: 1, reading: 2, tracked: 2, done: 3, failed: 3 };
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

const TIP_ICONS = {
  flat: "M3 17l9 4 9-4M3 12l9 4 9-4M12 3l9 4-9 4-9-4z",
  edges: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4",
  one: "M7 3h7l5 5v13H7zM14 3v5h5",
} as const;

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
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const nextKeyRef = useRef(0);
  const previewUrlsRef = useRef<string[]>([]);
  const [items, setItems] = useState<UploadItem[]>([]);
  const [brokenPreviews, setBrokenPreviews] = useState<Set<number>>(new Set());
  const [paperChoice, setPaperChoiceState] = useState<PaperChoice>("invoice");
  const [otherType, setOtherType] = useState<string>(OTHER_TYPES[0]);
  const paperType = paperChoice === "other" ? otherType : "invoice";
  const [readerOff, setReaderOff] = useState(false);
  const [creating, setCreating] = useState<number | null>(null);
  const router = useRouter();
  const [paperYear, setPaperYear] = useState(() => String(new Date().getFullYear()));
  const [now, setNow] = useState(() => Date.now());
  const copy = messages[locale].documents;
  const purchasesCopy = messages[locale].purchases.upload;
  const capture = messages[locale].capture;

  // The paper chosen last time (or the one asked for by "Upload another") is chosen again.
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("paper");
    let last: string | null = null;
    try { last = window.localStorage.getItem(LAST_PAPER_KEY); } catch { last = null; }
    const wanted = asked ?? last;
    if (wanted && (PAPER_CHOICES as string[]).includes(wanted)) setPaperChoiceState(wanted as PaperChoice);
  }, []);
  const setPaperChoice = (next: PaperChoice) => {
    setPaperChoiceState(next);
    try { window.localStorage.setItem(LAST_PAPER_KEY, next); } catch { /* private mode */ }
  };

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
      if (invoiceId) {
        try { window.localStorage.setItem(`lh-paper:${invoiceId}`, item.paper); } catch { /* private mode */ }
      }
      update(key, { state: "done", invoiceId, tally: invoiceId ? await detailsToCheck(invoiceId, item.paper) : undefined });
    } catch {
      fail(key, "UPLOAD_FAILED");
    }
  };

  const addFiles = (input: HTMLInputElement) => {
    const added = Array.from(input.files ?? []).map((file): UploadItem => {
      const previewUrl = file.type.startsWith("image/") ? URL.createObjectURL(file) : null;
      if (previewUrl) previewUrlsRef.current.push(previewUrl);
      return { key: nextKeyRef.current++, file, previewUrl, state: "queued", paper: paperChoice === "receipt" ? "receipt" : "invoice", ...(paperType === "invoice" ? {} : { other: { type: paperType, year: paperYear.trim() } }) };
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

  /** A paper that could not be read gets an empty invoice, filled in one question per screen. */
  const fillByHand = async (item: UploadItem) => {
    if (!item.documentId) return;
    setCreating(item.key);
    try {
      const response = await fetch(`/api/documents/${item.documentId}/manual-invoice`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (response.ok) {
        const { invoiceId } = await response.json() as { invoiceId: string };
        try { window.localStorage.setItem(`lh-paper:${invoiceId}`, item.paper); } catch { /* private mode */ }
        router.push(`${hrefFor(`/business/${businessId}/invoices/${invoiceId}`)}&mode=manual&paper=${item.paper}`);
        return;
      }
      update(item.key, { errorCode: "UNKNOWN" });
    } catch {
      update(item.key, { errorCode: "UPLOAD_FAILED" });
    }
    setCreating(null);
  };

  /** The review of a paper just read: a receipt opens as a receipt. */
  const reviewHref = (item: UploadItem) => {
    const base = hrefFor(`/business/${businessId}/invoices${item.invoiceId ? `/${item.invoiceId}` : ""}`);
    return item.invoiceId && item.paper === "receipt" ? `${base}&paper=receipt` : base;
  };

  const statusText = (item: UploadItem) => {
    if (item.state === "queued") return copy.queued;
    if (item.state === "uploading") return copy.uploading;
    if (item.state === "reading") return copy.reading;
    return item.other ? purchasesCopy.stored : copy.done;
  };

  return (
    <div className={`${styles.page} ${styles.narrow}`}>
      <PageHeader title={copy.title} description={capture.upload.lead} />
      <div className={`lh-card ${styles.stack}`}>
        <ChoiceCards
          legend={capture.upload.question}
          name="paper-choice"
          value={paperChoice}
          onChange={(value) => setPaperChoice(value as PaperChoice)}
          options={PAPER_CHOICES.map((choice) => ({ value: choice, label: capture.papers[choice], description: capture.papers[`${choice}Hint` as const] }))}
        />
        {paperChoice === "other" ? (
          <>
            <ChoiceCards
              legend={capture.upload.otherQuestion}
              name="other-paper"
              value={otherType}
              onChange={setOtherType}
              options={OTHER_TYPES.map((type) => ({ value: type, label: purchasesCopy.types[type] }))}
            />
            <p className={styles.muted}>{purchasesCopy.typeHint}</p>
            <Field label={purchasesCopy.yearLabel}>
              {(control) => <TextInput {...control} inputMode="numeric" autoComplete="off" enterKeyHint="done" maxLength={4} value={paperYear} onChange={(event) => setPaperYear(event.target.value)} />}
            </Field>
          </>
        ) : null}
        {paperChoice === "bank_statement" ? (
          <Notice tone="info" title={capture.upload.statementTitle} action={<ButtonLink variant="primary" href={hrefFor(`/business/${businessId}/movements/import`)}>{capture.upload.statementAction}</ButtonLink>}>
            {capture.upload.statementBody}
          </Notice>
        ) : (
          <div className="lh-inset">
            {paperChoice === "invoice" || paperChoice === "receipt" ? (
              <div className={uploadStyles.tips}>
                <p className={uploadStyles.tipsTitle} id="photo-tips">{capture.upload.tipsTitle}</p>
                <ul className={uploadStyles.tipList} aria-labelledby="photo-tips">
                  {([["flat", capture.upload.tipFlat], ["edges", capture.upload.tipEdges], ["one", capture.upload.tipOne]] as const).map(([icon, text]) => (
                    <li key={icon} className={uploadStyles.tip}>
                      <svg className={uploadStyles.tipIcon} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={TIP_ICONS[icon]} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
                      <span>{text}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {readerOff && paperChoice !== "other" ? <p className={`${styles.muted} ${uploadStyles.limit}`}>{capture.upload.readerOffNote}</p> : null}
            <input ref={cameraInputRef} hidden aria-label={copy.cameraLabel} type="file" accept="image/*" capture="environment" onChange={(event) => addFiles(event.currentTarget)} />
            <input ref={filesInputRef} hidden aria-label={copy.fileLabel} type="file" multiple accept={ACCEPTED_FILES} onChange={(event) => addFiles(event.currentTarget)} />
            <div className={`lh-actions ${uploadStyles.actions}`}>
              <Button variant={wide ? "secondary" : "primary"} onClick={() => cameraInputRef.current?.click()}>{copy.cameraAction}</Button>
              <Button variant={wide ? "primary" : "secondary"} onClick={() => filesInputRef.current?.click()}>{copy.chooseAction}</Button>
            </div>
            <p className={`${styles.muted} ${uploadStyles.limit}`}>{copy.limit}</p>
          </div>
        )}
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
                    {(item.state === "queued" || item.state === "uploading") && <progress className={uploadStyles.progress} max={3} value={stepValue[item.state]} aria-hidden="true" />}
                    {item.state === "failed" ? <Notice tone="error">{messageForError(item.errorCode, copy)}</Notice>
                      : item.state === "tracked" && item.documentId ? (
                        <InvoiceReading
                          businessId={businessId}
                          documentId={item.documentId}
                          fileName={item.file.name}
                          paper={item.paper}
                          onDiscarded={() => remove(item)}
                          onTakeAnother={!wide && isPhoto(item.file) ? () => { remove(item); cameraInputRef.current?.click(); } : undefined}
                        />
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
                      {item.documentId && (
                        <ButtonLink variant="quiet" href={`/api/documents/${item.documentId}/download`}>{copy.download.replace("{name}", "").trim()}{fileNameHint(item.file.name)}</ButtonLink>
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

"use client";

import { use, useEffect, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import { useCanEdit } from "@/ui/shell/viewer-context";
import { useUrlLocale } from "@/ui/useUrlLocale";
import { Button, ButtonLink, EmptyState, Field, PageHeader, Select, TextInput, focusFirstInvalid } from "@/ui/primitives";

import styles from "../_money/money.module.css";
import { useIsWide } from "../_money/useIsWide";
import { OTHER_TYPES } from "./NotAnInvoice";
import { PaperList } from "./PaperList";
import { queueFor, type Paper } from "./paper-queue";
import { summaryOf } from "./paper-text";
import paperStyles from "./papers.module.css";
import uploadStyles from "./upload.module.css";
import { usePageFiles } from "./usePageFiles";
import { useUploadQueue } from "./usePaperQueue";
import { useTouch } from "./useTouch";

const ACCEPTED_FILES = ".pdf,.jpg,.jpeg,.jfif,.png,.heic,.heif,.tif,.tiff,application/pdf,image/jpeg,image/png,image/heic,image/heif,image/tiff";

export default function UploadPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = use(params);
  const { locale, hrefFor } = useUrlLocale();
  const canEdit = useCanEdit();
  const wide = useIsWide();
  const touch = useTouch();
  const cameraInput = useRef<HTMLInputElement>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const otherInput = useRef<HTMLInputElement>(null);
  const otherForm = useRef<HTMLFormElement>(null);
  const { queue, state } = useUploadQueue(businessId);
  const [otherType, setOtherType] = useState<string>("other");
  const [otherOpen, setOtherOpen] = useState(false);
  const [readerOff, setReaderOff] = useState(false);
  const [paperYear, setPaperYear] = useState(() => String(new Date().getFullYear()));
  const [yearWrong, setYearWrong] = useState(false);
  const copy = messages[locale].documents;
  const purchasesCopy = messages[locale].purchases.upload;
  const upload = messages[locale].capture.upload;
  const started = state.papers.length > 0;
  const summary = summaryOf(state.papers, state.hold, messages[locale].capture.queue);
  /** Nothing moves and something waits to be looked at: its own button is the one to press. */
  const toReview = summary.progress === null && summary.review.length > 0;
  const yearFine = () => { const fine = /^\d{4}$/.test(paperYear.trim()); setYearWrong(!fine); return fine; };

  // A link can ask for another kind of paper straight away.
  useEffect(() => { if (new URLSearchParams(window.location.search).get("paper") === "other") setOtherOpen(true); }, []);

  // Whether the reader is answering.
  useEffect(() => {
    let active = true;
    void fetch(`/api/businesses/${businessId}/reader-status`).then(async (response) => {
      if (!response.ok) return;
      const status = await response.json() as { enabled?: boolean; online?: boolean };
      if (active) setReaderOff(Boolean(status.enabled) && !status.online);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [businessId]);

  // A business's first paper brings the standard categories, as its first account does: without them the reader has nothing
  // to choose from and every invoice would wait for the owner. A business that has categories keeps its own. Best effort:
  // the review offers the same.
  const categoriesAsked = useRef(false);
  const add = (files: readonly File[], other?: Paper["other"]) => {
    if (!categoriesAsked.current && !other && files.length > 0) {
      categoriesAsked.current = true;
      void fetch(`/api/businesses/${businessId}/headings/standard`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ locale }) }).then((response) => response.arrayBuffer()).catch(() => undefined);
    }
    queueFor(businessId).add(files, other);
  };
  const take = (input: HTMLInputElement, other?: Paper["other"]) => {
    const files = Array.from(input.files ?? []);
    input.value = "";
    add(files, other);
  };
  const dragging = usePageFiles(add, messages[locale].capture.queue.pasted, canEdit);

  // Files picked before hydration never reached onChange; queue them once React is attached.
  useEffect(() => {
    for (const input of [cameraInput.current, filesInput.current]) if (input?.files?.length) take(input);
  }, []);

  if (!canEdit) return (
    <div className="lh-page">
      <PageHeader title={copy.title} />
      <EmptyState title={upload.readOnlyTitle} body={upload.readOnlyBody} action={<ButtonLink variant="secondary" href={`${hrefFor(`/business/${businessId}/documents`)}`}>{copy.seeDocuments}</ButtonLink>} />
    </div>
  );

  return (
    <div className="lh-page">
      <PageHeader title={copy.title} />
      <section className={`lh-measure ${started ? uploadStyles.addMore : uploadStyles.drop}`} aria-label={started ? undefined : copy.title} data-testid="upload-drop">
        {started ? null : (
          <>
            {wide ? (
              <>
                <svg className={uploadStyles.dropIcon} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 16V4M7 9l5-5 5 5M4 16v4h16v-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
                <h2 className={uploadStyles.dropTitle}>{upload.drop}</h2>
              </>
            ) : null}
            <p className={uploadStyles.dropText}>{upload.dropHint}</p>
          </>
        )}
        <input ref={cameraInput} hidden aria-label={copy.cameraLabel} type="file" accept="image/*" capture="environment" onChange={(event) => take(event.currentTarget)} />
        <input ref={filesInput} hidden aria-label={copy.fileLabel} type="file" multiple accept={`${ACCEPTED_FILES},.csv,text/csv`} onChange={(event) => take(event.currentTarget)} />
        <div className={uploadStyles.dropActions}>
          {touch ? <Button variant={toReview ? "secondary" : "primary"} onClick={() => cameraInput.current?.click()}>{copy.cameraAction}</Button> : null}
          <Button variant={touch || started ? "secondary" : "primary"} onClick={() => filesInput.current?.click()}>{copy.chooseAction}</Button>
        </div>
        {started ? null : <p className={uploadStyles.small}>{upload.tips}</p>}
        {readerOff && !started ? <p className={uploadStyles.small}>{upload.readerOffNote}</p> : null}
      </section>
      {started ? (
        <PaperList
          businessId={businessId} papers={state.papers} hold={state.hold} signedOut={state.signedOut} queue={queue}
          onTakeAnother={touch ? () => cameraInput.current?.click() : undefined} onChooseAnother={() => filesInput.current?.click()}
        />
      ) : null}
      <details className={`lh-measure ${uploadStyles.fold}`} open={otherOpen} onToggle={(event) => setOtherOpen(event.currentTarget.open)}>
        <summary>{upload.otherSummary}</summary>
        <form ref={otherForm} noValidate className={`lh-card ${styles.stack}`} onSubmit={(event) => event.preventDefault()}>
          <p className={styles.muted}>{purchasesCopy.typeHint}</p>
          <Field label={upload.otherType}>
            {(control) => <Select {...control} value={otherType} onChange={(event) => setOtherType(event.target.value)}>{OTHER_TYPES.map((type) => <option key={type} value={type}>{purchasesCopy.types[type]}</option>)}</Select>}
          </Field>
          <Field label={purchasesCopy.yearLabel} error={yearWrong ? upload.yearError : undefined}>
            {(control) => <TextInput {...control} inputMode="numeric" autoComplete="off" enterKeyHint="done" maxLength={4} value={paperYear} onBlur={yearFine} onChange={(event) => { setPaperYear(event.target.value); setYearWrong(false); }} />}
          </Field>
          <input ref={otherInput} hidden aria-label={upload.otherLabel} type="file" accept={ACCEPTED_FILES} data-testid="other-files" onChange={(event) => take(event.currentTarget, { type: otherType, year: paperYear.trim() })} />
          <div><Button variant="secondary" onClick={() => {
            if (yearFine()) otherInput.current?.click();
            else requestAnimationFrame(() => { if (otherForm.current) focusFirstInvalid(otherForm.current); });
          }}>{upload.otherAction}</Button></div>
        </form>
      </details>
      {dragging ? <div className={paperStyles.dropPage} aria-hidden="true">{upload.dropNow}</div> : null}
    </div>
  );
}

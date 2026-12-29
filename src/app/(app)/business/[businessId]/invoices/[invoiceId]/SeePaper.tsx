"use client";

import { useState } from "react";

import { messages } from "@/i18n/config";
import { ButtonLink, DocumentViewer, Sheet, useCaptureText } from "@/ui/primitives";

import styles from "./capture.module.css";

const IMAGE_TYPES = ["image/jpeg", "image/png"];

/** The paper on a phone: a strip of the photo that opens it over the page, or one tap to a PDF in its own tab. */
export function SeePaper({ src, mimeType, label, compare = false, downloadUrl }: { src: string; mimeType: string; label: string; compare?: boolean; downloadUrl?: string }) {
  const { locale, capture } = useCaptureText();
  const [open, setOpen] = useState(false);
  const [broken, setBroken] = useState(false);
  const says = compare ? capture.review.compare : capture.review.showPaper;
  return (
    <div className={styles.controlStack}>
      {IMAGE_TYPES.includes(mimeType) && !broken ? (
        <>
          <button type="button" className={styles.paperStrip} aria-haspopup="dialog" onClick={() => setOpen(true)}>
            <img src={src} alt="" onError={() => setBroken(true)} />
            <span className={compare ? styles.compare : undefined}>{says}</span>
          </button>
          <Sheet open={open} onClose={() => setOpen(false)} title={capture.review.showPaper}>
            {open ? <div className={styles.paperSheet}><DocumentViewer src={src} openHref={src} mimeType={mimeType} label={label} expandable={false} full /></div> : null}
          </Sheet>
        </>
      ) : <ButtonLink fullWidth href={src} external>{says}</ButtonLink>}
      {downloadUrl ? <div><ButtonLink variant="quiet" href={downloadUrl}>{messages[locale].documentList.download}</ButtonLink></div> : null}
    </div>
  );
}

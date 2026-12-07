"use client";

import type { ReactNode } from "react";

import { ButtonLink } from "@/ui/primitives";

import moneyStyles from "../../_money/money.module.css";
import { useIsWide } from "../../_money/useIsWide";
import { fill, type Copy } from "./review-shared";

export interface DocumentPreviewProps {
  copy: Copy;
  fileName: string;
  mimeType: string;
  downloadUrl: string;
}

const IMAGE_TYPES = ["image/jpeg", "image/png"];

/** The original document beside the fields: shown where the browser can show it, otherwise a link to open or save it. */
export function DocumentPreview({ copy, fileName, mimeType, downloadUrl }: DocumentPreviewProps) {
  const wide = useIsWide();
  const inlineUrl = `${downloadUrl}${downloadUrl.includes("?") ? "&" : "?"}inline=1`;
  const alt = fill(copy.originalAlt, { name: fileName });

  let body: ReactNode;
  if (IMAGE_TYPES.includes(mimeType)) {
    const image = <img className={moneyStyles.previewImage} src={inlineUrl} alt={alt} />;
    body = wide ? image : <details className="lh-disclosure" open><summary>{copy.seeOriginal}</summary>{image}</details>;
  } else if (mimeType === "application/pdf") {
    // Phone browsers do not show a PDF inside a page reliably, so a phone gets a link to open it in its own tab.
    const openLink = <ButtonLink href={inlineUrl} external>{copy.openOriginal}</ButtonLink>;
    body = wide ? <object className={moneyStyles.previewObject} data={inlineUrl} type="application/pdf" aria-label={alt}><div>{openLink}</div></object> : <div>{openLink}</div>;
  } else {
    body = <p className={moneyStyles.line}>{copy.cannotShowFile}</p>;
  }

  return (
    <section className={`lh-card ${moneyStyles.preview} ${moneyStyles.stickyCard}`} aria-labelledby="document-title">
      <h2 className={moneyStyles.sectionTitle} id="document-title">{copy.documentPreview}</h2>
      <p className={moneyStyles.line}>{fileName}</p>
      {body}
      <div><ButtonLink href={downloadUrl} variant="quiet">{copy.downloadDocument}</ButtonLink></div>
    </section>
  );
}

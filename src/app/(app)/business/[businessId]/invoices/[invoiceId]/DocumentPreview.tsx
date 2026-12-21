"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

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
  const [imageBroken, setImageBroken] = useState(false);
  const imageRef = useRef<HTMLImageElement>(null);
  // An image that failed before the page came alive fired its error event before React listened: check it once here.
  useEffect(() => {
    const image = imageRef.current;
    if (image && image.complete && image.naturalWidth === 0) setImageBroken(true);
  }, [wide]);
  const openLink = <ButtonLink href={inlineUrl} external>{copy.openOriginal}</ButtonLink>;

  let body: ReactNode;
  if (IMAGE_TYPES.includes(mimeType) && imageBroken) {
    // The picture would not show (an odd file, a dropped connection): a link instead of an empty box.
    body = <div>{openLink}</div>;
  } else if (IMAGE_TYPES.includes(mimeType)) {
    const image = <img ref={imageRef} className={moneyStyles.previewImage} src={inlineUrl} alt={alt} onError={() => setImageBroken(true)} />;
    body = wide ? image : <details className="lh-disclosure" open><summary>{copy.seeOriginal}</summary>{image}</details>;
  } else if (mimeType === "application/pdf") {
    // A link to open it in its own tab, at every width: phone browsers do not show a PDF inside a page reliably, and
    // Chrome draws an embedded PDF blank, because the file is served sandboxed (download/route.ts) and its viewer
    // refuses a sandboxed frame. An empty box beside the fields helped nobody.
    body = <div>{openLink}</div>;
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

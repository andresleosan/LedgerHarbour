"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { messages } from "@/i18n/config";
import { ButtonLink, useCaptureText } from "@/ui/primitives";

import moneyStyles from "../../_money/money.module.css";
import { PaperPdf } from "./PaperPdf";
import { fill, type Copy } from "./review-shared";

export interface DocumentPreviewProps {
  copy: Copy;
  fileName: string;
  mimeType: string;
  downloadUrl: string;
}

const IMAGE_TYPES = ["image/jpeg", "image/png"];

/** The paper beside its details, on a wide window: the picture, or the PDF in the browser's own viewer. A phone has SeePaper. */
export function DocumentPreview({ copy, fileName, mimeType, downloadUrl }: DocumentPreviewProps) {
  const { locale, capture } = useCaptureText();
  const inlineUrl = `${downloadUrl}${downloadUrl.includes("?") ? "&" : "?"}inline=1`;
  const alt = fill(copy.originalAlt, { name: fileName });
  const [imageBroken, setImageBroken] = useState(false);
  const imageRef = useRef<HTMLImageElement>(null);
  // An image that failed before the page came alive fired its error event before React listened: check it once here.
  useEffect(() => {
    const image = imageRef.current;
    if (image && image.complete && image.naturalWidth === 0) setImageBroken(true);
  }, []);

  let body: ReactNode;
  if (mimeType === "application/pdf") {
    // The file is served sandboxed, which Chrome draws blank in a frame: PaperPdf hands its bytes to the browser's viewer.
    body = <PaperPdf src={inlineUrl} label={alt} />;
  } else if (!IMAGE_TYPES.includes(mimeType)) {
    body = <p className={moneyStyles.line}>{copy.cannotShowFile}</p>;
  } else if (imageBroken) {
    // The picture would not show (an odd file, a dropped connection): a link instead of an empty box.
    body = <div><ButtonLink href={inlineUrl} external>{capture.viewer.open}</ButtonLink></div>;
  } else {
    body = <img ref={imageRef} className={moneyStyles.previewImage} src={inlineUrl} alt={alt} onError={() => setImageBroken(true)} />;
  }

  return (
    <section className={`lh-card ${moneyStyles.preview} ${moneyStyles.stickyCard}`} aria-label={capture.review.documentTitle}>
      {body}
      <div><ButtonLink href={downloadUrl} variant="quiet">{messages[locale].documentList.download}</ButtonLink></div>
    </section>
  );
}

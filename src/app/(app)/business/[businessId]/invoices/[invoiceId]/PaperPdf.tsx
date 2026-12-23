"use client";

import { useEffect, useState } from "react";

import { ButtonLink, LoadingState, useCaptureText } from "@/ui/primitives";

import styles from "./capture.module.css";

/**
 * A PDF inside the page, where the browser can draw one. The route serves it sandboxed, and Chrome draws a sandboxed PDF
 * blank, so the bytes are fetched and handed to the browser's own PDF viewer as a PDF and nothing else. Anywhere else
 * (phones, a browser without a viewer, a failed download) it is a link to the original.
 */
export function PaperPdf({ src, label }: { src: string; label: string }) {
  const { capture } = useCaptureText();
  const [url, setUrl] = useState<string | null>(null);
  const [cannot, setCannot] = useState(false);
  useEffect(() => {
    if (navigator.pdfViewerEnabled === false) { setCannot(true); return undefined; }
    let active = true;
    let made: string | null = null;
    void fetch(src).then(async (response) => {
      if (!response.ok) throw new Error("paper");
      const bytes = await response.arrayBuffer();
      if (!active) return;
      made = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      setUrl(made);
    }).catch(() => { if (active) setCannot(true); });
    return () => { active = false; if (made) URL.revokeObjectURL(made); };
  }, [src]);
  return (
    <div className={styles.controlStack}>
      {url ? <iframe className={styles.pdf} src={`${url}#navpanes=0&view=FitH`} title={label} /> : cannot ? null : <LoadingState label={capture.viewer.loading} />}
      <div><ButtonLink variant={cannot ? "secondary" : "quiet"} href={src} external>{capture.viewer.open}</ButtonLink></div>
    </div>
  );
}

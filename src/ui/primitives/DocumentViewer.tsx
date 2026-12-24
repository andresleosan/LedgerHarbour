"use client";

import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";

import { Button, ButtonLink } from "./Button";
import styles from "./capture.module.css";
import { openDialog } from "./dialog-focus";
import { fillText, useCaptureText } from "./use-capture-text";

export interface ViewerHighlight {
  page: number;
  /** x, y, width, height as fractions (0–1) of the page. */
  box: readonly [number, number, number, number];
  /** The detail it marks, for the sentence a screen reader hears. */
  field?: string;
}

export interface DocumentViewerProps {
  src: string;
  mimeType: string;
  /** The page's accessible name: "The paper you uploaded: receipt.jpg". */
  label: string;
  pages?: number;
  /** The image of another page; without it only the first page is shown. */
  srcForPage?(page: number): string;
  highlight?: ViewerHighlight | null;
  /** Where "Open the original" goes when the file cannot be shown inline (a PDF on a phone, HEIC, TIFF). */
  openHref: string;
  /** Shows the "Enlarge" button, which opens the same viewer full screen. */
  expandable?: boolean;
  /** Full screen: a taller frame, inside the dialog. */
  full?: boolean;
}

const SHOWN_INLINE = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const MIN_SCALE = 1;
const MAX_SCALE = 4;
const clamp = (value: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(value * 100) / 100));

/**
 * The paper next to the details read from it: pinch or the − / + buttons to zoom (WCAG 2.5.1: every gesture has a
 * button), drag or scroll to move, "Enlarge" for full screen, page buttons for several pages. When the reader gives the
 * zone of a detail, a 3 px box marks it. No library: CSS sizing and pointer events.
 */
export function DocumentViewer({ src, mimeType, label, pages = 1, srcForPage, highlight = null, openHref, expandable = true, full = false }: DocumentViewerProps) {
  const { capture } = useCaptureText();
  const [scale, setScale] = useState(1);
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const giveBack = useRef<() => void>(undefined);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ distance: number; scale: number } | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (expanded && !dialog.open) giveBack.current = openDialog(dialog);
    if (!expanded && dialog.open) dialog.close();
  }, [expanded]);

  // A marked zone is brought into view (instantly when the owner asked for less motion).
  useEffect(() => {
    if (!highlight || !frameRef.current) return;
    if (highlight.page !== page) { setPage(highlight.page); return; }
    const frame = frameRef.current;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    frame.scrollTo({ top: Math.max(0, highlight.box[1] * frame.scrollHeight - frame.clientHeight / 3), left: Math.max(0, highlight.box[0] * frame.scrollWidth - 16), behavior: reduce ? "auto" : "smooth" });
  }, [highlight, page]);

  if (!SHOWN_INLINE.includes(mimeType)) {
    return (
      <div className={styles.viewerFallback}>
        <p className="lh-field-hint">{mimeType === "application/pdf" ? capture.viewer.pdfNote : capture.viewer.cannotShow}</p>
        <ButtonLink href={openHref} external>{capture.viewer.open}</ButtonLink>
      </div>
    );
  }

  const distance = () => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const onPointerDown = (event: ReactPointerEvent) => {
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 2) pinch.current = { distance: distance(), scale };
  };
  const onPointerMove = (event: ReactPointerEvent) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch.current && pointers.current.size === 2 && pinch.current.distance > 0) setScale(clamp(pinch.current.scale * (distance() / pinch.current.distance)));
  };
  const onPointerEnd = (event: ReactPointerEvent) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  };

  const pageSrc = page > 1 && srcForPage ? srcForPage(page) : src;
  const marked = highlight && highlight.page === page ? highlight : null;

  return (
    <div className={styles.viewer} role="group" aria-label={label}>
      <div
        ref={frameRef}
        className={`${styles.viewerFrame} ${full ? styles.viewerFrameFull : ""}`}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onKeyDown={(event) => {
          if (event.key === "+" || event.key === "=") { event.preventDefault(); setScale((value) => clamp(value + 0.5)); }
          if (event.key === "-") { event.preventDefault(); setScale((value) => clamp(value - 0.5)); }
        }}
      >
        <div className={styles.viewerCanvas} style={{ width: `${scale * 100}%` }}>
          <img className={styles.viewerImage} src={pageSrc} alt={label} loading={page > 1 ? "lazy" : undefined} draggable={false} />
          {marked ? (
            <span
              className={styles.viewerHighlight}
              style={{ left: `${marked.box[0] * 100}%`, top: `${marked.box[1] * 100}%`, width: `${marked.box[2] * 100}%`, height: `${marked.box[3] * 100}%` }}
              aria-hidden="true"
            />
          ) : null}
        </div>
      </div>
      {marked?.field ? <p className="sr-only" role="status">{fillText(capture.viewer.regionMarked, { field: marked.field, page: marked.page })}</p> : null}
      <div className={styles.viewerTools}>
        <div className={styles.viewerZoom}>
          <Button iconOnly aria-label={capture.viewer.zoomOut} disabled={scale <= MIN_SCALE} onClick={() => setScale((value) => clamp(value - 0.5))} icon={<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12h14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>}>{capture.viewer.zoomOut}</Button>
          <span className={styles.viewerLevel} aria-live="polite">{fillText(capture.viewer.zoomLevel, { n: Math.round(scale * 100) })}</span>
          <Button iconOnly aria-label={capture.viewer.zoomIn} disabled={scale >= MAX_SCALE} onClick={() => setScale((value) => clamp(value + 0.5))} icon={<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12h14M12 5v14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>}>{capture.viewer.zoomIn}</Button>
        </div>
        {pages > 1 && srcForPage ? (
          <div className={styles.viewerZoom}>
            <Button iconOnly aria-label={capture.viewer.previous} disabled={page <= 1} onClick={() => setPage((value) => value - 1)} icon={<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>}>{capture.viewer.previous}</Button>
            <span className={styles.viewerLevel}>{fillText(capture.viewer.page, { n: page, total: pages })}</span>
            <Button iconOnly aria-label={capture.viewer.next} disabled={page >= pages} onClick={() => setPage((value) => value + 1)} icon={<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>}>{capture.viewer.next}</Button>
          </div>
        ) : null}
        {expandable && !full ? <Button variant="secondary" onClick={() => setExpanded(true)}>{capture.viewer.expand}</Button> : null}
      </div>
      {expandable && !full ? (
        <dialog ref={dialogRef} className={styles.viewerDialog} aria-label={label} onClose={() => { giveBack.current?.(); setExpanded(false); }}>
          {expanded ? (
            <div className={styles.viewerDialogPanel}>
              <div className={styles.viewerDialogHead}>
                <h2 className={styles.viewerDialogTitle}>{label}</h2>
                <Button variant="secondary" onClick={() => setExpanded(false)}>{capture.viewer.close}</Button>
              </div>
              <DocumentViewer src={src} mimeType={mimeType} label={label} pages={pages} srcForPage={srcForPage} highlight={highlight} openHref={openHref} expandable={false} full />
            </div>
          ) : null}
        </dialog>
      ) : null}
    </div>
  );
}

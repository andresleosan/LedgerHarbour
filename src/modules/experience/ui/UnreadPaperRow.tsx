"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import type { SupportedLocale } from "../../../i18n/config";
import { Badge } from "../../../ui/primitives/Badge";
import { Button, ButtonLink } from "../../../ui/primitives/Button";
import { Notice } from "../../../ui/primitives/Notice";
import { useToast } from "../../../ui/primitives/Toast";
import { t } from "../text";
import type { UnreadPaper } from "../unread-papers";
import { localeHref, longDate } from "./format";
import styles from "./home.module.css";

/** A new photo is the way out when the text cannot be made out; otherwise the same file may still be read. */
const needsAnotherPhoto = (paper: UnreadPaper) => paper.isPhoto && (paper.failure === "unreadable" || paper.failure === "photo_needs_converter" || !paper.canRetry);

/** One paper that could not be read, with its ways out: read it again or take another photo, fill it in by hand, or keep it without reading. */
export function UnreadPaperRow({ paper, businessId, locale, canEdit, onChanged }: { paper: UnreadPaper; businessId: string; locale: SupportedLocale; canEdit: boolean; onChanged(): void }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<"read" | "hand" | "aside" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const date = longDate(paper.createdAt, locale);
  const title = paper.isPhoto ? t(locale, "inbox.photoOf", { date }) : paper.fileName;
  const hint = <span className="sr-only">: {title}</span>;

  /** Back in the list as it was: not on its way to be read again. */
  const undoAside = async () => {
    const response = await fetch(`/api/documents/${paper.documentId}/as-invoice`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ undo: true }) }).catch(() => null);
    toast.show(response?.ok ? { message: t(locale, "inbox.asideUndone") } : { message: t(locale, "inbox.asideNotUndone"), tone: "info" });
    onChanged();
  };

  const send = async (kind: "read" | "hand" | "aside", path: string, body: object) => {
    setBusy(kind);
    setError(null);
    try {
      const response = await fetch(`/api/documents/${paper.documentId}/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (kind === "hand" && response.ok) {
        const { invoiceId } = await response.json() as { invoiceId: string };
        router.push(`${localeHref(`/business/${businessId}/invoices/${invoiceId}`, locale)}&mode=manual`);
        return;
      }
      if (response.ok) {
        if (kind === "aside") toast.show({ message: t(locale, "inbox.setAside"), action: { label: t(locale, "inbox.undo"), run: () => void undoAside() } });
        onChanged();
      } else setError(t(locale, kind === "read" && (response.status === 502 || response.status === 409 || response.status === 422) ? "inbox.stillUnread" : "inbox.actionFailed"));
    } catch { setError(t(locale, "inbox.actionFailed")); }
    setBusy(null);
  };

  return (
    <li className={styles.paperRow} data-testid="unread-paper">
      <div className={styles.taskText}>
        <h3 className={styles.taskTitle}>{title}</h3>
        <p className={styles.taskMeta}>
          <Badge tone="negative">{t(locale, paper.failure === "unreadable" ? "inbox.notReadable" : "inbox.notRead")}</Badge>
          {paper.isPhoto ? null : <span>{t(locale, "inbox.uploadedOn", { date })}</span>}
        </p>
      </div>
      {canEdit ? (
        <div className="lh-row-actions">
          {needsAnotherPhoto(paper)
            ? <ButtonLink href={localeHref(`/business/${businessId}/upload`, locale)}>{t(locale, "inbox.another")}{hint}</ButtonLink>
            : paper.canRetry ? <Button busy={busy === "read"} busyLabel={t(locale, "inbox.working")} disabled={busy !== null} onClick={() => void send("read", "process", {})}>{t(locale, "inbox.readAgain")}{hint}</Button> : null}
          <Button busy={busy === "hand"} busyLabel={t(locale, "inbox.working")} disabled={busy !== null} onClick={() => void send("hand", "manual-invoice", {})}>{t(locale, "inbox.byHand")}{hint}</Button>
          <Button variant="quiet" busy={busy === "aside"} busyLabel={t(locale, "inbox.working")} disabled={busy !== null} onClick={() => void send("aside", "type", { type: "other" })}>{t(locale, "inbox.notNeeded")}{hint}</Button>
        </div>
      ) : null}
      {error ? <div className={styles.paperError}><Notice tone="error">{error}</Notice></div> : null}
    </li>
  );
}

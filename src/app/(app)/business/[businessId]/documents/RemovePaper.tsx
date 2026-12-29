"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import { messages } from "@/i18n/config";
import { ButtonLink, Notice, fillText, useConfirm, useToast } from "@/ui/primitives";
import { pendingChanged } from "@/ui/shell/pending-count";
import { useUrlLocale } from "@/ui/useUrlLocale";

type Uses = (typeof messages)["en"]["capture"]["removePaper"]["uses"];
interface Refusal { text: string; invoiceId: string | null }

/** Where the focus goes when its row leaves the list: the next one, the one before, or the top of the page. */
export function focusBeside(from: Element | null): void {
  const row = from?.closest("li, tr");
  for (const near of [row?.nextElementSibling, row?.previousElementSibling]) {
    const target = near?.querySelector<HTMLElement>("a[href], button:not([disabled])");
    if (target) { target.focus(); return; }
  }
  const top = document.querySelector<HTMLElement>("#main h1, h1");
  if (!top) return;
  top.tabIndex = -1;
  top.focus();
}

/**
 * «Borrar este papel», for one uploaded by mistake. It asks first; when something in the books rests on the paper the server
 * says no, and `refusal` says what does. `from` is where the focus is when its row leaves the list.
 */
export function useRemovePaper({ businessId, documentId, fileName, from, onRemoved }: {
  businessId: string; documentId: string; fileName: string; from(): Element | null;
  /** Takes care of the list and of the focus; without it the page is read again. */
  onRemoved?(): void;
}): { remove(): Promise<void>; busy: boolean; refusal: ReactNode } {
  const { locale, hrefFor } = useUrlLocale();
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<Refusal | null>(null);
  const text = messages[locale].capture.removePaper;

  const remove = async () => {
    setRefused(null);
    if (!(await confirm({ title: fillText(text.title, { name: fileName }), body: text.body, confirmLabel: text.confirm, cancelLabel: text.cancel, tone: "danger" }))) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/documents/${documentId}`, { method: "DELETE" });
      // Not there any more: another tab did it, or the first answer was lost.
      if (response.ok || response.status === 404) {
        toast.show({ message: text.done });
        pendingChanged();
        if (onRemoved) { onRemoved(); return; }
        focusBeside(from());
        router.refresh();
        return;
      }
      const { error } = await response.json() as { error?: { use?: string; invoiceId?: string | null } };
      setRefused(error?.use && error.use in text.uses ? { text: text.uses[error.use as keyof Uses], invoiceId: error.invoiceId ?? null } : { text: text.failed, invoiceId: null });
      setBusy(false);
    } catch {
      setRefused({ text: text.failed, invoiceId: null });
      setBusy(false);
    }
  };

  const refusal = refused ? (
    <Notice tone="warning" action={refused.invoiceId ? <ButtonLink href={`${hrefFor(`/business/${businessId}/invoices/${refused.invoiceId}`)}&view=form`}>{text.seeInvoice}</ButtonLink> : undefined}>{refused.text}</Notice>
  ) : null;
  return { remove, busy, refusal };
}

/** The same, as an entry of a menu. */
export default function RemovePaper({ businessId, documentId, fileName, className, onRemoved }: {
  businessId: string; documentId: string; fileName: string; className: string; onRemoved(): void;
}) {
  const { locale } = useUrlLocale();
  const { remove, busy, refusal } = useRemovePaper({ businessId, documentId, fileName, from: () => null, onRemoved });
  return (
    <div>
      <button type="button" className={className} disabled={busy} aria-busy={busy || undefined} onClick={() => void remove()}>{messages[locale].capture.removePaper.button}<span className="sr-only">: {fileName}</span></button>
      {refusal}
    </div>
  );
}

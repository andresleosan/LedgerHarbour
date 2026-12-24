"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { messages } from "@/i18n/config";
import { Button, ButtonLink, Notice, fillText, useConfirm, useToast } from "@/ui/primitives";
import { pendingChanged } from "@/ui/shell/pending-count";
import { useUrlLocale } from "@/ui/useUrlLocale";

type Uses = (typeof messages)["en"]["capture"]["removePaper"]["uses"];
interface Refusal { text: string; invoiceId: string | null }

/** Where the focus goes when its row leaves the list: the next one, the one before, or the top of the page. */
function focusBeside(from: Element | null): void {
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
 * says no, and here it says what does. `approvedInvoiceId` is already known to hold it, so that is said without asking.
 */
export default function RemovePaper({ businessId, documentId, fileName, approvedInvoiceId = null, className, onRemoved }: {
  businessId: string; documentId: string; fileName: string; approvedInvoiceId?: string | null;
  /** Drawn as an entry of a menu instead of a button. */
  className?: string;
  /** Takes care of the list and of the focus; without it the page is read again. */
  onRemoved?(): void;
}) {
  const { locale, hrefFor } = useUrlLocale();
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const place = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const text = messages[locale].capture.removePaper;

  const remove = async () => {
    setRefusal(null);
    if (approvedInvoiceId) { setRefusal({ text: text.uses.invoice, invoiceId: approvedInvoiceId }); return; }
    if (!(await confirm({ title: fillText(text.title, { name: fileName }), body: text.body, confirmLabel: text.confirm, cancelLabel: text.cancel, tone: "danger" }))) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/documents/${documentId}`, { method: "DELETE" });
      // Not there any more: another tab did it, or the first answer was lost.
      if (response.ok || response.status === 404) {
        toast.show({ message: text.done });
        pendingChanged();
        if (onRemoved) { onRemoved(); return; }
        focusBeside(place.current);
        router.refresh();
        return;
      }
      const { error } = await response.json() as { error?: { use?: string; invoiceId?: string | null } };
      setRefusal(error?.use && error.use in text.uses ? { text: text.uses[error.use as keyof Uses], invoiceId: error.invoiceId ?? null } : { text: text.failed, invoiceId: null });
      setBusy(false);
    } catch {
      setRefusal({ text: text.failed, invoiceId: null });
      setBusy(false);
    }
  };

  const hint = <span className="sr-only">: {fileName}</span>;
  return (
    <div ref={place}>
      {className
        ? <button type="button" className={className} disabled={busy} aria-busy={busy || undefined} onClick={() => void remove()}>{text.button}{hint}</button>
        : <Button variant="quiet" busy={busy} onClick={() => void remove()}>{text.button}{hint}</Button>}
      {refusal ? (
        <Notice tone="warning" action={refusal.invoiceId ? <ButtonLink href={`${hrefFor(`/business/${businessId}/invoices/${refusal.invoiceId}`)}&view=form`}>{text.seeInvoice}</ButtonLink> : undefined}>{refusal.text}</Notice>
      ) : null}
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import type { messages } from "@/i18n/config";
import { Button, Field, Notice, Select, focusFirstInvalid, useConfirm, useToast } from "@/ui/primitives";

import styles from "../_money/money.module.css";

type Copy = typeof messages.en.purchases.contacts;

function messageFor(code: string | undefined, copy: Copy): string {
  if (code === "CONTACT_NOT_FOUND") return copy.mergeNotFound;
  if (code === "BUSINESS_ACCESS_DENIED" || code === "INSUFFICIENT_CAPABILITY") return copy.mergeAccess;
  if (code === "NETWORK_ERROR") return copy.mergeNetwork;
  return copy.mergeFailed;
}

export default function ContactMerge({ businessId, contacts, copy, suggested }: {
  businessId: string; contacts: { id: string; name: string }[]; copy: Copy;
  /** Two that look like the same one: already chosen in the form, and named on its fold. */
  suggested?: { fromId: string; intoId: string };
}) {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const formRef = useRef<HTMLFormElement>(null);
  const [fromId, setFromId] = useState(suggested?.fromId ?? "");
  const [intoId, setIntoId] = useState(suggested?.intoId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const nameOf = (id: string) => contacts.find((contact) => contact.id === id)?.name ?? "";

  const merge = async () => {
    setError(null); setFieldError(null);
    if (!fromId || !intoId || fromId === intoId) {
      setFieldError(copy.mergeNeedTwo);
      requestAnimationFrame(() => { if (formRef.current) focusFirstInvalid(formRef.current); });
      return;
    }
    const from = nameOf(fromId);
    const into = nameOf(intoId);
    const names = (text: string) => text.replaceAll("{from}", from).replaceAll("{into}", into);
    const agreed = await confirm({ title: names(copy.mergeConfirmTitle), body: names(copy.mergeConfirmBody), confirmLabel: copy.mergeConfirm, cancelLabel: copy.mergeCancel, tone: "danger" });
    if (!agreed) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/businesses/${businessId}/contacts/merge`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fromId, intoId }) });
      if (!response.ok) {
        const result = await response.json().catch(() => null) as { error?: { code?: string } } | null;
        setError(messageFor(result?.error?.code, copy));
        return;
      }
      setFromId(""); setIntoId("");
      toast.show({ message: names(copy.mergedToast) });
      router.refresh();
    } catch { setError(messageFor("NETWORK_ERROR", copy)); } finally { setBusy(false); }
  };

  return (
    <details className="lh-disclosure">
      <summary>{suggested ? copy.mergeFound.replace("{from}", () => nameOf(suggested.fromId)).replace("{into}", () => nameOf(suggested.intoId)) : copy.mergeTitle}</summary>
      <form ref={formRef} noValidate className={`${styles.disclosureBody} lh-measure`} onSubmit={(event) => { event.preventDefault(); void merge(); }}>
        <p className={styles.muted}>{copy.mergeHelp}</p>
        <div className={styles.grid2}>
          <Field label={copy.mergeFrom}>
            {(control) => (
              <Select {...control} value={fromId} onChange={(event) => setFromId(event.target.value)} disabled={busy}>
                <option value="">{copy.mergeChoose}</option>
                {contacts.map((contact) => <option key={contact.id} value={contact.id}>{contact.name}</option>)}
              </Select>
            )}
          </Field>
          <Field label={copy.mergeInto} error={fieldError}>
            {(control) => (
              <Select {...control} value={intoId} onChange={(event) => setIntoId(event.target.value)} disabled={busy}>
                <option value="">{copy.mergeChoose}</option>
                {contacts.map((contact) => <option key={contact.id} value={contact.id}>{contact.name}</option>)}
              </Select>
            )}
          </Field>
        </div>
        {error && <Notice tone="error">{error}</Notice>}
        <div className="lh-actions"><Button variant="primary" type="submit" busy={busy} busyLabel={copy.merging}>{copy.mergeButton}</Button></div>
      </form>
    </details>
  );
}

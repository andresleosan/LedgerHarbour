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

export default function ContactMerge({ businessId, contacts, copy }: { businessId: string; contacts: { id: string; name: string }[]; copy: Copy }) {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const formRef = useRef<HTMLFormElement>(null);
  const [fromId, setFromId] = useState("");
  const [intoId, setIntoId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const merge = async () => {
    setError(null); setFieldError(null);
    if (!fromId || !intoId || fromId === intoId) {
      setFieldError(copy.mergeNeedTwo);
      requestAnimationFrame(() => { if (formRef.current) focusFirstInvalid(formRef.current); });
      return;
    }
    const from = contacts.find((contact) => contact.id === fromId)?.name ?? "";
    const into = contacts.find((contact) => contact.id === intoId)?.name ?? "";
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
    <section className="lh-card" aria-labelledby="contact-merge-title">
      <form ref={formRef} noValidate className={`${styles.stack} ${styles.narrow}`} onSubmit={(event) => { event.preventDefault(); void merge(); }}>
        <div className={styles.stackTight}>
          <h2 className={styles.sectionTitle} id="contact-merge-title">{copy.mergeTitle}</h2>
          <p className={styles.muted}>{copy.mergeHelp}</p>
        </div>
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
    </section>
  );
}

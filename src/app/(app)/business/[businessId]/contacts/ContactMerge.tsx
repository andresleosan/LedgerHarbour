"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import type { messages } from "@/i18n/config";

type Copy = typeof messages.en.purchases.contacts;

function messageFor(code: string | undefined, copy: Copy): string {
  if (code === "CONTACT_NOT_FOUND") return copy.mergeNotFound;
  if (code === "BUSINESS_ACCESS_DENIED" || code === "INSUFFICIENT_CAPABILITY") return copy.mergeAccess;
  if (code === "NETWORK_ERROR") return copy.mergeNetwork;
  return copy.mergeFailed;
}

export default function ContactMerge({ businessId, contacts, copy }: { businessId: string; contacts: { id: string; name: string }[]; copy: Copy }) {
  const router = useRouter();
  const [fromId, setFromId] = useState("");
  const [intoId, setIntoId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const merge = async () => {
    setError(null); setStatus(null);
    if (!fromId || !intoId || fromId === intoId) { setError(copy.mergeNeedTwo); return; }
    setBusy(true);
    try {
      const response = await fetch(`/api/businesses/${businessId}/contacts/merge`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fromId, intoId }) });
      if (!response.ok) {
        const result = await response.json().catch(() => null) as { error?: { code?: string } } | null;
        setError(messageFor(result?.error?.code, copy));
        return;
      }
      setFromId(""); setIntoId("");
      setStatus(copy.merged);
      router.refresh();
    } catch { setError(messageFor("NETWORK_ERROR", copy)); } finally { setBusy(false); }
  };

  const select = (id: string, label: string, value: string, change: (next: string) => void) => (
    <div className="review-field">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="page-input" value={value} onChange={(event) => change(event.target.value)} disabled={busy}>
        <option value="">{copy.mergeChoose}</option>
        {contacts.map((contact) => <option key={contact.id} value={contact.id}>{contact.name}</option>)}
      </select>
    </div>
  );

  return (
    <section className="page-card contact-merge" aria-labelledby="contact-merge-title">
      <h2 className="page-title" id="contact-merge-title">{copy.mergeTitle}</h2>
      <p className="page-description">{copy.mergeHelp}</p>
      {select("merge-from", copy.mergeFrom, fromId, setFromId)}
      {select("merge-into", copy.mergeInto, intoId, setIntoId)}
      {error && <p className="page-error" role="alert">{error}</p>}
      {status && <p className="page-feedback" role="status" aria-live="polite">{status}</p>}
      <div className="review-actions"><button className="primary-button" type="button" disabled={busy} onClick={() => void merge()}>{busy ? copy.merging : copy.mergeButton}</button></div>
    </section>
  );
}

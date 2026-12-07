"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import type { messages } from "@/i18n/config";
import { Button, ButtonLink, Notice } from "@/ui/primitives";

type Copy = typeof messages.en.documentList;

interface DocumentActionsProps {
  businessId: string;
  documentId: string;
  fileName: string;
  invoiceId: string | null;
  failed: boolean;
  canRetry: boolean;
  locale: "en" | "es";
  copy: Copy;
}

export default function DocumentActions({ businessId, documentId, fileName, invoiceId, failed, canRetry, locale, copy }: DocumentActionsProps) {
  const router = useRouter();
  const [pending, setPending] = useState<"retry" | "manual" | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const post = (action: "process" | "manual-invoice") => fetch(`/api/documents/${documentId}/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });

  const readAgain = async () => {
    setPending("retry");
    setMessage(null);
    try {
      const response = await post("process");
      if (!response.ok) setMessage(response.status === 502 || response.status === 409 ? copy.readFailed : copy.actionError);
    } catch {
      setMessage(copy.actionError);
    }
    setPending(null);
    router.refresh();
  };

  const fillByHand = async () => {
    setPending("manual");
    setMessage(null);
    try {
      const response = await post("manual-invoice");
      if (response.ok) {
        const { invoiceId: created } = await response.json() as { invoiceId: string };
        router.push(`/business/${businessId}/invoices/${created}?locale=${locale}`);
        return;
      }
      setMessage(copy.actionError);
    } catch {
      setMessage(copy.actionError);
    }
    setPending(null);
    router.refresh();
  };

  const showRead = failed && canRetry;
  const showManual = failed && !invoiceId;
  if (!showRead && !showManual && !invoiceId) return null;

  return (
    <div>
      <div className="lh-row-actions" role="group" aria-label={copy.actionsLabel.replace("{name}", fileName)}>
        {showRead && <Button variant="secondary" disabled={pending !== null} busy={pending === "retry"} busyLabel={copy.reading} onClick={readAgain}>{copy.readAgain}</Button>}
        {showManual && <Button variant="secondary" disabled={pending !== null} busy={pending === "manual"} busyLabel={copy.creating} onClick={fillByHand}>{copy.fillByHand}</Button>}
        {invoiceId && <ButtonLink variant="secondary" href={`/business/${businessId}/invoices/${invoiceId}?locale=${locale}`}>{copy.openReview}</ButtonLink>}
      </div>
      {message && <Notice tone="error">{message}</Notice>}
    </div>
  );
}

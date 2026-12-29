"use client";

import { useEffect, useState } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import { NewTabHint } from "@/ui/primitives/NewTabHint";
import { fillText } from "@/ui/primitives";

import { dateText, inYourFavour, lacksPayment, totalText } from "../_components/invoice-text";
import { penceOf, type Invoice, type ReviewPayload } from "./review-shared";

/** The invoice this one may repeat, or null while it is read and when it cannot be. */
export function useOtherInvoice(id: string | null | undefined): ReviewPayload | null {
  const [other, setOther] = useState<ReviewPayload | null>(null);
  useEffect(() => {
    if (!id) return undefined;
    let active = true;
    void fetch(`/api/invoices/${id}/review`).then(async (response) => {
      if (!response.ok) return;
      const found = await response.json() as ReviewPayload;
      if (active) setOther(found);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [id]);
  return other;
}

const plain = (text: string | null) => (text ?? "").replace(/\s+/g, "").toLowerCase();
/** What the two have in common. */
export function sameIn(other: Invoice, mine: Invoice): { number: boolean; total: boolean; date: boolean } {
  const total = penceOf(mine.total);
  return {
    number: plain(mine.invoiceNumber) !== "" && plain(other.invoiceNumber) === plain(mine.invoiceNumber),
    total: total !== null && penceOf(other.total) === total,
    date: Boolean(mine.invoiceDate) && other.invoiceDate === mine.invoiceDate,
  };
}

/** The other one in a line, with what it shares in bold; it opens beside this one. */
export function OtherInvoice({ other, mine, locale, href }: { other: ReviewPayload; mine: Invoice; locale: SupportedLocale; href: string }) {
  const copy = messages[locale].invoices;
  const text = messages[locale].capture.pending;
  const { invoice } = other;
  const same = sameIn(invoice, mine);
  const stands = { ...invoice, kind: other.kind } as unknown as Parameters<typeof lacksPayment>[0] & { kind: string };
  const state = invoice.voidedAt ? copy.stateVoided : invoice.reviewState !== "approved" ? copy.needsReview
    : inYourFavour(stands) ? copy.stateInYourFavour : lacksPayment(stands) ? copy.statePaymentMissing
      : invoice.paymentStatus === "paid" ? copy.statePaid : invoice.paymentStatus === "paid_privately" ? copy.statePaidPrivately : copy.stateUnpaid;
  const parts = [
    { key: "total", says: totalText({ total: invoice.total, currencyReference: invoice.currencyReference, kind: other.kind }), same: same.total },
    { key: "date", says: dateText(invoice.invoiceDate, locale), same: same.date },
    { key: "number", says: invoice.invoiceNumber ? fillText(text.numberShort, { number: invoice.invoiceNumber }) : "", same: same.number },
    { key: "state", says: state, same: false },
  ].filter((part) => part.says !== "");
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {text.otherOne}{parts.map((part, index) => <span key={part.key}>{index > 0 ? " · " : " "}{part.same ? <strong>{part.says}</strong> : part.says}</span>)}<NewTabHint />
    </a>
  );
}

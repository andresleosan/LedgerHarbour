"use client";

import { useRouter } from "next/navigation";
import { useCallback } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import { fillText, useToast } from "@/ui/primitives";
import { pendingChanged } from "@/ui/shell/pending-count";

import type { Invoice } from "../[invoiceId]/review-shared";

/** An approval as the server answered it. `approvedAt` names it; null when it cannot be undone from here (it registered an asset). */
export interface ApprovedPaper { id: string; supplier: string; approvedAt: string | null }

export function approvedPaper(invoice: Invoice, supplier: string): ApprovedPaper {
  const approval = (invoice as unknown as { beforeApproval?: { approval?: { at: string; asset?: boolean } } }).beforeApproval?.approval;
  return { id: invoice.id, supplier, approvedAt: approval && !approval.asset ? approval.at : null };
}

type Copy = (typeof messages)["en"]["capture"]["pending"];
const REASONS: Record<string, keyof Copy> = {
  APPROVAL_UNDO_EXPIRED: "undoLate", APPROVAL_UNDO_CHANGED: "undoChanged", INVOICE_REPOSITORY_CONFLICT: "undoChanged", APPROVAL_UNDO_BANK: "undoBank", APPROVAL_UNDO_PERIOD: "undoPeriod",
  APPROVAL_UNDO_ASSET: "undoAsset", INVOICE_VOIDED: "undoVoided",
};

/** null when it is back in review. A lost answer is asked for once more: undoing twice changes nothing. */
async function undoOne(paper: ApprovedPaper): Promise<string | null> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const response = await fetch(`/api/invoices/${paper.id}/undo-approval`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ approvedAt: paper.approvedAt }) });
      if (response.ok) return null;
      if (response.status < 500 || attempt > 0) return (await response.json() as { error?: { code?: string } }).error?.code ?? "FAILED";
    } catch {
      if (attempt > 0) return "NETWORK_ERROR";
    }
  }
}

/**
 * «Aprobada», with «Deshacer» while it lasts, for one approval or for a whole group. The server decides whether it can still
 * be undone; when it cannot, it says why and leads to the invoice, where it can be voided. The page under it may have gone by
 * then, so `onUndone` is for whoever is still there.
 */
export function useApprovedToast(businessId: string, locale: SupportedLocale) {
  const toast = useToast();
  const router = useRouter();
  return useCallback((message: string, approved: readonly ApprovedPaper[], onUndone: (ids: string[]) => void) => {
    const text = messages[locale].capture.pending;
    const undo = async (papers: readonly ApprovedPaper[]) => {
      if (papers.length > 1) toast.show({ message: text.undoing, tone: "info" });
      const back: string[] = [];
      const refused: { paper: ApprovedPaper; code: string }[] = [];
      // The last one first, as they went in: a supplier forgets what it learned from the first one when no other is left.
      for (const paper of [...papers].reverse()) {
        const code = await undoOne(paper);
        if (code === null) back.push(paper.id); else refused.push({ paper, code });
      }
      if (back.length > 0) {
        pendingChanged();
        router.refresh();
        onUndone(back);
        toast.show({ message: back.length === 1 ? fillText(text.undone, { supplier: papers.find((paper) => paper.id === back[0])!.supplier }) : fillText(text.undoneMany, { n: back.length }) });
      }
      const lost = refused.filter(({ code }) => !(code in REASONS));
      if (lost.length > 0) toast.show({ message: text.undoFailed, tone: "info", action: { label: text.undo, run: () => void undo(lost.map(({ paper }) => paper).reverse()) } });
      const first = refused.find(({ code }) => code in REASONS);
      if (first) {
        toast.show({
          message: `${first.paper.supplier}: ${text[REASONS[first.code]] as string}`, tone: "info",
          action: { label: text.seeInvoice, run: () => router.push(`/business/${businessId}/invoices/${first.paper.id}?locale=${locale}&view=form`) },
        });
      }
    };
    const undoable = approved.filter((paper) => paper.approvedAt !== null);
    toast.show({ message, ...(undoable.length > 0 ? { action: { label: text.undo, run: () => void undo(undoable) } } : {}) });
  }, [toast, router, businessId, locale]);
}

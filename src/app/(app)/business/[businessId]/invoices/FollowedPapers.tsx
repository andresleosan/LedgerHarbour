"use client";

import { useEffect, useRef } from "react";

import { messages } from "@/i18n/config";
import { pendingChanged } from "@/ui/shell/pending-count";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { PaperRow } from "../upload/PaperRow";
import { SessionEnded } from "../upload/SessionEnded";
import type { StoredPaper } from "../upload/paper-queue";
import { groupOf } from "../upload/paper-text";
import paperStyles from "../upload/papers.module.css";
import { useFollowedPapers } from "../upload/usePaperQueue";

/** Papers with no invoice yet (being read, or not read), each on its line as in the upload list, followed with one question. */
export function FollowedPapers({ businessId, papers, canEdit }: { businessId: string; papers: StoredPaper[]; canEdit: boolean }) {
  const { locale } = useUrlLocale();
  const { queue, state } = useFollowedPapers(businessId, papers);
  // One of them stopped being read: it may wait for the owner now, and the menu's number says so.
  const ended = state.papers.filter((paper) => groupOf(paper) !== "moving").length;
  const known = useRef(ended);
  useEffect(() => { if (ended > known.current) pendingChanged(); known.current = ended; }, [ended]);
  return <>{state.signedOut ? <SessionEnded papers={state.papers} /> : null}<ul className={paperStyles.list} aria-label={messages[locale].documents.queueLabel}>{state.papers.map((paper) => <PaperRow key={paper.key} businessId={businessId} paper={paper} queue={queue} canEdit={canEdit} />)}</ul></>;
}

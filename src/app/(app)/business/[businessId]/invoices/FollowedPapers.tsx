"use client";

import { messages } from "@/i18n/config";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { PaperRow } from "../upload/PaperRow";
import type { StoredPaper } from "../upload/paper-queue";
import paperStyles from "../upload/papers.module.css";
import { useFollowedPapers } from "../upload/usePaperQueue";

/** Papers with no invoice yet (being read, or not read), each on its line as in the upload list, followed with one question. */
export function FollowedPapers({ businessId, papers }: { businessId: string; papers: StoredPaper[] }) {
  const { locale } = useUrlLocale();
  const { queue, state } = useFollowedPapers(businessId, papers);
  return <ul className={paperStyles.list} aria-label={messages[locale].documents.queueLabel}>{state.papers.map((paper) => <PaperRow key={paper.key} businessId={businessId} paper={paper} queue={queue} />)}</ul>;
}

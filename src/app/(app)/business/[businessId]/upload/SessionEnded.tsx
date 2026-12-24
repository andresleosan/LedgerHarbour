"use client";

import { usePathname, useSearchParams } from "next/navigation";

import { messages } from "@/i18n/config";
import { ButtonLink, Notice } from "@/ui/primitives";
import { loginRedirectTarget } from "@/ui/shell/safe-next";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { isLeaving, type Paper } from "./paper-queue";

/** The session ended with papers in the list. Those still in this tab only would be lost by leaving it, so then another one opens. */
export function SessionEnded({ papers }: { papers: readonly Paper[] }) {
  const { locale } = useUrlLocale();
  const pathname = usePathname();
  const query = useSearchParams()?.toString();
  const words = messages[locale].capture.queue;
  const here = papers.some(isLeaving);
  const href = loginRedirectTarget(query ? `${pathname}?${query}` : pathname);
  return (
    <Notice tone="warning" action={<ButtonLink variant="primary" href={href} {...(here ? { target: "_blank", rel: "noopener" } : {})}>{words.signIn}{here ? <span className="sr-only"> {messages[locale].ui.common.newTab}</span> : null}</ButtonLink>}>{words.signedOut}</Notice>
  );
}

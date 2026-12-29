"use client";

import Link from "next/link";
import { useEffect } from "react";
import type { ReactNode } from "react";

export interface PageHeaderProps { title: string; description?: string; /** Beside the title: a Badge, or «2 of 5». */ status?: ReactNode; back?: { href: string; label: string }; actions?: ReactNode }

/** The browser title of a page: "{title} · LedgerHarbour". */
export function pageTitle(title: string): string {
  return `${title} · LedgerHarbour`;
}

/**
 * The page's only h1, with its description, optional back link and actions. It also sets document.title
 * to the page's own title; Next re-applies the root default after a client navigation, so the title is
 * kept for as long as the header is on screen.
 */
export function PageHeader({ title, description, status, back, actions }: PageHeaderProps) {
  useEffect(() => {
    const wanted = pageTitle(title);
    const apply = () => { if (document.title !== wanted) document.title = wanted; };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [title]);

  return (
    <header className="lh-page-header">
      {back ? <div className="lh-back-line"><Link className="lh-back" href={back.href}>{`‹ ${back.label}`}</Link></div> : null}
      {status ? <div className="lh-title-line"><h1 className="lh-page-title">{title}</h1><span className="lh-title-status">{status}</span></div> : <h1 className="lh-page-title">{title}</h1>}
      {description ? <p className="lh-page-description">{description}</p> : null}
      {actions ? <div className="lh-actions">{actions}</div> : null}
    </header>
  );
}

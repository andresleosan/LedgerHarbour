"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

import type { ShellState } from "./shell-context";

/** The pages of the open section as tabs; on a phone one row that scrolls sideways inside its own box. */
export default function SectionNav({ state }: { state: ShellState }) {
  const list = useRef<HTMLElement>(null);
  const { activeBusiness, place } = state;

  useEffect(() => {
    const nav = list.current;
    const current = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !current || nav.scrollWidth <= nav.clientWidth) return;
    nav.scrollLeft = Math.max(0, current.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2);
  }, [state.pathname]);

  if (!activeBusiness || !place?.showTabs) return null;
  return (
    <nav className="section-nav" aria-label={place.section.label[state.locale]} ref={list}>
      {place.section.tabs.map((tab) => (
        <Link key={tab.key} data-tab-key={tab.key} href={state.hrefFor(`/business/${activeBusiness.id}${tab.href}`)} aria-current={tab.key === place.tab.key ? "page" : undefined}>
          {tab.label[state.locale]}
        </Link>
      ))}
    </nav>
  );
}

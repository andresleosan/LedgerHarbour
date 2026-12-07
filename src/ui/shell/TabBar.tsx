"use client";

import Link from "next/link";

import { messages } from "@/i18n/config";
import NavIcon from "./NavIcon";
import { ACCOUNT_NAV_ITEMS, isCurrent } from "./nav-model";
import type { ShellState } from "./shell-context";

interface TabBarProps { state: ShellState; moreOpen: boolean; onOpenMore(): void }

/** The phone bar: Home and up to three destinations, then More. With no business open it is Portfolio and More. */
export default function TabBar({ state, moreOpen, onOpenMore }: TabBarProps) {
  const copy = messages[state.locale].ui.shell;
  const { activeBusiness } = state;
  const tabs = activeBusiness ? state.tabs : ACCOUNT_NAV_ITEMS.slice(0, 1);
  const hrefOf = (href: string) => state.hrefFor(activeBusiness ? `/business/${activeBusiness.id}${href}` : href);
  const currentOf = (item: (typeof tabs)[number]) => (activeBusiness ? isCurrent(item, state.businessPath) : state.pathname === item.href);
  const onTab = tabs.some(currentOf);
  return (
    <nav className="shell-tabbar" aria-label={copy.workspace} data-count={tabs.length + 1 === 2 ? 2 : undefined}>
      {tabs.map((item) => (
        <Link key={item.key} className="shell-tab" data-nav-key={item.key} href={hrefOf(item.href)} aria-current={currentOf(item) ? "page" : undefined}>
          <span className="shell-tab-icon"><NavIcon name={item.icon} /></span>
          <span className="shell-tab-label">{item.label[state.locale]}</span>
        </Link>
      ))}
      <button type="button" className="shell-tab" data-nav-key="more" aria-haspopup="dialog" aria-expanded={moreOpen} data-current={onTab ? undefined : "true"} onClick={onOpenMore}>
        <span className="shell-tab-icon"><NavIcon name="more" /></span>
        <span className="shell-tab-label">{copy.more}</span>
      </button>
    </nav>
  );
}

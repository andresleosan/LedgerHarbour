"use client";

import Link from "next/link";

import { messages } from "@/i18n/config";
import NavIcon from "./NavIcon";
import { PendingBadge } from "./SectionLink";
import { ACCOUNT_NAV_ITEMS, UPLOAD_ITEM } from "./nav-model";
import type { NavSectionId } from "./nav-model";
import type { ShellState } from "./shell-context";

interface TabBarProps { state: ShellState; moreOpen: boolean; onOpenMore(): void }

/** The sections on the phone bar; Upload sits in the middle and everything else is in More. */
export const TAB_SECTIONS: readonly NavSectionId[] = ["home", "review", "purchases"];

/** The phone bar: Home, To review, Upload, Purchases and More. With no business open it is My businesses and More. */
export default function TabBar({ state, moreOpen, onOpenMore }: TabBarProps) {
  const copy = messages[state.locale].ui.shell;
  const { activeBusiness, sections } = state;
  const base = activeBusiness ? `/business/${activeBusiness.id}` : "";
  const tabs = activeBusiness
    ? sections.filter((section) => TAB_SECTIONS.includes(section.id)).map((section) => ({ key: section.id as string, icon: section.icon, label: section.label, href: section.href, current: state.place?.section.id === section.id }))
    : ACCOUNT_NAV_ITEMS.slice(0, 1).map((item) => ({ ...item, current: state.pathname === item.href }));
  if (activeBusiness && state.canEdit) tabs.splice(2, 0, { ...UPLOAD_ITEM, current: state.businessPath === UPLOAD_ITEM.href });
  const onTab = tabs.some((tab) => tab.current);
  return (
    <nav className="shell-tabbar" aria-label={copy.workspace} data-count={tabs.length + 1}>
      {tabs.map((tab) => (
        <Link key={tab.key} className="shell-tab" data-nav-key={tab.key} href={state.hrefFor(`${base}${tab.href}`)} aria-current={tab.current ? "page" : undefined}>
          <span className="shell-tab-icon"><NavIcon name={tab.icon} /></span>
          <span className="shell-tab-label">{tab.label[state.locale]}</span>
          {tab.key === "review" ? <PendingBadge state={state} /> : null}
        </Link>
      ))}
      <button type="button" className="shell-tab" data-nav-key="more" aria-haspopup="dialog" aria-expanded={moreOpen} data-current={onTab ? undefined : "true"} onClick={onOpenMore}>
        <span className="shell-tab-icon"><NavIcon name="more" /></span>
        <span className="shell-tab-label">{copy.more}</span>
      </button>
    </nav>
  );
}

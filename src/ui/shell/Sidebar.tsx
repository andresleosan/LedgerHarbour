"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

import { humanLabel } from "@/ui/labels/human-label";
import { messages } from "@/i18n/config";
import BusinessSwitcher from "@/ui/BusinessSwitcher";
import { Badge } from "@/ui/primitives/Badge";
import NavIcon from "./NavIcon";
import { ACCOUNT_NAV_ITEMS, isCurrent } from "./nav-model";
import type { ShellState } from "./shell-context";

/** The desktop sidebar: the open business, a way to switch, and every destination in its group. */
export default function Sidebar({ state }: { state: ShellState }) {
  const copy = messages[state.locale].ui.shell;
  const { activeBusiness } = state;
  const root = useRef<HTMLDivElement>(null);
  const accountItems = ACCOUNT_NAV_ITEMS.filter((item) => item.key !== "admin" || state.platformAdmin);

  // Keep the current row in view inside the sidebar's own scroll box, without moving the page.
  useEffect(() => {
    const aside = root.current?.closest<HTMLElement>(".shell-aside");
    const current = root.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!aside || !current || aside.clientHeight === 0) return;
    const box = aside.getBoundingClientRect();
    const row = current.getBoundingClientRect();
    if (row.top < box.top) aside.scrollTop -= box.top - row.top + 8;
    else if (row.bottom > box.bottom) aside.scrollTop += row.bottom - box.bottom + 8;
  }, [state.pathname]);

  return (
    <div ref={root}>
      {activeBusiness ? (
        <div className="shell-current-business">
          <span className="business-option-name">{activeBusiness.name}</span>
          <span className="business-option-meta">
            {humanLabel("role", activeBusiness.role, state.locale)}
            <Badge tone="positive">{copy.active}</Badge>
          </span>
        </div>
      ) : null}
      {state.businesses.length > 1 || !activeBusiness ? (
        <details className="shell-switch" open={!activeBusiness}>
          <summary>{copy.switchBusiness}</summary>
          <BusinessSwitcher businesses={state.businesses} locale={state.locale} activeBusinessId={activeBusiness?.id} label={copy.businesses} />
        </details>
      ) : null}
      <nav className="shell-sidebar-nav" aria-label={copy.workspace}>
        {activeBusiness ? state.groups.map((group) => (
          <div key={group.id}>
            <h2 className="shell-group-title">{copy.groups[group.id as keyof typeof copy.groups]}</h2>
            <ul className="shell-nav-list">
              {group.items.map((item) => (
                <li key={item.key}>
                  <Link className="shell-nav-link" data-nav-key={item.key} href={state.hrefFor(`/business/${activeBusiness.id}${item.href}`)} aria-current={isCurrent(item, state.businessPath) ? "page" : undefined}>
                    <NavIcon className="shell-nav-icon" name={item.icon} />{item.label[state.locale]}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )) : <p className="shell-nav-hint">{copy.chooseBusinessHint}</p>}
        <h2 className="shell-group-title">{copy.groups.account}</h2>
        <ul className="shell-nav-list">
          {accountItems.map((item) => (
            <li key={item.key}>
              <Link className="shell-nav-link" data-nav-key={item.key} href={state.hrefFor(item.href)} aria-current={(item.key === "portfolio" ? state.pathname === "/portfolio" : state.pathname.startsWith("/admin")) ? "page" : undefined}>
                <NavIcon className="shell-nav-icon" name={item.icon} />{item.label[state.locale]}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

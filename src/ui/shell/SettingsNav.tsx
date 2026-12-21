"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

import { messages } from "@/i18n/config";
import type { ShellState } from "./shell-context";

const TABS = [
  { path: "members", key: "members" },
  { path: "accounts", key: "accounts" },
  { path: "workbook", key: "workbook" },
  { path: "categories", key: "categories" },
  { path: "chart", key: "chart" },
  { path: "currencies", key: "currencies" },
  { path: "reader", key: "reader" },
  { path: "danger-zone", key: "dangerZone" },
] as const;

/** The settings pages as tabs; on a phone one row that scrolls sideways inside its own box. */
export default function SettingsNav({ state }: { state: ShellState }) {
  const copy = messages[state.locale].ui.shell;
  const list = useRef<HTMLElement>(null);
  const { activeBusiness } = state;

  useEffect(() => {
    const nav = list.current;
    const current = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !current || nav.scrollWidth <= nav.clientWidth) return;
    nav.scrollLeft = Math.max(0, current.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2);
  }, [state.pathname]);

  if (!activeBusiness || !state.businessPath.startsWith("/settings/")) return null;
  return (
    <nav className="settings-nav" aria-label={copy.settings} ref={list}>
      {TABS.map(({ path, key }) => (
        <Link key={path} href={state.hrefFor(`/business/${activeBusiness.id}/settings/${path}`)} aria-current={state.businessPath === `/settings/${path}` ? "page" : undefined}>
          {copy.settingsNav[key]}
        </Link>
      ))}
    </nav>
  );
}

"use client";

import Link from "next/link";

import { messages } from "@/i18n/config";
import BusinessSwitcher from "@/ui/BusinessSwitcher";
import NavIcon from "./NavIcon";
import SectionLink from "./SectionLink";
import ShellMenu from "./ShellMenu";
import { UPLOAD_ITEM } from "./nav-model";
import type { ShellState } from "./shell-context";

/** The desktop sidebar: the open business and a way to switch, Upload, the sections, and Settings at the foot. */
export default function Sidebar({ state }: { state: ShellState }) {
  const copy = messages[state.locale].ui.shell;
  const { activeBusiness, sections } = state;
  const list = (items: typeof sections) => (
    <ul className="shell-nav-list">
      {items.map((section) => <li key={section.id}><SectionLink state={state} section={section} /></li>)}
    </ul>
  );

  return (
    <div className="shell-sidebar">
      {state.businesses.length > 1 || !activeBusiness ? (
        <ShellMenu className="shell-switch" summary={<><span className="shell-switch-name">{activeBusiness?.name ?? copy.chooseBusiness}</span>{activeBusiness ? <span className="sr-only">: {copy.switchBusiness}</span> : null}</>}>
          <BusinessSwitcher businesses={state.businesses} locale={state.locale} activeBusinessId={activeBusiness?.id} label={copy.businesses} />
        </ShellMenu>
      ) : <p className="shell-switch-name shell-current-business">{activeBusiness.name}</p>}
      <nav className="shell-sidebar-nav" aria-label={copy.workspace}>
        {activeBusiness ? (
          <>
            {state.canEdit ? (
              <Link className="lh-button lh-button-primary lh-button-full shell-upload" data-nav-key={UPLOAD_ITEM.key} href={state.hrefFor(`/business/${activeBusiness.id}${UPLOAD_ITEM.href}`)} aria-current={state.businessPath === UPLOAD_ITEM.href ? "page" : undefined}>
                <NavIcon className="shell-nav-icon" name={UPLOAD_ITEM.icon} />{UPLOAD_ITEM.label[state.locale]}
              </Link>
            ) : null}
            {list(sections.filter((section) => section.id !== "settings"))}
            <div className="shell-sidebar-foot">{list(sections.filter((section) => section.id === "settings"))}</div>
          </>
        ) : <p className="shell-nav-hint">{copy.chooseBusinessHint}</p>}
      </nav>
    </div>
  );
}

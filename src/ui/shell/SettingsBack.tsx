import Link from "next/link";

import type { ShellState } from "./shell-context";

/** On the phone the settings are a list of rows, not tabs: each page goes back to the list, or to Advanced when it hangs from it, which it also does on the computer. */
export default function SettingsBack({ state }: { state: ShellState }) {
  const { activeBusiness, place, locale } = state;
  if (!activeBusiness || !place) return null;
  const deep = state.businessPath !== place.tab.href;
  const parent = deep ? place.tab : { href: "/settings", label: place.section.label };
  return <Link className={deep ? "lh-back settings-back settings-back-deep" : "lh-back settings-back"} href={state.hrefFor(`/business/${activeBusiness.id}${parent.href}`)}>{`‹ ${parent.label[locale]}`}</Link>;
}

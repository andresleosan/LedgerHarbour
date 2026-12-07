"use client";

import { useUiText } from "./use-ui-text";

/** Screen-reader text for a link that opens in a new tab. */
export function NewTabHint() {
  const { ui } = useUiText();
  return <span className="sr-only"> {ui.common.newTab}</span>;
}

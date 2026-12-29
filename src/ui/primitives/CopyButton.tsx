"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "./Button";
import { useToast } from "./Toast";
import { fillText } from "./use-capture-text";
import { useUiText } from "./use-ui-text";

export interface CopyButtonProps { text: string; /** «Tax», for «Copy Tax». */ what: string; /** The visible word, «Copy» without it. */ label?: string }

/** Copies a value and says so on the button itself for two seconds. */
export function CopyButton({ text, what, label }: CopyButtonProps) {
  const { ui } = useUiText();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      toast.show({ message: ui.common.copyFailed, tone: "info" });
      return;
    }
    clearTimeout(timer.current);
    setCopied(true);
    timer.current = setTimeout(() => setCopied(false), 2000);
  };

  return (
    <>
      <Button variant="secondary" aria-label={label ? undefined : fillText(ui.common.copyWhat, { what })} onClick={() => void copy()}>{copied ? ui.common.copied : label ?? ui.common.copy}</Button>
      <span className="sr-only" role="status">{copied ? ui.common.copied : ""}</span>
    </>
  );
}

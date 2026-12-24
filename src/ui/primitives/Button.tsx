"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

import { NewTabHint } from "./NewTabHint";

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> {
  variant?: "primary" | "secondary" | "danger" | "quiet"; // default "secondary"
  busy?: boolean;          // sets aria-busy and disabled; the label stays visible
  busyLabel?: string;      // replaces the label while busy, for example "Saving…"
  icon?: ReactNode;        // optional 20 px icon before the label
  iconOnly?: boolean;      // square 44 px; requires aria-label
  fullWidth?: boolean;
}
export interface ButtonLinkProps {
  href: string; variant?: ButtonProps["variant"]; children: ReactNode; fullWidth?: boolean;
  /** A file download: renders a plain <a>, never next/link. */
  download?: boolean | string;
  target?: string;
  rel?: string;
  "aria-label"?: string;
  /** An address outside the app: opens in a new tab, safely, and says so to screen readers. */
  external?: boolean;
}

function classes(variant: NonNullable<ButtonProps["variant"]>, fullWidth: boolean | undefined, iconOnly?: boolean): string {
  return ["lh-button", `lh-button-${variant}`, fullWidth ? "lh-button-full" : "", iconOnly ? "lh-button-icon-only" : ""].filter(Boolean).join(" ");
}

export function Button({ variant = "secondary", busy = false, busyLabel, icon, iconOnly = false, fullWidth, type = "button", disabled, children, ...rest }: ButtonProps) {
  if (iconOnly && process.env.NODE_ENV !== "production" && !rest["aria-label"]) {
    throw new Error("Button with iconOnly needs an aria-label.");
  }
  const button = useRef<HTMLButtonElement>(null);
  const hadFocus = useRef(false);
  const wasBusy = useRef(false);
  // Read before the button is disabled: afterwards the browser has already taken the focus away.
  if (busy && !wasBusy.current) hadFocus.current = button.current !== null && document.activeElement === button.current;
  wasBusy.current = busy;
  // A disabled button loses the focus to the page: once done, whoever was on it by keyboard is on it again, unless the
  // focus went somewhere on purpose (a wrong field, a dialog).
  useEffect(() => {
    if (busy || !hadFocus.current) return;
    hadFocus.current = false;
    if (document.activeElement === null || document.activeElement === document.body) button.current?.focus({ preventScroll: true });
  }, [busy]);
  return (
    <button {...rest} ref={button} type={type} className={classes(variant, fullWidth, iconOnly)} disabled={disabled || busy} aria-busy={busy ? true : undefined}>
      {icon ? <span className="lh-button-icon" aria-hidden="true">{icon}</span> : null}
      {iconOnly ? null : busy && busyLabel ? busyLabel : children}
    </button>
  );
}

/** A plain <a> is used for downloads, /api/ routes and external addresses: next/link would try to navigate to them as pages. */
function isPlainLink(href: string, download: ButtonLinkProps["download"]): boolean {
  return download !== undefined && download !== false || href.startsWith("/api/") || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//");
}

export function ButtonLink({ href, variant = "secondary", children, fullWidth, download, target, rel, "aria-label": ariaLabel, external }: ButtonLinkProps) {
  const className = classes(variant, fullWidth);
  if (external) {
    return <a className={className} href={href} target="_blank" rel="noopener noreferrer" aria-label={ariaLabel}>{children}<NewTabHint /></a>;
  }
  if (isPlainLink(href, download)) {
    const safeRel = rel ?? (target === "_blank" ? "noopener noreferrer" : undefined);
    return <a className={className} href={href} download={download} target={target} rel={safeRel} aria-label={ariaLabel}>{children}</a>;
  }
  return <Link href={href} className={className} target={target} rel={rel} aria-label={ariaLabel}>{children}</Link>;
}

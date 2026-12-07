import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> {
  variant?: "primary" | "secondary" | "danger" | "quiet"; // default "secondary"
  busy?: boolean;          // sets aria-busy and disabled; the label stays visible
  busyLabel?: string;      // replaces the label while busy, for example "Saving…"
  icon?: ReactNode;        // optional 20 px icon before the label
  iconOnly?: boolean;      // square 44 px; requires aria-label
  fullWidth?: boolean;
}
export interface ButtonLinkProps { href: string; variant?: ButtonProps["variant"]; children: ReactNode; fullWidth?: boolean; }

function classes(variant: NonNullable<ButtonProps["variant"]>, fullWidth: boolean | undefined, iconOnly?: boolean): string {
  return ["lh-button", `lh-button-${variant}`, fullWidth ? "lh-button-full" : "", iconOnly ? "lh-button-icon-only" : ""].filter(Boolean).join(" ");
}

export function Button({ variant = "secondary", busy = false, busyLabel, icon, iconOnly = false, fullWidth, type = "button", disabled, children, ...rest }: ButtonProps) {
  if (iconOnly && process.env.NODE_ENV !== "production" && !rest["aria-label"]) {
    throw new Error("Button with iconOnly needs an aria-label.");
  }
  return (
    <button {...rest} type={type} className={classes(variant, fullWidth, iconOnly)} disabled={disabled || busy} aria-busy={busy ? true : undefined}>
      {icon ? <span className="lh-button-icon" aria-hidden="true">{icon}</span> : null}
      {iconOnly ? null : busy && busyLabel ? busyLabel : children}
    </button>
  );
}

export function ButtonLink({ href, variant = "secondary", children, fullWidth }: ButtonLinkProps) {
  return <Link href={href} className={classes(variant, fullWidth)}>{children}</Link>;
}

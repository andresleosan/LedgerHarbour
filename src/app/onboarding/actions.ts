"use server";

import { redirect } from "next/navigation";

import { resolveLocale } from "@/i18n/locale";
import { clearCurrentIdentity } from "@/modules/auth/session";
import { loginRedirectTarget } from "@/ui/shell/safe-next";

export async function signOutAction(): Promise<never> {
  await clearCurrentIdentity();
  redirect("/login");
}

/** The shape of an invitation token (base64url). Anything else is not carried to the sign-in page. */
const invitationToken = /^[A-Za-z0-9_-]{20,200}$/;

/**
 * Signs out and comes back to the same invitation, to accept it with another address. It takes the token and never an
 * address to return to: the only place it can lead to is the invitation page.
 */
export async function signOutToInvitationAction(token: string, locale: string): Promise<never> {
  await clearCurrentIdentity();
  const valid = typeof token === "string" && invitationToken.test(token);
  const target = loginRedirectTarget(valid ? `/invitations/accept?token=${encodeURIComponent(token)}` : null);
  redirect(`${target}${target.includes("?") ? "&" : "?"}locale=${resolveLocale(locale)}`);
}

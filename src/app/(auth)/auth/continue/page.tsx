import { redirect } from "next/navigation";

import { resolveLocale, withLocale } from "../../../../i18n/locale";
import { getCurrentIdentity } from "../../../../modules/auth/session";
import { resolvePostLoginDestination, type HomeDestination } from "../../../../modules/auth/post-login-destination";
import { resolveNextPath } from "../../../../modules/auth/post-login-next";
import { getPersistenceContext } from "../../../../modules/persistence/repository-factory";

export const dynamic = "force-dynamic";

export type PostLoginDestination = "/admin" | HomeDestination | "/login";
export type PostLoginSearchParams = Record<string, string | string[] | undefined>;

function buildPostLoginRedirect(
  destination: PostLoginDestination,
  rawSearchParams: PostLoginSearchParams,
): string {
  const currentSearchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(rawSearchParams)) {
    // `next` is only useful on the way to the login page; it is never copied onto a destination.
    if (key === "next" && destination !== "/login") continue;
    if (Array.isArray(value)) {
      for (const item of value) currentSearchParams.append(key, item);
    } else if (value !== undefined) {
      currentSearchParams.set(key, value);
    }
  }

  return withLocale(destination, currentSearchParams, resolveLocale(currentSearchParams.get("locale")));
}

interface PostLoginContinuationPageProps {
  searchParams: Promise<PostLoginSearchParams>;
}

async function PostLoginContinuationPage({ searchParams }: PostLoginContinuationPageProps) {
  const rawSearchParams = await searchParams;

  const identity = await getCurrentIdentity();
  if (!identity) console.info("auth continue", "no session");
  if (!identity) redirect(buildPostLoginRedirect("/login", rawSearchParams));

  // A valid `next` (the invitation page) wins over the usual destination.
  const next = resolveNextPath(rawSearchParams.next);
  if (next) {
    const target = new URL(next, "http://local");
    target.searchParams.set("locale", resolveLocale(typeof rawSearchParams.locale === "string" ? rawSearchParams.locale : null));
    console.info("auth continue", "session", "next");
    redirect(`${target.pathname}${target.search}`);
  }

  const persistence = getPersistenceContext();
  const destination = await resolvePostLoginDestination(identity, {
    tenancyRepository: persistence.tenancyRepository,
    platformRepository: persistence.platformRepository,
  });
  console.info("auth continue", "session", destination);
  redirect(buildPostLoginRedirect(destination, rawSearchParams));
}

export default Object.assign(PostLoginContinuationPage, { buildPostLoginRedirect });

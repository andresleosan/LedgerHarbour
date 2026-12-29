import { getCurrentIdentity } from "@/modules/auth/session";
import PlatformAdminPanel from "@/ui/platform/PlatformAdminPanel";
import { parseInitialStatus } from "@/ui/platform/admin-sections";
import { loadPlatformSummary } from "../admin-data";

export default async function PlatformAdministratorsPage({ searchParams }: { searchParams?: Promise<{ locale?: string; status?: string }> }) {
  const identity = await getCurrentIdentity();
  if (!identity) return null;
  const summary = await loadPlatformSummary(identity);
  const query = await searchParams;
  const locale = query?.locale === "es" ? "es" : "en";
  const initialStatus = parseInitialStatus("administrators", query?.status);
  return <PlatformAdminPanel key={`${locale}-${initialStatus}`} summary={summary} locale={locale} section="administrators" currentEmail={identity.email} initialStatus={initialStatus} />;
}

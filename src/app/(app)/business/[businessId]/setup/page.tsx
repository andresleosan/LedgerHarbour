import { redirect } from "next/navigation";

import { resolveLocale } from "@/i18n/locale";
import { readTaxDates } from "@/modules/filings/load-tax-dates";
import { getPersistenceContext } from "@/modules/persistence/repository-factory";
import { currentActorId } from "@/modules/profile/route-support";
import { getSetupState, type SetupState } from "@/modules/profile/service";
import { penceRuleAt } from "@/modules/rules";
import type { BusinessId } from "@/modules/tenancy/types";

import { viewerCanEdit } from "../_money/viewer-access";
import { SetupClient } from "./SetupClient";
import { SetupDone } from "./SetupDone";

/** LH-094: "Set up your business". Only for someone who can answer, and only until it is done; then the calendar has the dates. Saving ends on `?done=1`. */
export default async function SetupPage({ params, searchParams }: { params: Promise<{ businessId: string }>; searchParams: Promise<{ locale?: string; done?: string }> }) {
  const { businessId } = await params;
  const query = await searchParams;
  const locale = resolveLocale(query.locale);
  const actor = await currentActorId();
  if (!actor) redirect("/login");
  let state: SetupState | null = null;
  try {
    state = await getSetupState(businessId as BusinessId, actor);
  } catch {
    // Not a member, or the business is not open: Home explains which.
  }
  if (!state) redirect(`/business/${businessId}?locale=${locale}`);
  const canEdit = await viewerCanEdit(businessId);
  if (state.done && canEdit && query.done === "1") {
    const [answer, accounts] = await Promise.all([readTaxDates(businessId), getPersistenceContext().moneyRepository.listAccounts(businessId as BusinessId)]);
    return <SetupDone businessId={businessId} answer={answer} hasAccounts={accounts.length > 0} />;
  }
  if (state.done || !canEdit) redirect(`/business/${businessId}/calendar?locale=${locale}`);
  const today = new Date().toISOString().slice(0, 10);
  return <SetupClient businessId={businessId} today={today} answered={state.answered} gstLimitPence={await penceRuleAt("gst.registration_threshold", today)} />;
}

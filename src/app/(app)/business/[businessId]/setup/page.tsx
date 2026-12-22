import { redirect } from "next/navigation";

import { resolveLocale } from "@/i18n/locale";
import { currentActorId } from "@/modules/profile/route-support";
import { getSetupState, type SetupState } from "@/modules/profile/service";
import { penceRuleAt } from "@/modules/rules";
import type { BusinessId } from "@/modules/tenancy/types";

import { viewerCanEdit } from "../_money/viewer-access";
import { SetupClient } from "./SetupClient";

/** LH-094: "Set up your business". Only for someone who can answer, and only until it is done; then the calendar has the dates. */
export default async function SetupPage({ params, searchParams }: { params: Promise<{ businessId: string }>; searchParams: Promise<{ locale?: string }> }) {
  const { businessId } = await params;
  const locale = resolveLocale((await searchParams).locale);
  const actor = await currentActorId();
  if (!actor) redirect("/login");
  let state: SetupState | null = null;
  try {
    state = await getSetupState(businessId as BusinessId, actor);
  } catch {
    // Not a member, or the business is not open: Home explains which.
  }
  if (!state) redirect(`/business/${businessId}?locale=${locale}`);
  if (state.done || !(await viewerCanEdit(businessId))) redirect(`/business/${businessId}/calendar?locale=${locale}`);
  const today = new Date().toISOString().slice(0, 10);
  return <SetupClient businessId={businessId} today={today} answered={state.answered} gstLimitPence={await penceRuleAt("gst.registration_threshold", today)} />;
}

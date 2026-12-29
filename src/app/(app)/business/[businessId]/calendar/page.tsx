import { readOnce } from "@/db/read-once";
import { readTaxDates, type TaxDatesAnswer } from "@/modules/filings/load-tax-dates";
import { profileDependencies } from "@/modules/profile/dependencies";
import { thresholdWarnings, type WatchWarning } from "@/modules/profile/watch";
import type { BusinessId } from "@/modules/tenancy/types";

import CalendarClient from "./CalendarClient";

async function readCalendar(businessId: string): Promise<{ answer: TaxDatesAnswer; warnings: WatchWarning[] }> {
  const answer = await readTaxDates(businessId);
  // Only for who may read this business: the warnings carry its sales.
  if (answer.state !== "ready") return { answer, warnings: [] };
  try {
    return { answer, warnings: await thresholdWarnings(businessId as BusinessId, answer.dates.today, profileDependencies()) };
  } catch {
    return { answer: { state: "failed" }, warnings: [] };
  }
}

export default async function CalendarPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  return <CalendarClient businessId={businessId} {...await readOnce(() => readCalendar(businessId))} />;
}

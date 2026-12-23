// Type-only imports: the invoice and statement services read this rule, and must not pull the persistence context in.
import type { ProfileRepository, StoredFact } from "../profile/repository";
import type { BusinessId } from "../tenancy/types";

/**
 * LH-082 (AUT-4): whether a reading by the local reader that passed every automatic check enters the books without waiting
 * for a person. A setting of each business, kept as a dated fact of its profile like the reader's privacy: "on" unless the
 * business turned it off (the owner asked to review less). Anything doubtful still waits for the person; every automatic
 * entry is audited with `by: "reader"` and can be undone.
 */
export const READER_AUTO_ACCEPT_KEY = "reader_auto_accept";
export const AUTO_ACCEPT_MODES = ["off", "on"] as const;
export type AutoAcceptMode = (typeof AUTO_ACCEPT_MODES)[number];

/** What the audit of an automatic entry carries, so the activity log can tell it from a person's. */
export const AUTO_ACCEPT_AUDIT = { by: "reader" } as const;

/** The business's choice in force on `date`: its latest fact on or before then; "on" when it never chose. An unknown value counts as "off". */
export function chosenAutoAccept(facts: readonly Pick<StoredFact, "key" | "value" | "effectiveFrom" | "createdAt">[], date: string): AutoAcceptMode {
  const latest = facts
    .filter((fact) => fact.key === READER_AUTO_ACCEPT_KEY && fact.effectiveFrom <= date)
    .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom) || a.createdAt.localeCompare(b.createdAt))
    .at(-1);
  return latest === undefined || latest.value === "on" ? "on" : "off";
}

/** Whether this business lets passed readings in by themselves today; false when the facts cannot be read (its "off" might be among them). */
export async function businessAutoAccepts(
  businessId: string,
  repository: Pick<ProfileRepository, "listFacts"> | null | undefined,
  today: string = new Date().toISOString().slice(0, 10),
): Promise<boolean> {
  if (!repository) return false;
  try {
    return chosenAutoAccept(await repository.listFacts(businessId as BusinessId), today) === "on";
  } catch {
    return false;
  }
}

// The setting's screen and route: ./auto-accept-setting.ts.

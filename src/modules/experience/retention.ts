import { ruleAt } from "../rules";
import { EXPERIENCE_ERROR_CODES, ExperienceError } from "./errors";

/** CTL-4: how many years the app keeps every record and document, from the rule register and not from a constant. */
export async function retentionYears(date: string): Promise<number> {
  return Number((await ruleAt("records.app_years", date)).value);
}

/** The first day a record created on `createdAt` may be purged, under the rule in force on `asOf`. A 29 February start lands on 1 March. */
export async function retainedUntil(createdAt: string, asOf: string): Promise<string> {
  const years = await retentionYears(asOf);
  const start = new Date(createdAt);
  const end = new Date(Date.UTC(start.getUTCFullYear() + years, start.getUTCMonth(), start.getUTCDate()));
  return end.toISOString().slice(0, 10);
}

export async function isUnderRetention(createdAt: string, today: string): Promise<boolean> {
  return today < (await retainedUntil(createdAt, today));
}

/** The guard any purge must call first. Nothing in the app purges today; this is the one place that would decide. */
export async function assertMayPurge(createdAt: string, today: string): Promise<void> {
  if (await isUnderRetention(createdAt, today)) throw new ExperienceError(EXPERIENCE_ERROR_CODES.RETENTION_ACTIVE);
}

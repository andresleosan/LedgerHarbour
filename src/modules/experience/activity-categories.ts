/** The kinds of event the activity screen shows. Pure, so the page can import it in the browser. */
export const ACTIVITY_CATEGORIES = ["posting", "approval", "lock", "unlock", "rule", "profile", "export", "other"] as const;
export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number];

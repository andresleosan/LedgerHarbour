import type { GstBlocker } from "@/modules/gst/checks";

export interface GstPending {
  key: GstBlocker["key"];
  /** Every blocker this one step settles, the shown one first. */
  blockers: GstBlocker[];
}

/** The things left to do before the return: blockers settled on the same screen (lines with no category) are one thing, not two. */
export function pendingSteps(blockers: readonly GstBlocker[]): GstPending[] {
  const steps: GstPending[] = [];
  const place = (key: GstBlocker["key"]) => (key === "tray_not_empty" ? "uncoded_lines" : key);
  for (const blocker of blockers) {
    const same = steps.find((step) => place(step.key) === place(blocker.key));
    if (same) same.blockers.push(blocker);
    else steps.push({ key: blocker.key, blockers: [blocker] });
  }
  return steps;
}

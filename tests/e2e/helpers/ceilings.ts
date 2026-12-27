/**
 * Test and hook ceilings for the browser suite, in a handful of steps. Playwright's own default (playwright.config.ts)
 * is 90 s, and most tests need no more. A test or a beforeAll hook that is known to run longer sets one of these.
 *
 * Source (2026-12-08): the GitHub CI log has only dots, so every test and hook was timed locally, one group at a time
 * on a cold dev server, and compared with the group times of CI run 48064170949. This machine was slower than the
 * runners: local/CI was 1.5 to 2.35 per group (3.05 and 1.09 for the two groups the hang and the retry distorted).
 * A ceiling is 1.4 times the slowest local time of the test or hook, rounded up to the next step: twice the CI time
 * if CI is as fast as the fastest ratio above, about 2.8 times it at a typical ratio of 2. A test that needs more than
 * a step here is slow: fix the test or the app rather than raising these.
 *
 * CI has its own figure, from the times the list reporter printed in CI run 48168632095 (2026-12-08): no ceiling there
 * is over twice the slowest CI time of its test or hook, so a test stuck in CI fails in a few minutes. See upTo().
 */
export const ceiling = {
  s120: 120_000,
  s150: 150_000,
  s180: 180_000,
  s240: 240_000,
  s300: 300_000,
  s360: 360_000,
} as const;

/**
 * The ceiling for this run: `here` on this machine, `inCi` in CI. `inCi` is the largest step no more than twice the
 * slowest CI time of the test or hook; where twice that time is under the default in CI, it is the default:
 * 180 s since 2026-12-27, when a runner half as fast as usual took a test that passed the day before over 90 s three times.
 */
export function upTo(here: number, inCi = 180_000): number {
  return process.env.CI ? Math.max(inCi, 180_000) : here;
}

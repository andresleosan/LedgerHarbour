/**
 * Standard categories (a business without a workbook) sit at or above this position. A workbook heading's position is
 * a sheet column, at most 16,384, so the two never meet and an import never rewrites or retires a standard category.
 * Kept apart from heading-service so screens can read it without pulling in server code.
 */
export const STANDARD_HEADING_POSITION = 100_000;

export function isStandardHeading(heading: { position: number }): boolean {
  return heading.position >= STANDARD_HEADING_POSITION;
}

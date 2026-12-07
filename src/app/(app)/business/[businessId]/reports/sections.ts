import type { ViewRow } from "@/modules/reports/view";

export interface ReportSection { title: string | null; rows: ViewRow[] }

/**
 * A report view is a flat list of rows with "heading" rows in it. Each heading starts a section and becomes its
 * title; rows before the first heading form one untitled section. No section holds a heading row.
 */
export function splitSections(rows: ViewRow[]): ReportSection[] {
  const sections: ReportSection[] = [];
  for (const row of rows) {
    if (row.kind === "heading") {
      sections.push({ title: row.label, rows: [] });
      continue;
    }
    if (sections.length === 0) sections.push({ title: null, rows: [] });
    sections[sections.length - 1].rows.push(row);
  }
  return sections;
}

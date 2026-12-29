import { Fragment, type ReactNode } from "react";

export interface Column<Row> {
  key: string;
  header: string;                         // also the label shown in card mode
  cell: (row: Row) => ReactNode;
  align?: "start" | "end";                // "end" for amounts; adds tabular-nums
  primary?: boolean;                      // exactly one column: the card's title
  hideLabelInCard?: boolean;
  nowrap?: boolean;                       // dates: never broken in two lines; "end" amounts never are
  hideOnPhone?: boolean | ((row: Row) => boolean); // left out of the phone layout, always or for the rows that say so
  lead?: boolean;                         // compact only: the value beside the title; without one, the last amount column
}
export interface DataTableProps<Row> {
  caption: string;                        // visible above the table, or sr-only with captionHidden
  captionHidden?: boolean;
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  actions?: (row: Row) => ReactNode;      // Buttons or ButtonLinks, last column / card footer
  empty: ReactNode;                       // an EmptyState, rendered instead of the table when rows is empty
  footer?: ReactNode;                     // optional totals row content
  rowTestId?: (row: Row) => string;       // data-testid of the row, for tests that look a row up by name
  actionsHeader?: string;                 // accessible name of the actions column (hidden); default ""
  compact?: boolean;                      // on a phone each row is two lines: title and amount, then the rest in grey
  detail?: (row: Row) => ReactNode;       // what opens under a row (a form), in a row of its own; null when it is closed
}

/**
 * One DOM for both layouts: a real table whose roles are explicit so the semantics survive the display change.
 * At 640 px and wider it is a table inside a box that scrolls on its own; under 640 px every row is a card, or two lines
 * with `compact`.
 */
export function DataTable<Row>({ caption, captionHidden, columns, rows, rowKey, actions, empty, footer, actionsHeader = "", rowTestId, compact, detail }: DataTableProps<Row>) {
  if (rows.length === 0) return <>{empty}</>;
  const span = columns.length + (actions ? 1 : 0);
  const lead = !compact ? undefined : (columns.find((column) => column.lead) ?? columns.filter((column) => column.align === "end").pop())?.key;
  return (
    <div className="lh-table-wrap" role="region" aria-label={caption} tabIndex={0}>
      <table className={compact ? "lh-table lh-table-compact" : "lh-table"} role="table">
        <caption className={captionHidden ? "sr-only" : undefined}>{caption}</caption>
        <thead role="rowgroup">
          <tr role="row">
            {columns.map((column) => <th key={column.key} role="columnheader" scope="col" className={column.align === "end" ? "lh-align-end" : undefined}>{column.header}</th>)}
            {actions ? <th role="columnheader" scope="col" className="lh-align-end"><span className="sr-only">{actionsHeader}</span></th> : null}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row) => {
            const opened = detail?.(row);
            return (
              <Fragment key={rowKey(row)}>
                <tr role="row" data-testid={rowTestId?.(row)}>
                  {columns.map((column) => (
                    <td key={column.key} role="cell" className={[column.align === "end" ? "lh-align-end" : "", column.primary ? "lh-table-primary" : "", column.hideLabelInCard ? "lh-table-nolabel" : "", column.key === lead ? "lh-table-lead" : "", column.nowrap ? "lh-nowrap" : "", (typeof column.hideOnPhone === "function" ? column.hideOnPhone(row) : column.hideOnPhone) ? "lh-phone-hidden" : ""].filter(Boolean).join(" ") || undefined}>
                      <span className="lh-table-label" aria-hidden="true">{column.header}</span>
                      <span>{column.cell(row)}</span>
                    </td>
                  ))}
                  {actions ? <td role="cell" className="lh-table-actions lh-align-end"><span className="lh-table-label" aria-hidden="true" />{actions(row)}</td> : null}
                </tr>
                {opened ? <tr role="row" className="lh-table-detail"><td role="cell" colSpan={span}>{opened}</td></tr> : null}
              </Fragment>
            );
          })}
        </tbody>
        {footer ? <tfoot role="rowgroup"><tr role="row"><td role="cell" colSpan={span}>{footer}</td></tr></tfoot> : null}
      </table>
    </div>
  );
}

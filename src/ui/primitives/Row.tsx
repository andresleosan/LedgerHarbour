"use client";

import Link from "next/link";
import { useId, useState, type ReactNode } from "react";

import { RowChevron } from "@/ui/RowChevron";

export interface RowsProps { children: ReactNode; label?: string; labelledBy?: string }
export interface RowProps {
  title: ReactNode;            // what it is: the link or the button of the whole line
  detail?: ReactNode;          // grey: a date, when it is due, a category
  badge?: ReactNode;           // a <Badge>, only for what is out of the ordinary
  amount?: ReactNode;          // already through formatMoney
  // What pressing the line does: ONE of the three, or none
  href?: string;               // goes to another page
  onSelect?(): void;           // opens something on top (a viewer, a sheet)
  children?: ReactNode;        // opens underneath
  action?: ReactNode;          // a button or <RowMore>; with it no arrow is drawn
  below?: ReactNode;           // always in sight under the line: an error, a question, a form
  open?: boolean;              // only when the page decides whether it is open
  onToggle?(open: boolean): void;
  id?: string;                 // both go on the <li>
  testId?: string;
}

/** A list with one line per thing. Its columns line up between rows. */
export function Rows({ children, label, labelledBy }: RowsProps) {
  return <div className="lh-rows-box"><ul className="lh-rows" aria-label={label} aria-labelledby={labelledBy}>{children}</ul></div>;
}

/** One thing: what it is, a grey line, its amount, and one way on. The whole line is the link or the button. */
export function Row({ title, detail, badge, amount, href, onSelect, children, action, below, open, onToggle, id, testId }: RowProps) {
  const panelId = useId();
  const [own, setOwn] = useState(false);
  const folds = !href && !onSelect && Boolean(children);
  const shown = open ?? own;
  const toggle = () => { setOwn(!shown); onToggle?.(!shown); };
  return (
    <li className="lh-row" id={id} data-testid={testId}>
      <div className="lh-row-head">
        {href ? <Link className="lh-row-title" href={href}>{title}</Link>
          : onSelect || folds ? <button type="button" className="lh-row-title" onClick={onSelect ?? toggle} aria-expanded={folds ? shown : undefined} aria-controls={folds ? panelId : undefined}>{title}</button>
          : <span className="lh-row-title">{title}</span>}
        {detail ? <span className="lh-row-detail">{detail}</span> : null}
        {badge ? <span className="lh-row-badge">{badge}</span> : null}
        {amount ? <span className="lh-row-amount">{amount}</span> : null}
        {action ? <div className="lh-row-end">{action}</div>
          : href || onSelect ? <span className="lh-row-end"><RowChevron /></span>
          : folds ? <span className="lh-row-end"><RowChevron className="lh-row-chevron-down" /></span> : null}
      </div>
      {below ? <div className="lh-row-below">{below}</div> : null}
      {folds ? <div className="lh-row-panel" id={panelId} hidden={!shown}>{shown ? children : null}</div> : null}
    </li>
  );
}

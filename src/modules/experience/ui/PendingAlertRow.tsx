"use client";

import type { SupportedLocale } from "../../../i18n/config";
import { formatMonth } from "../../../ui/format";
import { Row } from "../../../ui/primitives/Row";
import type { PendingAlert } from "../pending";
import { t } from "../text";
import { localeHref, longDate } from "./format";
import { obligationTitle } from "./period-label";
import { inboxItemText } from "./server-text";

const PAY_RUN = /^payroll-run-(\d{4}-(?:0[1-9]|1[0-2]))$/;

/** The name of an obligation without its period: "Declaración de GST". */
const groupName = (kind: string, locale: SupportedLocale) => obligationTitle(kind, "", locale);

function titleOf({ item, count, deadline }: PendingAlert, locale: SupportedLocale): string {
  if (count > 1) {
    if (item.kind === "sales_invoice_overdue") return t(locale, "inbox.unpaidGroup", { count });
    return t(locale, "inbox.lateGroup", { name: groupName(deadline?.kind ?? item.kind, locale), count });
  }
  if (deadline) return obligationTitle(deadline.kind, deadline.periodKey, locale);
  const month = item.kind === "payroll_run_due" ? PAY_RUN.exec(item.id)?.[1] : undefined;
  return month ? t(locale, "inbox.payRun", { month: formatMonth(month, locale) }) : inboxItemText(item, locale).title;
}

/** EXP-1: one notice in one row: what it is, when, and where to deal with it. A notice with no date says why instead. */
export function PendingAlertRow({ alert, locale, joinedOn = null }: { alert: PendingAlert; locale: SupportedLocale; /** The day the business came in: what was due before is not called overdue. */ joinedOn?: string | null }) {
  const { item, count } = alert;
  const due = item.dueDate;
  // A customer owes it to the business: never in the red of what the owner has left undone.
  const sale = item.kind === "sales_invoice_overdue";
  const late = alert.overdue && !sale && !(joinedOn !== null && due !== null && due < joinedOn);
  const detail = due === null || (sale && count === 1) ? inboxItemText(item, locale).why : (
    <>
      {late ? <><strong className="lh-late">{t(locale, "inbox.late")}</strong> </> : null}
      <span>{t(locale, count > 1 ? "inbox.oldestDue" : alert.overdue ? "inbox.wasDue" : "inbox.due", { date: longDate(due, locale) })}</span>
    </>
  );
  // A group of GST returns leads to the current quarter; its oldest one, to the quarter that is late.
  return <Row testId="inbox-item" title={titleOf(alert, locale)} detail={detail} href={localeHref(item.kind === "gst_return" ? item.href : alert.href, locale)} />;
}

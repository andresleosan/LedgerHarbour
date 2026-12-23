"use client";

import { useId, useState } from "react";

import type { SupportedLocale } from "../../../i18n/config";
import { Badge } from "../../../ui/primitives/Badge";
import { Button, ButtonLink } from "../../../ui/primitives/Button";
import type { PendingAlert } from "../pending";
import { t } from "../text";
import { localeHref, longDate } from "./format";
import styles from "./home.module.css";
import { obligationTitle } from "./period-label";
import { inboxItemText } from "./server-text";

/** Kinds whose "why" only repeats the date the row already shows. */
const WHY_IS_THE_DATE: ReadonlySet<string> = new Set(["deadline", "gst_return", "gst_interim_payment"]);

/** The name of an obligation without its period: "Declaración de GST". */
const groupName = (kind: string, locale: SupportedLocale) => obligationTitle(kind, "", locale);

function titleOf(alert: PendingAlert, locale: SupportedLocale): string {
  if (alert.count > 1) {
    if (alert.item.kind === "sales_invoice_overdue") return t(locale, "inbox.unpaidGroup", { count: alert.count });
    return t(locale, "inbox.lateGroup", { name: groupName(alert.deadline?.kind ?? alert.item.kind, locale), count: alert.count });
  }
  return alert.deadline ? obligationTitle(alert.deadline.kind, alert.deadline.periodKey, locale) : inboxItemText(alert.item, locale).title;
}

/** EXP-1: one notice in one row: what it is, when, and where to deal with it. The reasons open on demand. */
export function PendingAlertRow({ alert, locale }: { alert: PendingAlert; locale: SupportedLocale }) {
  const [open, setOpen] = useState(false);
  const whyId = useId();
  const title = titleOf(alert, locale);
  const { why, ifSkipped } = inboxItemText(alert.item, locale);
  const reasons = alert.count > 1 || WHY_IS_THE_DATE.has(alert.item.kind) ? ifSkipped : `${why} ${ifSkipped}`;
  const due = alert.item.dueDate;
  return (
    <li className={styles.taskRow} data-testid="inbox-item" data-item={alert.id} data-overdue={alert.overdue || undefined}>
      <div className={styles.taskText}>
        <h3 className={styles.taskTitle}>{title}</h3>
        {due ? (
          <p className={styles.taskMeta}>
            {alert.overdue ? <Badge tone="negative">{t(locale, "inbox.late")}</Badge> : null}
            <span>{t(locale, alert.count > 1 ? "inbox.oldestDue" : alert.overdue ? "inbox.wasDue" : "inbox.due", { date: longDate(due, locale) })}</span>
          </p>
        ) : null}
      </div>
      <div className={styles.taskActions}>
        <Button variant="quiet" aria-expanded={open} aria-controls={whyId} onClick={() => setOpen((value) => !value)}>{t(locale, "inbox.why")}<span className="sr-only">: {title}</span></Button>
        <ButtonLink href={localeHref(alert.href, locale)}>{t(locale, "inbox.open")}<span className="sr-only">: {title}</span></ButtonLink>
      </div>
      <p className={styles.taskWhy} id={whyId} hidden={!open}>{reasons}</p>
    </li>
  );
}

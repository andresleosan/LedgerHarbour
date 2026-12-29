"use client";

import type { SupportedLocale } from "../../../i18n/config";
import { Row, Rows } from "../../../ui/primitives/Row";
import { taxDateHref, type TaxDate, type TaxDates } from "../../filings/tax-dates";
import { MarkDone, taxDateAmount, taxDateDetail } from "../../filings/ui/TaxDateRows";
import { localeHref } from "./format";
import { obligationTitle } from "./period-label";

/** What is overdue, each with its way out in the same place: the row prepares it, the button says it is sent or paid. */
export function OverdueRows({ rows, dates, businessId, label, locale }: { rows: TaxDate[]; dates: TaxDates; businessId: string; label: string; locale: SupportedLocale }) {
  return (
    <Rows label={label}>
      {rows.map((row) => {
        const detail = taxDateDetail(row, dates.today, locale);
        return (
          <Row key={row.id} testId="overdue-date" title={obligationTitle(row.kind, row.periodKey, locale)} href={localeHref(taxDateHref(row, businessId), locale)}
            detail={<span className={detail.late ? "lh-late" : undefined}>{detail.text}</span>}
            amount={taxDateAmount(row)}
            below={dates.canEdit ? <MarkDone row={row} dates={dates} businessId={businessId} /> : undefined} />
        );
      })}
    </Rows>
  );
}

"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";

import { messages } from "@/i18n/config";
import { withLocale } from "@/i18n/locale";
import { parsePounds } from "@/modules/accounting/money";
import { ExplainLink } from "@/modules/experience/ui/ExplainLink";
import { humanizeServerText } from "@/modules/experience/ui/server-text";
import type { GstReturnView } from "@/modules/gst/gst-service";
import type { GstAdjustment } from "@/modules/gst/repository";
import { formatDate, formatDateRange, formatDateTime, formatMoney } from "@/ui/format";
import { AmountInput, Badge, Button, ButtonLink, DataTable, ErrorState, Field, focusFirstInvalid, LoadingState, Notice, PageHeader, Select, TextInput, useConfirm, useToast } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import type { ViewerAccess } from "../sales/access-rules";
import { fill, todayIso } from "../sales/money-format";

import styles from "./gst.module.css";

type Period = { from: string; to: string };
type FieldErrors = Partial<Record<"from" | "to" | "description" | "amount", string>>;

const BOXES = [1, 2, 3, 4, 5, 6, 7, 8] as const;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const plural = (forms: { one: string; other: string }, count: number) => count === 1 ? forms.one : forms.other;

// The period of the same length before (-1) or after (+1) this one, by whole calendar months.
function shiftPeriod(period: Period, direction: -1 | 1): Period {
  const [fromYear, fromMonth] = period.from.split("-").map(Number);
  const [toYear, toMonth] = period.to.split("-").map(Number);
  const months = toYear * 12 + toMonth - (fromYear * 12 + fromMonth) + 1;
  const start = fromYear * 12 + (fromMonth - 1) + direction * months;
  const end = start + months - 1;
  const iso = (index: number, day: number) => `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const lastDay = new Date(Date.UTC(Math.floor(end / 12), (end % 12) + 1, 0)).getUTCDate();
  return { from: iso(start, 1), to: iso(end, lastDay) };
}

export default function GstClient({ businessId, access }: { businessId: string; access: ViewerAccess }) {
  const { locale, searchParams } = useUrlLocale();
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const confirm = useConfirm();
  const copy = messages[locale].gst;
  const api = `/api/businesses/${businessId}/gst`;
  const periodHintId = useId();

  // The period in the address is the period on screen: a reload and a shared link keep it.
  const urlFrom = searchParams.get("from");
  const urlTo = searchParams.get("to");
  const urlPeriod: Period | undefined = urlFrom && urlTo && ISO_DAY.test(urlFrom) && ISO_DAY.test(urlTo) ? { from: urlFrom, to: urlTo } : undefined;

  const [data, setData] = useState<GstReturnView | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadedAt, setLoadedAt] = useState<string | null>(null);
  // A 403 on a write: the person may still read the page, but the writing controls go away.
  const [writeForbidden, setWriteForbidden] = useState(false);
  const [originalFrom, setOriginalFrom] = useState("");
  const [originalTo, setOriginalTo] = useState("");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [box, setBox] = useState<"6" | "7">("6");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formVersion, setFormVersion] = useState(0);
  const [saving, setSaving] = useState(false);
  // One key per correction the person is entering: a double click or a retry sends the same key, so the server records it once.
  const [clientKey, setClientKey] = useState(() => crypto.randomUUID());
  const [formError, setFormError] = useState("");
  const [markingId, setMarkingId] = useState("");
  const [markError, setMarkError] = useState("");
  const latest = useRef(0);

  const canEdit = access.canEdit && !writeForbidden;

  const load = async (period?: Period) => {
    const mine = ++latest.current;
    setLoading(true);
    setLoadError(false);
    try {
      const query = period ? `?from=${encodeURIComponent(period.from)}&to=${encodeURIComponent(period.to)}` : "";
      const response = await fetch(`${api}/returns${query}`);
      if (mine !== latest.current) return;
      if (response.status === 403) { setForbidden(true); return; }
      if (response.status === 404) { setNotFound(true); return; }
      if (!response.ok) throw new Error();
      const view = await response.json() as GstReturnView;
      if (mine !== latest.current) return;
      setData(view);
      setLoadedAt(new Date().toJSON());
    } catch {
      if (mine === latest.current) setLoadError(true);
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  };

  useEffect(() => { void load(urlPeriod); }, [businessId, urlPeriod?.from, urlPeriod?.to]);

  const date = (iso: string) => formatDate(iso, locale);
  const goTo = (target: Period) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("from", target.from);
    params.set("to", target.to);
    router.replace(withLocale(pathname, params, locale), { scroll: false });
  };
  // Links to other pages carry the language only, so from and to do not travel with them.
  const pageHref = (path: string) => withLocale(`/business/${businessId}${path}`, "", locale);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const check = copy.corrections.form.validation;
    const next: FieldErrors = {};
    if (!originalFrom) next.from = check.from;
    if (!originalTo) next.to = check.to;
    else if (originalFrom && originalTo < originalFrom) next.to = check.order;
    else if (originalTo >= todayIso()) next.to = check.notOver;
    if (description.trim() === "") next.description = check.description;
    let gstEffectPence = 0;
    try {
      gstEffectPence = parsePounds(amount.trim());
    } catch {
      gstEffectPence = 0;
    }
    if (amount.trim() === "" || gstEffectPence === 0) next.amount = copy.corrections.form.invalidAmount;
    setFormError("");
    setErrors(next);
    if (Object.keys(next).length > 0) {
      setTimeout(() => focusFirstInvalid(form), 0);
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(`${api}/corrections`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientKey, originalFrom, originalTo, description: description.trim(), gstEffectPence, box: Number(box), date: todayIso() }),
      });
      if (response.status === 403) { setWriteForbidden(true); return; }
      if (!response.ok) { setFormError(copy.corrections.form.saveError); return; }
      const saved = await response.json() as GstAdjustment;
      toast.show({ message: saved.route === "current_return" ? copy.corrections.form.savedCarried : copy.corrections.form.savedWaiting });
      setClientKey(crypto.randomUUID());
      setOriginalFrom("");
      setOriginalTo("");
      setDescription("");
      setAmount("");
      setFormVersion((version) => version + 1);
      await load(data?.period);
    } catch {
      setFormError(copy.corrections.form.saveError);
    } finally {
      setSaving(false);
    }
  };

  const markReported = async (id: string) => {
    const reportedOn = todayIso();
    const agreed = await confirm({
      title: fill(copy.corrections.confirmReportedTitle, { date: date(reportedOn) }),
      body: copy.corrections.confirmReported,
      confirmLabel: copy.corrections.markReported,
      cancelLabel: copy.corrections.notYet,
      tone: "default",
    });
    if (!agreed) return;
    setMarkingId(id);
    setMarkError("");
    try {
      const response = await fetch(`${api}/corrections/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reportedOn }),
      });
      if (response.status === 403) { setWriteForbidden(true); return; }
      if (!response.ok) { setMarkError(id); return; }
      toast.show({ message: copy.corrections.reportedSaved });
      await load(data?.period);
    } catch {
      setMarkError(id);
    } finally {
      setMarkingId("");
    }
  };

  const renderPeriod = (current: GstReturnView, owe: ReactNode) => {
    const ended = current.period.to < todayIso();
    const blockers = current.checks.blockers.length;
    return (
      <section className={`lh-card ${styles.card}`} aria-labelledby="gst-period-title">
        <h2 id="gst-period-title">{copy.period.title}</h2>
        <div className={styles.periodNav}>
          <Button disabled={loading} onClick={() => goTo(shiftPeriod(current.period, -1))}>{copy.period.previous}</Button>
          <p className={styles.range}>{formatDateRange(current.period.from, current.period.to, locale)}</p>
          <Button disabled={loading || !ended} onClick={() => goTo(shiftPeriod(current.period, 1))}>{copy.period.next}</Button>
        </div>
        {!ended && <p className={styles.muted}>{copy.period.nextNotEnded}</p>}
        {!current.registered ? (
          <Notice tone="info" title={copy.notRegisteredTitle}>{copy.notRegisteredBody}</Notice>
        ) : (
          <>
            {current.dueDate !== null && <p>{fill(copy.period.due, { date: date(current.dueDate) })}</p>}
            {current.dueDate === null && current.annualDates === null && <p className={styles.muted}>{copy.period.noDue}</p>}
            {owe}
            <div className={styles.readiness}>
              {current.checks.canApprove
                ? <Badge tone="positive">{copy.review.ready}</Badge>
                : <Badge tone="warning">{fill(plural(copy.period.notReady, blockers), { count: blockers })}</Badge>}
              <ButtonLink variant="quiet" href="#gst-review-title">{current.checks.canApprove ? copy.period.seeChecks : copy.period.seeWhy}</ButtonLink>
            </div>
          </>
        )}
        <div className={styles.updated}>
          <p className={styles.muted}>{loadedAt ? fill(copy.loadedAt, { time: formatDateTime(loadedAt, locale) }) : ""}</p>
          <Button variant="quiet" busy={loading} busyLabel={copy.common.working} onClick={() => void load(current.period)}>{copy.refresh}</Button>
        </div>
      </section>
    );
  };

  const renderReview = (current: GstReturnView) => {
    const { checks } = current;
    const warnings = [...new Set([...current.return.warnings, ...checks.warnings])];
    const fix: Record<string, { href: string; label: string } | undefined> = {
      uncoded_lines: { href: pageHref("/movements/review"), label: copy.review.fixTray },
      tray_not_empty: { href: pageHref("/movements/review"), label: copy.review.fixTray },
      bank_not_reconciled: { href: pageHref("/bank"), label: copy.review.fixBank },
    };
    return (
      <section className={`lh-card ${styles.card}`} aria-labelledby="gst-review-title">
        <h2 id="gst-review-title">{copy.review.title}</h2>
        <p className={styles.verdict}>{checks.canApprove ? copy.review.ready : copy.review.notReady}</p>
        <p className={styles.muted}>{checks.canApprove ? copy.review.readyHint : copy.review.notReadyHint}</p>
        {checks.blockers.length > 0 && (
          <ul className={styles.list}>
            {checks.blockers.map((blocker) => {
              const link = fix[blocker.key];
              return (
                <li className={styles.blocker} key={blocker.key}>
                  <div>
                    <p>{copy.review.blockers[blocker.key]}</p>
                    {blocker.key !== "uncoded_lines" && blocker.detail && <p className={styles.muted}>{humanizeServerText(locale === "es" ? blocker.es : blocker.detail, locale)}</p>}
                  </div>
                  {link && <div className={styles.blockerAction}><ButtonLink href={link.href}>{link.label}</ButtonLink></div>}
                </li>
              );
            })}
          </ul>
        )}
        {warnings.length > 0 && (
          <>
            <h3>{copy.review.warningsTitle}</h3>
            <ul className={styles.warnings}>{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
          </>
        )}
      </section>
    );
  };

  const renderBoxes = (current: GstReturnView) => {
    const entries = (number: (typeof BOXES)[number]) => {
      if (number === 3) return copy.boxes.derived3;
      if (number === 8) return copy.boxes.derived8;
      const count = current.return.lines[number]?.length ?? 0;
      return fill(plural(copy.boxes.entries, count), { count });
    };
    const emphasis = (number: number, content: ReactNode) => number === 8 ? <strong>{content}</strong> : content;
    return (
      <section className={`lh-card ${styles.card}`} aria-labelledby="gst-boxes-title">
        <h2 id="gst-boxes-title">{copy.boxes.title}</h2>
        <p className={styles.muted}>{copy.boxes.intro}</p>
        <DataTable
          caption={copy.boxes.caption}
          captionHidden
          rows={[...BOXES]}
          rowKey={(number) => String(number)}
          empty={null}
          columns={[
            { key: "box", header: copy.boxes.columns.box, cell: (number) => emphasis(number, number) },
            { key: "what", header: copy.boxes.columns.what, primary: true, cell: (number) => emphasis(number, copy.boxes.labels[String(number) as keyof typeof copy.boxes.labels]) },
            {
              key: "amount", header: copy.boxes.columns.amount, align: "end",
              cell: (number) => (
                <span className={styles.figure}>
                  <span>{emphasis(number, formatMoney(current.return.boxes[number - 1]))}</span>
                  <span className={styles.explain}><ExplainLink businessId={businessId} figureKey={`gst.box.${number}`} locale={locale} /></span>
                </span>
              ),
            },
            { key: "entries", header: copy.boxes.columns.entries, cell: (number) => entries(number) },
          ]}
        />
      </section>
    );
  };

  const renderCompare = (current: GstReturnView) => {
    const previous = current.checks.previousBoxes;
    if (previous === null) return null;
    const change = (pence: number) => `${pence > 0 ? "+" : ""}${formatMoney(pence)}`;
    return (
      <section className={`lh-card ${styles.card}`} aria-labelledby="gst-compare-title">
        <h2 id="gst-compare-title">{copy.compare.title}</h2>
        <DataTable
          caption={copy.compare.caption}
          captionHidden
          rows={[...BOXES]}
          rowKey={(number) => String(number)}
          empty={null}
          columns={[
            { key: "what", header: copy.compare.columns.box, primary: true, cell: (number) => `${number}. ${copy.boxes.short[String(number) as keyof typeof copy.boxes.short]}` },
            { key: "current", header: copy.compare.columns.current, align: "end", cell: (number) => formatMoney(current.return.boxes[number - 1]) },
            { key: "previous", header: copy.compare.columns.previous, align: "end", cell: (number) => formatMoney(previous[number - 1]) },
            { key: "change", header: copy.compare.columns.change, align: "end", cell: (number) => change(current.return.boxes[number - 1] - previous[number - 1]) },
          ]}
        />
      </section>
    );
  };

  const renderScheme = (current: GstReturnView) => {
    const { annualDates, partialExemption } = current;
    if (!annualDates && partialExemption.passes) return null;
    return (
      <>
        {annualDates && (
          <section className={`lh-card ${styles.card}`} aria-labelledby="gst-annual-title">
            <h2 id="gst-annual-title">{copy.scheme.annualTitle}</h2>
            <p className={styles.muted}>{copy.scheme.annualIntro}</p>
            <ul className={styles.warnings}>
              <li>{fill(copy.scheme.returnDue, { date: date(annualDates.returnDue) })}</li>
              <li>{fill(copy.scheme.interimDue, { date: date(annualDates.interimPaymentDue) })}</li>
            </ul>
          </section>
        )}
        {!partialExemption.passes && (
          <section className={`lh-card ${styles.card}`} aria-labelledby="gst-unsupported-title">
            <h2 id="gst-unsupported-title">{copy.scheme.notSupportedTitle}</h2>
            {partialExemption.notSupportedReason && <p>{partialExemption.notSupportedReason}</p>}
            {partialExemption.offerHandoffPack && (
              <>
                <p className={styles.muted}>{copy.scheme.handoff}</p>
                <div className="lh-actions"><ButtonLink href={pageHref("/filings")}>{copy.scheme.handoffLink}</ButtonLink></div>
              </>
            )}
          </section>
        )}
      </>
    );
  };

  const renderCorrection = (item: GstAdjustment) => {
    const effect = fill(item.gstEffectPence >= 0 ? copy.corrections.more : copy.corrections.less, { amount: formatMoney(Math.abs(item.gstEffectPence)) });
    const waiting = item.route === "revenue_jersey" && item.reportedOn === null;
    return (
      <li className={`lh-inset ${styles.correction}`} key={item.id}>
        <p><strong>{item.description}</strong></p>
        <p className={styles.muted}>{fill(copy.corrections.period, { start: date(item.originalPeriodFrom), end: date(item.originalPeriodTo) })}</p>
        <p>{effect}{item.box !== null && <>, {fill(copy.corrections.box, { box: item.box })}</>}</p>
        <p className={styles.muted}>
          {item.route === "current_return"
            ? (item.carriedPeriodFrom && item.carriedPeriodTo ? fill(copy.corrections.carriedIn, { start: date(item.carriedPeriodFrom), end: date(item.carriedPeriodTo) }) : copy.corrections.carried)
            : item.reportedOn !== null ? fill(copy.corrections.reportedOn, { date: date(item.reportedOn) }) : copy.corrections.waiting}
        </p>
        {markError === item.id && <Notice tone="error">{copy.corrections.reportError}</Notice>}
        {waiting && canEdit && (
          <div className="lh-actions">
            <Button busy={markingId === item.id} busyLabel={copy.corrections.marking} disabled={markingId !== ""} onClick={() => void markReported(item.id)}>{copy.corrections.markReported}</Button>
          </div>
        )}
      </li>
    );
  };

  const renderForm = () => (
    <>
      <h3 id="gst-correction-form-title">{copy.corrections.form.title}</h3>
      <form className={styles.form} noValidate aria-labelledby="gst-correction-form-title" onSubmit={(event) => void submit(event)}>
        <fieldset className={styles.fieldset} disabled={saving}>
          <div className={styles.dates}>
            <Field label={copy.corrections.form.originalFrom} error={errors.from}>
              {(control) => <TextInput {...control} type="date" max={todayIso()} aria-describedby={[control["aria-describedby"], periodHintId].filter(Boolean).join(" ")} value={originalFrom} onChange={(event) => setOriginalFrom(event.target.value)} />}
            </Field>
            <Field label={copy.corrections.form.originalTo} error={errors.to}>
              {(control) => <TextInput {...control} type="date" max={todayIso()} aria-describedby={[control["aria-describedby"], periodHintId].filter(Boolean).join(" ")} value={originalTo} onChange={(event) => setOriginalTo(event.target.value)} />}
            </Field>
          </div>
          <p className={`${styles.muted}`} id={periodHintId}>{copy.corrections.form.periodHint}</p>
          <Field label={copy.corrections.form.description} hint={copy.corrections.form.descriptionHint} error={errors.description}>
            {(control) => <TextInput {...control} type="text" maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} />}
          </Field>
          <Field label={copy.corrections.form.box}>
            {(control) => (
              <Select {...control} value={box} onChange={(event) => setBox(event.target.value as "6" | "7")}>
                <option value="6">{copy.corrections.form.box6}</option>
                <option value="7">{copy.corrections.form.box7}</option>
              </Select>
            )}
          </Field>
          <Field label={copy.corrections.form.amount} hint={copy.corrections.form.amountHint} error={errors.amount}>
            {(control) => (
              <>
                <p className={styles.signLegend}>{copy.corrections.form.signLegend}</p>
                <AmountInput
                  {...control}
                  key={formVersion}
                  signed
                  signLabels={{ positive: copy.corrections.form.signMore, negative: copy.corrections.form.signLess }}
                  value={amount}
                  onValueChange={setAmount}
                />
              </>
            )}
          </Field>
          {formError && <Notice tone="error">{formError}</Notice>}
          <div className="lh-actions">
            <Button variant="primary" type="submit" busy={saving} busyLabel={copy.corrections.form.saving}>{copy.corrections.form.submit}</Button>
          </div>
        </fieldset>
      </form>
    </>
  );

  const renderCorrections = (current: GstReturnView) => (
    <section className={`lh-card ${styles.card}`} aria-labelledby="gst-corrections-title">
      <h2 id="gst-corrections-title">{copy.corrections.title}</h2>
      <p className={styles.muted}>{copy.corrections.hint}</p>
      {current.corrections.length === 0 ? <p className={styles.muted}>{copy.corrections.empty}</p> : <ul className={styles.list}>{current.corrections.map(renderCorrection)}</ul>}
      {writeForbidden && <Notice tone="info">{copy.readOnly}</Notice>}
      {canEdit && renderForm()}
    </section>
  );

  const renderContent = (current: GstReturnView) => {
    const { settlement } = current;
    const owe = (
      <p className={styles.owe}>
        {fill(copy.settlement[settlement.kind], { amount: formatMoney(settlement.amountPence) })}
        <span className={styles.explain}><ExplainLink businessId={businessId} figureKey="gst.settlement" locale={locale} /></span>
      </p>
    );
    return (
      <div className={styles.stack} aria-busy={loading}>
        {renderPeriod(current, owe)}
        {current.registered ? (
          <>
            {renderReview(current)}
            {renderBoxes(current)}
            {renderCompare(current)}
          </>
        ) : (
          <details className="lh-disclosure">
            <summary>{copy.showFigures}</summary>
            <div className={styles.stack}>
              {owe}
              {renderReview(current)}
              {renderBoxes(current)}
              {renderCompare(current)}
            </div>
          </details>
        )}
        {renderScheme(current)}
        {renderCorrections(current)}
      </div>
    );
  };

  return (
    <div className={styles.page}>
      <PageHeader title={copy.title} description={copy.description} />
      {!access.canEdit && !forbidden && <Notice tone="info">{copy.readOnly}</Notice>}
      {forbidden && <Notice tone="info">{copy.forbidden}</Notice>}
      {notFound && <Notice tone="info">{copy.notFound}</Notice>}
      {loadError && <ErrorState title={copy.loadError} body={copy.loadErrorBody} retry={{ label: copy.retry, onClick: () => void load(data?.period ?? urlPeriod) }} />}
      {loading && !data && !forbidden && !notFound && !loadError && <LoadingState label={copy.loading} />}
      {!forbidden && !notFound && !loadError && data && renderContent(data)}
    </div>
  );
}

"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { messages } from "@/i18n/config";
import { withLocale } from "@/i18n/locale";
import { parsePounds } from "@/modules/accounting/money";
import { humanizeServerText } from "@/modules/experience/ui/server-text";
import type { GstReturnView } from "@/modules/gst/gst-service";
import type { GstAdjustment } from "@/modules/gst/repository";
import { formatDate, formatDateRange, formatMoney } from "@/ui/format";
import { AmountInput, Badge, Button, ButtonLink, DataTable, ErrorState, Field, focusFirstInvalid, LoadingState, Notice, PageHeader, Select, TextInput, useConfirm, useSendKey, useToast } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import compact from "../calendar/compact.module.css";
import { Fold } from "../calendar/Fold";
import type { ViewerAccess } from "../sales/access-rules";
import { fill, todayIso } from "../sales/money-format";

import { pendingSteps } from "./blockers";
import { FigureLink } from "./FigureLink";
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
  /** The app has no rates for the dates of the address: nothing to try again, only another period to look at. */
  const [noRates, setNoRates] = useState(false);
  const [loading, setLoading] = useState(true);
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
  // A double click, a retry or a retry after a reload sends the same key, so the server records it once.
  const sendKey = useSendKey(`gst-correction:${businessId}`);
  const carryKeys = { 6: useSendKey(`gst-filed-change-6:${businessId}`), 7: useSendKey(`gst-filed-change-7:${businessId}`) };
  const [carrying, setCarrying] = useState(false);
  const [carryError, setCarryError] = useState("");
  const [formError, setFormError] = useState("");
  const [markingId, setMarkingId] = useState("");
  const [markError, setMarkError] = useState("");
  const latest = useRef(0);

  const canEdit = access.canEdit && !writeForbidden;

  const load = async (period?: Period) => {
    const mine = ++latest.current;
    setLoading(true);
    setLoadError(false);
    setNoRates(false);
    try {
      const query = period ? `?from=${encodeURIComponent(period.from)}&to=${encodeURIComponent(period.to)}` : "";
      const response = await fetch(`${api}/returns${query}`);
      if (mine !== latest.current) return;
      if (response.status === 403) { setForbidden(true); return; }
      if (response.status === 404) { setNotFound(true); return; }
      if (response.status === 422) { setNoRates(true); return; }
      if (!response.ok) throw new Error();
      const view = await response.json() as GstReturnView;
      if (mine !== latest.current) return;
      setData(view);
    } catch {
      if (mine === latest.current) setLoadError(true);
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  };

  useEffect(() => { void load(urlPeriod); }, [businessId, urlPeriod?.from, urlPeriod?.to]);

  const date = (iso: string) => formatDate(iso, locale);
  // The arrows are off while a period loads, which takes the keyboard off them: it goes back to the one that was pressed, or to the first button there is: a period with no rates has no arrows.
  const arrow = useRef<HTMLElement | null>(null);
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (loading || !arrow.current) return;
    if (document.activeElement === null || document.activeElement === document.body) (arrow.current.isConnected && !arrow.current.matches(":disabled") ? arrow.current : page.current?.querySelector<HTMLElement>("button:enabled"))?.focus({ preventScroll: true });
    arrow.current = null;
  }, [loading, data]);
  const goTo = (target: Period, pressed: HTMLElement) => {
    arrow.current = pressed;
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
      const body = { originalFrom, originalTo, description: description.trim(), gstEffectPence, box: Number(box), date: todayIso() };
      const response = await fetch(`${api}/corrections`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientKey: sendKey.of(body), ...body }),
      });
      if (response.status === 403) { setWriteForbidden(true); return; }
      if (!response.ok) { setFormError(copy.corrections.form.saveError); return; }
      const saved = await response.json() as GstAdjustment;
      toast.show({ message: saved.route === "current_return" ? copy.corrections.form.savedCarried : copy.corrections.form.savedWaiting });
      sendKey.done();
      setOriginalFrom("");
      setOriginalTo("");
      setDescription("");
      setAmount("");
      setFormVersion((version) => version + 1);
      await load(data?.period);
    } catch {
      setFormError(messages[locale].ui.common.offline);
    } finally {
      setSaving(false);
    }
  };

  /** The proposed correction, as it is: the books have the GST already, so only the return is told. */
  const carry = async ({ period, corrections }: NonNullable<GstReturnView["filedChange"]>) => {
    setCarrying(true);
    setCarryError("");
    try {
      let waiting = false;
      for (const { box: changed, gstEffectPence } of corrections) {
        const body = { originalFrom: period.from, originalTo: period.to, description: copy.filedChange.reason, gstEffectPence, box: changed, date: todayIso(), counterAccount: "gst_control" };
        const response = await fetch(`${api}/corrections`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ clientKey: carryKeys[changed].of(body), ...body }) });
        if (response.status === 403) { setWriteForbidden(true); return; }
        if (!response.ok) { setCarryError(copy.corrections.reportError); return; }
        carryKeys[changed].done();
        waiting ||= (await response.json() as GstAdjustment).route === "revenue_jersey";
      }
      toast.show({ message: waiting ? copy.corrections.form.savedWaiting : copy.corrections.form.savedCarried });
    } catch {
      setCarryError(messages[locale].ui.common.offline);
    } finally {
      await load(data?.period);
      setCarrying(false);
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

  const chevron = (d: string) => <svg viewBox="0 0 24 24" focusable="false"><path d={d} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;

  const renderNav = (current: GstReturnView) => {
    const ended = current.period.to < todayIso();
    return (
      <div className={styles.periodNav}>
        <Button iconOnly aria-label={copy.period.previous} disabled={loading} icon={chevron("M15 6l-6 6 6 6")} onClick={(event) => goTo(shiftPeriod(current.period, -1), event.currentTarget)} />
        <h2 className={styles.range} id="gst-period-title" aria-live="polite">{formatDateRange(current.period.from, current.period.to, locale)}</h2>
        <Button iconOnly aria-label={copy.period.next} aria-describedby={ended ? undefined : "gst-next-hint"} disabled={loading || !ended} icon={chevron("M9 6l6 6-6 6")} onClick={(event) => goTo(shiftPeriod(current.period, 1), event.currentTarget)} />
        {ended ? null : <span className="sr-only" id="gst-next-hint">{copy.period.nextNotEnded}</span>}
      </div>
    );
  };

  const renderOwe = (current: GstReturnView) => {
    const { settlement, dueDate, annualDates } = current;
    const [before, after = ""] = copy.settlement[settlement.kind].split("{amount}");
    return (
      <div className={styles.oweLine}>
        <p className={styles.owe}>{before}<FigureLink businessId={businessId} figureKey="gst.settlement" pence={settlement.amountPence} locale={locale} context={copy.boxes.short["8"]} />{after}</p>
        {annualDates
          ? <p className={compact.muted}>{fill(copy.scheme.returnDue, { date: date(annualDates.returnDue) })} {fill(copy.scheme.interimDue, { date: date(annualDates.interimPaymentDue) })}</p>
          : current.registered ? <p className={compact.muted}>{dueDate === null ? copy.period.noDue : fill(copy.period.due, { date: date(dueDate) })}{dueDate !== null && dueDate < todayIso() ? ` ${copy.period.late}` : ""}</p> : null}
        {current.return.unpaidReversalPence > 0 ? <p className={compact.muted}>{fill(copy.settlement.unpaidReversal, { amount: formatMoney(current.return.unpaidReversalPence) })}</p> : null}
      </div>
    );
  };

  /** One state, and under it only what is left to do, each thing once with its button. */
  const renderReview = (current: GstReturnView) => {
    const { checks } = current;
    const pending = pendingSteps(checks.blockers);
    const warnings = [...new Set([...current.return.warnings, ...checks.warnings])];
    const fix: Record<string, { href: string; label: string } | undefined> = {
      uncoded_lines: { href: pageHref("/movements/review"), label: copy.review.fixTray },
      tray_not_empty: { href: pageHref("/movements/review"), label: copy.review.fixTray },
      bank_not_reconciled: { href: pageHref("/bank"), label: copy.review.fixBank },
      bank_not_reviewed: { href: pageHref("/bank"), label: copy.review.fixBank },
      bank_balances_missing: { href: pageHref("/bank"), label: copy.review.fixBank },
    };
    return (
      <div className={compact.tight}>
        <p>{pending.length === 0
          ? <Badge tone={checks.empty ? "neutral" : "positive"}>{checks.empty ? copy.review.empty : copy.review.ready}</Badge>
          : <Badge tone="warning">{fill(plural(copy.review.pending, pending.length), { count: pending.length })}</Badge>}</p>
        {pending.length > 0 ? (
          <ul className={compact.rows}>
            {pending.map((step) => {
              const link = fix[step.key];
              // The sentence of the uncategorised lines is the row's own text: it has nothing more to say.
              const details = step.blockers.filter((blocker) => blocker.key !== "uncoded_lines" && blocker.detail);
              return (
                <li className={compact.row} key={step.key}>
                  <div className={compact.main}>
                    <p className={compact.name}>{copy.review.blockers[step.key]}</p>
                    {details.map((blocker) => <p className={compact.muted} key={blocker.key}>{humanizeServerText(locale === "es" ? blocker.es : blocker.detail, locale)}</p>)}
                  </div>
                  {link && <div className={compact.side}><ButtonLink href={link.href}>{link.label}</ButtonLink></div>}
                </li>
              );
            })}
          </ul>
        ) : (
          <div className={compact.row}>
            <p className={compact.main}>{checks.empty ? copy.review.emptyHint : copy.review.readyHint}</p>
            <div className={compact.side}><ButtonLink variant={checks.empty ? "secondary" : "primary"} href={pageHref("/filings")}>{copy.review.prepare}</ButtonLink></div>
          </div>
        )}
        {warnings.length > 0 && (
          <details className="lh-disclosure">
            <summary>{fill(copy.review.warningsTitle, { count: warnings.length })}</summary>
            <ul className={styles.warnings}>{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
          </details>
        )}
      </div>
    );
  };

  const renderBoxes = (current: GstReturnView) => {
    const behind = (number: (typeof BOXES)[number]) => {
      if (number === 3) return null;
      if (number === 8) return copy.boxes.derived8;
      const count = current.return.lines[number]?.length ?? 0;
      return count === 0 ? null : fill(plural(copy.boxes.entries, count), { count });
    };
    return (
      <section className={compact.tight} aria-labelledby="gst-boxes-title">
        <h2 className={compact.title} id="gst-boxes-title">{copy.boxes.title}</h2>
        <p className={compact.muted}>{copy.boxes.intro}</p>
        <div className={`${compact.table} ${compact.pairs}`}>
          <DataTable
            caption={copy.boxes.caption}
            captionHidden
            rows={[...BOXES]}
            rowKey={(number) => String(number)}
            empty={null}
            columns={[
              {
                key: "what", header: copy.boxes.columns.what, primary: true,
                cell: (number) => <span className={styles.box}><span className={number === 8 ? compact.strong : undefined}>{number}. {copy.boxes.labels[String(number) as keyof typeof copy.boxes.labels]}</span>{behind(number) ? <span className={compact.muted}>{behind(number)}</span> : null}</span>,
              },
              {
                key: "amount", header: copy.boxes.columns.amount, align: "end",
                cell: (number) => <span className={number === 8 ? compact.strong : undefined}><FigureLink businessId={businessId} figureKey={`gst.box.${number}`} pence={current.return.boxes[number - 1]} locale={locale} context={fill(copy.corrections.box, { box: number })} /></span>,
              },
            ]}
          />
        </div>
      </section>
    );
  };

  const renderCompare = (current: GstReturnView) => {
    const previous = current.checks.previousBoxes;
    if (previous === null) return null;
    const change = (pence: number) => `${pence > 0 ? "+" : ""}${formatMoney(pence)}`;
    const difference = current.return.boxes[7] - previous[7];
    return (
      <Fold id="gst-compare" title={copy.compare.title} side={change(difference)}>
        <div className={`${compact.table} ${compact.plain}`}>
          <DataTable
            compact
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
        </div>
      </Fold>
    );
  };

  const renderUnsupported = ({ partialExemption }: GstReturnView) => (partialExemption.passes ? null : (
    <Notice tone="warning" title={copy.scheme.notSupportedTitle} action={partialExemption.offerHandoffPack ? <ButtonLink href={pageHref("/year")}>{copy.scheme.handoffLink}</ButtonLink> : undefined}>
      {partialExemption.notSupportedReason && <p className={styles.noticeText}>{partialExemption.notSupportedReason}</p>}
      {partialExemption.offerHandoffPack && <p className={styles.noticeText}>{copy.scheme.handoff}</p>}
    </Notice>
  ));

  const renderCorrection = (item: GstAdjustment) => {
    const effect = fill(item.gstEffectPence >= 0 ? copy.corrections.more : copy.corrections.less, { amount: formatMoney(Math.abs(item.gstEffectPence)) });
    const waiting = item.route === "revenue_jersey" && item.reportedOn === null;
    return (
      <li className={styles.correction} key={item.id}>
        <p><strong>{item.description}</strong></p>
        <p className={compact.muted}>{fill(copy.corrections.period, { start: date(item.originalPeriodFrom), end: date(item.originalPeriodTo) })}</p>
        <p>{effect}{item.box !== null && <>, {fill(copy.corrections.box, { box: item.box })}</>}</p>
        <p className={compact.muted}>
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
    <details className="lh-disclosure">
      <summary><h3 className={compact.subtitle} id="gst-correction-form-title">{copy.corrections.form.title}</h3></summary>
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
          <p className={compact.muted} id={periodHintId}>{copy.corrections.form.periodHint}</p>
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
    </details>
  );

  const renderCorrections = (current: GstReturnView) => {
    const waiting = current.corrections.filter((item) => item.route === "revenue_jersey" && item.reportedOn === null).length;
    return (
      <Fold
        id="gst-corrections"
        title={copy.corrections.title}
        side={waiting > 0 ? <Badge tone="warning">{copy.corrections.waiting}</Badge> : current.corrections.length > 0 ? current.corrections.length : copy.corrections.none}
      >
        <p className={compact.muted}>{copy.corrections.hint}</p>
        {current.corrections.length > 0 && <ul className={compact.rows}>{current.corrections.map(renderCorrection)}</ul>}
        {canEdit && renderForm()}
      </Fold>
    );
  };

  const renderFiledChange = ({ filedChange }: GstReturnView) => (filedChange && (
    <Notice tone="warning" title={copy.filedChange.title} action={canEdit ? <Button busy={carrying} busyLabel={copy.common.working} onClick={() => void carry(filedChange)}>{copy.filedChange.carry}</Button> : undefined}>
      <p className={styles.noticeText}>{fill(filedChange.gstEffectPence < 0 ? copy.filedChange.less : copy.filedChange.more, { amount: formatMoney(Math.abs(filedChange.gstEffectPence)) })}</p>
      {carryError && <p className={styles.noticeText} role="alert">{carryError}</p>}
    </Notice>
  ));

  const renderWithoutGst = ({ withoutGst }: GstReturnView) => (withoutGst.length === 0 ? null : (
    <Notice tone="warning" title={fill(copy.withoutGst.title, { count: withoutGst.length })}>
      <p className={styles.noticeText}>{copy.withoutGst.body}</p>
      <ul className={styles.warnings}>{withoutGst.slice(0, 5).map((entry) => <li key={entry.entryId}>{date(entry.date)} · {entry.name}</li>)}{withoutGst.length > 5 ? <li>…</li> : null}</ul>
    </Notice>
  ));

  const renderContent = (current: GstReturnView) => (
    <div className={compact.stack} aria-busy={loading}>
      <section className={`lh-card ${compact.stack}`} aria-labelledby="gst-period-title">
        {renderNav(current)}
        {renderFiledChange(current)}
        {renderWithoutGst(current)}
        {current.registered
          ? <>{renderOwe(current)}{renderReview(current)}</>
          : <Notice tone="info" title={copy.notRegisteredTitle}>{copy.notRegisteredBody}</Notice>}
      </section>
      {renderUnsupported(current)}
      {writeForbidden && access.canEdit && <Notice tone="info">{copy.readOnly}</Notice>}
      {current.registered ? renderBoxes(current) : null}
      <div className={`lh-card ${compact.folds}`}>
        {current.registered ? null : <Fold id="gst-books" title={copy.showFigures}>{renderOwe(current)}{renderReview(current)}{renderBoxes(current)}</Fold>}
        {renderCompare(current)}
        {renderCorrections(current)}
      </div>
    </div>
  );

  return (
    <div className={compact.page} ref={page}>
      <PageHeader title={copy.title} description={copy.description} />
      {!access.canEdit && !forbidden && <Notice tone="info">{copy.readOnly}</Notice>}
      {forbidden && <Notice tone="info">{copy.forbidden}</Notice>}
      {notFound && <Notice tone="info">{copy.notFound}</Notice>}
      {loadError && <ErrorState title={copy.loadError} body={copy.loadErrorBody} retry={{ label: copy.retry, onClick: () => void load(data?.period ?? urlPeriod) }} />}
      {noRates && urlPeriod && <Notice tone="info" title={formatDateRange(urlPeriod.from, urlPeriod.to, locale)} action={<Button onClick={(event) => goTo(shiftPeriod(urlPeriod, 1), event.currentTarget)}>{copy.period.next}</Button>}>{copy.noRates}</Notice>}
      {loading && !data && !forbidden && !notFound && !loadError && <LoadingState label={copy.loading} />}
      {!forbidden && !notFound && !loadError && !noRates && data && renderContent(data)}
    </div>
  );
}

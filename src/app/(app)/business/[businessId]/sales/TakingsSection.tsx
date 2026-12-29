"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { messages } from "@/i18n/config";
import { withLocale } from "@/i18n/locale";
import { sumPence } from "@/modules/accounting/money";
import type { AccountHeading } from "@/modules/accounting/heading-service";
import type { MoneyAccountWithOpening } from "@/modules/accounting/money-service";
import { formatMonth } from "@/ui/format";
import { addDays, AmountInput, Badge, Button, ButtonLink, DateQuick, DraftNote, ErrorState, Field, LoadingState, Notice, readDraft, Row, Rows, SegmentedChoice, Select, TextInput, useConfirm, useKeepDraft, useKeyedSave, useSendKey, useToast } from "@/ui/primitives";

import { keepLast, lastUsed } from "../_money/last-used";
import compact from "../calendar/compact.module.css";
import { dateText, fill, poundsText, todayIso, typedPence } from "./money-format";
import { callApi, errorText, focusInvalidSoon, useMounted, writer, type SectionProps, type Taking } from "./sales-api";
import styles from "./sales.module.css";

const METHODS = ["cash", "card", "transfer", "other"] as const;
const KINDS = ["sales", "service_charge", "tip", "deposit"] as const;
/** Anything but the day's sales by card and in cash: tips, a deposit, another way of paying. */
type Extra = { key: number; method: (typeof METHODS)[number]; kind: (typeof KINDS)[number]; amount: string; compulsory: "" | "yes" | "no"; passed: string; note: string };
type Errors = Record<string, string>;
type Draft = { date: string; card: string; cash: string; note: string; extra: Array<Omit<Extra, "key">> };
type Day = { date: string; items: Taking[] };
/** Days in the list before «Show more». */
const PAGE = 50;

/** The day is read as it is typed: the sales by card, in cash, any other sale, then tips and the rest. */
const rankOf = (taking: Taking) => (taking.kind !== "sales" ? 3 : taking.method === "card" ? 0 : taking.method === "cash" ? 1 : 2);
const usable = (heading: AccountHeading) => heading.group === "income" && heading.isActive && heading.blockedReason === null;

export function TakingsSection({ copy, locale, businessId, canEdit, onForbidden, owed }: SectionProps & { /** Some invoices are still to be paid: their money is not takings. */ owed: boolean }) {
  const text = copy.takings;
  const ui = messages[locale].ui;
  const days = messages[locale].capture.dates;
  const api = `/api/businesses/${businessId}`;
  const toast = useToast();
  const confirm = useConfirm();
  const formRef = useRef<HTMLFormElement>(null);
  const nextKey = useRef(1);
  const newExtra = (): Extra => ({ key: nextKey.current++, method: "card", kind: "tip", amount: "", compulsory: "", passed: "", note: "" });
  const [takings, setTakings] = useState<Taking[]>([]);
  const [accounts, setAccounts] = useState<MoneyAccountWithOpening[]>([]);
  const [headings, setHeadings] = useState<AccountHeading[]>([]);
  const [loaded, setLoaded] = useState(false);
  // With nothing recorded yet, or a list that did not load, the form is what the person came for. Decided once, so a save does not close it.
  const [startOpen, setStartOpen] = useState(false);
  const decided = useRef(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const draftKey = `sales-takings-day:${businessId}`;
  const [draft] = useState(() => readDraft<Draft>(draftKey));
  const [restored, setRestored] = useState(draft !== null);
  const [date, setDate] = useState(draft?.date ?? todayIso());
  const [card, setCard] = useState(draft?.card ?? "");
  const [cash, setCash] = useState(draft?.cash ?? "");
  const [note, setNote] = useState(draft?.note ?? "");
  const [noting, setNoting] = useState(Boolean(draft?.note));
  const [extra, setExtra] = useState<Extra[]>(() => draft?.extra.map((row) => ({ ...row, key: nextKey.current++ })) ?? []);
  /** The owner wants another account or category for the cash. */
  const [changing, setChanging] = useState(false);
  const [cashAccountId, setCashAccountId] = useState("");
  const [headingId, setHeadingId] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState<string | null>(null);
  // A double click, a retry or a retry after a reload sends the same key, so the server records them once.
  const sendKey = useSendKey(draftKey);
  const keyedSave = useKeyedSave(sendKey);
  const [visible, setVisible] = useState(PAGE);
  /** What stopped a cancellation, said beside the takings it is about. */
  const [listError, setListError] = useState<{ id: string; code: string | undefined } | null>(null);
  const mounted = useMounted();
  const write = writer(onForbidden);

  const cashAccounts = accounts.filter((account) => account.kind === "cash" && account.isActive);
  const incomeHeadings = headings.filter(usable);
  const hasCash = cash.trim() !== "" || extra.some((row) => row.method === "cash");
  const plainHref = (path: string) => withLocale(path, "", locale);
  const total = sumPence([card, cash, ...extra.map((row) => row.amount)].map((amount) => typedPence(amount) ?? 0));
  const sameDay = sumPence(takings.filter((taking) => taking.takingDate === date && !taking.voidedAt).map((taking) => taking.grossPence));

  /** `quiet`: a look after a failed save, whose own message is already on screen. */
  const load = async (quiet = false) => {
    const [list, accountList, headingList] = await Promise.all([
      callApi<Taking[]>(`${api}/sales/takings`),
      callApi<MoneyAccountWithOpening[]>(`${api}/money-accounts`),
      callApi<AccountHeading[]>(`${api}/headings`),
    ]);
    if (quiet && !list.ok) return;
    // The accounts and categories do not depend on the list, so a failed list never hides the form's choices.
    const cash = accountList.ok ? accountList.data.filter((account) => account.kind === "cash" && account.isActive) : [];
    const income = headingList.ok ? headingList.data.filter(usable) : [];
    setAccounts(accountList.ok ? accountList.data : []);
    setHeadings(headingList.ok ? headingList.data : []);
    setCashAccountId((current) => (cash.some((account) => account.id === current) ? current : cash.length === 1 ? cash[0].id : ""));
    setHeadingId((current) => (income.some((heading) => heading.id === current) ? current : income.length === 1 ? income[0].id : lastUsed(businessId, "takings", income)));
    if (list.ok) setTakings(list.data);
    if (!decided.current) setStartOpen(!list.ok || list.data.length === 0 || draft !== null);
    decided.current = true;
    setLoadFailed(!list.ok);
    setLoaded(true);
  };

  useEffect(() => { void load(); }, [businessId]);

  const patchExtra = (key: number, patch: Partial<Extra>) => setExtra((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  useKeepDraft(draftKey, card || cash || note.trim() || extra.some((row) => row.amount || row.note.trim() || row.passed.trim()) ? { date, card, cash, note, extra: extra.map(({ method, kind, amount, compulsory, passed, note: own }) => ({ method, kind, amount, compulsory, passed, note: own })) } satisfies Draft : null);
  const clear = () => {
    sendKey.restart();
    setCard(""); setCash(""); setNote(""); setNoting(false); setExtra([]); setChanging(false);
    setErrors({});
    setRestored(false);
  };

  /** An error goes as soon as what it asks for is being written. */
  const forget = (...names: string[]) => setErrors((current) => Object.fromEntries(Object.entries(current).filter(([name]) => !names.includes(name))));

  const validate = (): Errors => {
    const found: Errors = {};
    if (!date) found.date = text.validation.date;
    if (!card.trim() && !cash.trim() && extra.length === 0) found.card = text.validation.none;
    if (card.trim() && typedPence(card) === null) found.card = text.validation.amount;
    if (cash.trim() && typedPence(cash) === null) found.cash = text.validation.amount;
    extra.forEach((row) => {
      if (typedPence(row.amount) === null) found[`amount-${row.key}`] = text.validation.amount;
      if (row.kind === "service_charge") {
        if (!row.compulsory) found[`compulsory-${row.key}`] = text.validation.compulsory;
        if (!row.passed.trim()) found[`passed-${row.key}`] = text.validation.passed;
      }
    });
    if (hasCash && !cashAccountId) found.cashAccountId = text.validation.cashAccount;
    if (hasCash && !headingId) found.headingId = text.validation.cashHeading;
    return found;
  };

  const submit = async () => {
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) { focusInvalidSoon(formRef.current); return; }
    setBusy("save");
    const body = {
      date,
      ...(hasCash ? { cashAccountId, headingId } : {}),
      rows: [
        ...([["card", card], ["cash", cash]] as const).filter(([, amount]) => amount.trim()).map(([method, amount]) => ({ method, kind: "sales" as const, grossPence: typedPence(amount)!, ...(note.trim() ? { notes: note.trim() } : {}) })),
        ...extra.map((row) => {
          // With nothing by card or in cash, the note of the day goes with what there is.
          const own = row.note.trim() || (card.trim() || cash.trim() ? "" : note.trim());
          return {
            method: row.method,
            kind: row.kind,
            grossPence: typedPence(row.amount)!,
            ...(row.kind === "service_charge" ? { serviceChargeCompulsory: row.compulsory === "yes", serviceChargePassedToStaff: row.passed.trim() } : {}),
            ...(own ? { notes: own } : {}),
          };
        }),
      ],
    };
    const sent = await keyedSave(body, (keyed) => write<Taking[]>(`${api}/sales/takings`, keyed), (saved) => {
      const takings = saved as Taking[];
      return `${dateText(takings[0].takingDate, locale)}, ${poundsText(sumPence(takings.map((taking) => taking.grossPence)))}`;
    });
    if ("kept" in sent) { clear(); await load(); setBusy(null); return; }
    const { result } = sent;
    if (!result.ok) {
      setErrors({ form: errorText(result.code, copy) });
      // Without an answer it may have been saved: the list below says so.
      if (result.status === 0) void load(true);
    } else {
      if (hasCash) keepLast(businessId, "takings", headingId);
      sendKey.done();
      clear();
      toast.show({ message: fill(text.savedDetail, { date: dateText(date, locale), amount: poundsText(sumPence(body.rows.map((row) => row.grossPence))) }) });
      setListError(null);
      await load();
    }
    setBusy(null);
  };

  const cancelTaking = async (taking: Taking) => {
    const agreed = await confirm({
      title: fill(text.confirmCancelTitle, { date: dateText(taking.takingDate, locale), amount: poundsText(taking.grossPence) }),
      body: text.confirmCancel,
      confirmLabel: text.cancel,
      cancelLabel: copy.common.keep,
      tone: "danger",
    });
    if (!agreed) return;
    setBusy(taking.id);
    setListError(null);
    const result = await write(`${api}/sales/takings/${taking.id}/void`, {});
    if (result.ok) {
      toast.show({ message: text.cancelDone });
      await load();
    } else {
      setListError({ id: taking.id, code: result.code });
    }
    setBusy(null);
  };

  const byDay: Day[] = [];
  for (const taking of [...takings].sort((a, b) => b.takingDate.localeCompare(a.takingDate) || b.createdAt.localeCompare(a.createdAt))) {
    if (byDay.at(-1)?.date !== taking.takingDate) byDay.push({ date: taking.takingDate, items: [] });
    byDay.at(-1)!.items.push(taking);
  }
  const months: Array<{ month: string; days: Day[] }> = [];
  for (const day of byDay.slice(0, visible)) {
    const month = day.date.slice(0, 7);
    if (months.at(-1)?.month !== month) months.push({ month, days: [] });
    months.at(-1)!.days.push(day);
  }
  const live = (items: Taking[]) => items.filter((taking) => !taking.voidedAt);
  /** "Card £542.00 · Cash £186.50 · Tips £23.00": the sales by how they were paid, the rest by what it is. */
  const partsOf = (items: Taking[]) => {
    const parts = new Map<string, number>();
    for (const taking of live(items)) {
      const name = taking.kind === "sales" ? text.methods[taking.method] : text.kinds[taking.kind];
      parts.set(name, sumPence([parts.get(name) ?? 0, taking.grossPence]));
    }
    return [...parts].map(([name, pence]) => `${name} ${poundsText(pence)}`).join(" · ");
  };
  const cashKnown = cashAccountId !== "" && headingId !== "" && !changing && !errors.cashAccountId && !errors.headingId;
  const fieldError = (name: string) => ({ error: errors[name] ?? null });

  const renderPart = (taking: Taking) => {
    const label = fill(text.cancelFor, { method: text.methods[taking.method], kind: text.kinds[taking.kind], date: dateText(taking.takingDate, locale), amount: poundsText(taking.grossPence) });
    const words = [
      taking.gstPence !== 0 ? fill(text.gstIn, { amount: poundsText(taking.gstPence) }) : "",
      taking.kind === "service_charge" && taking.serviceChargeCompulsory !== null ? fill(text.serviceChargeLine, { compulsory: taking.serviceChargeCompulsory ? text.compulsory : text.optional, how: taking.serviceChargePassedToStaff ?? "" }) : "",
      taking.notes ?? "",
    ].filter(Boolean);
    const name = <>{text.methods[taking.method]} · {text.kinds[taking.kind]}</>;
    return (
      <li key={taking.id}>
        <p className={styles.partHead}>
          <span>{taking.voidedAt ? <s>{name}</s> : name}</span>
          <span>{taking.voidedAt ? <s>{poundsText(taking.grossPence)}</s> : poundsText(taking.grossPence)}</span>
        </p>
        {words.map((word, index) => <p className={compact.muted} key={index}>{word}</p>)}
        {taking.voidedAt ? <p className={compact.muted}>{text.cancelled}</p> : canEdit ? (
          <Button variant="quiet" disabled={busy !== null} onClick={() => void cancelTaking(taking)}>{text.cancel}<span className="sr-only"> {label}</span></Button>
        ) : null}
        {listError?.id === taking.id && (
          <Notice tone="error" action={listError.code === "TAKING_HAS_CASH_MOVEMENT" ? <ButtonLink variant="secondary" href={plainHref(`/business/${businessId}/movements`)}>{messages[locale].movements.title}</ButtonLink> : undefined}>{errorText(listError.code, copy)}</Notice>
        )}
      </li>
    );
  };

  let list;
  if (!loaded) list = <LoadingState label={copy.loading} />;
  else if (loadFailed) list = <ErrorState title={copy.loadError} body={copy.loadErrorBody} retry={{ label: copy.retry, onClick: () => void load() }} />;
  else {
    list = (
      <>
        {byDay.length === 0 && !canEdit ? <p className={compact.muted}>{text.emptyTitle}</p> : null}
        {months.map(({ month, days: own }) => (
          <div className={compact.stack} key={month}>
            <h3 className={styles.month} id={`takings-${month}`}>{formatMonth(month, locale)}</h3>
            <Rows labelledBy={`takings-${month}`}>
              {own.map(({ date: day, items }) => {
                const left = live(items);
                return (
                  <Row key={day} title={dateText(day, locale)} detail={partsOf([...items].sort((a, b) => rankOf(a) - rankOf(b))) || undefined}
                    amount={left.length > 0 ? poundsText(sumPence(left.map((taking) => taking.grossPence))) : undefined}
                    badge={left.length === 0 ? <Badge tone="neutral">{text.cancelled}</Badge> : undefined}>
                    <ul className={styles.parts}>{[...items].sort((a, b) => rankOf(a) - rankOf(b)).map(renderPart)}</ul>
                  </Row>
                );
              })}
            </Rows>
          </div>
        ))}
        {byDay.length > visible && (
          <div className={styles.moreRow}>
            <Button variant="secondary" onClick={() => setVisible((current) => current + PAGE)}>{ui.search.more}</Button>
            <p className={compact.muted}>{fill(ui.search.showing, { shown: visible, total: byDay.length })}</p>
          </div>
        )}
      </>
    );
  }

  return (
    <section className={styles.list} aria-labelledby="takings-title">
      <h2 className="sr-only" id="takings-title">{text.title}</h2>
      <p className={`${compact.muted} ${styles.about}`}>{text.intro}</p>
      {canEdit && mounted && (
        <details className={styles.create} open={startOpen}>
          <summary>{text.formTitle}</summary>
          {restored && <DraftNote onClear={() => { clear(); setDate(todayIso()); }} />}
          <form className={styles.form} ref={formRef} noValidate onSubmit={(event) => { event.preventDefault(); void submit(); }}>
            <div className={styles.twoColumns}><Field label={text.date} {...fieldError("date")}>
              {(control) => <DateQuick {...control} value={date} disabled={busy !== null} onChange={setDate} shortcuts={[{ label: days.today, value: todayIso() }, { label: days.yesterday, value: addDays(todayIso(), -1) }]} />}
            </Field></div>
            <div className={styles.twoColumns}>
              <Field label={text.card} {...fieldError("card")}>
                {(control) => <AmountInput {...control} value={card} disabled={busy !== null} onValueChange={(value) => { setCard(value); forget("card"); }} />}
              </Field>
              <Field label={text.cash} {...fieldError("cash")}>
                {(control) => <AmountInput {...control} value={cash} disabled={busy !== null} onValueChange={(value) => { setCash(value); forget("card", "cash"); }} />}
              </Field>
            </div>
            {extra.map((row, index) => (
              <div className={styles.line} key={row.key}>
                {extra.length > 1 && <p className={styles.rowTitle}>{fill(text.rowLabel, { n: index + 1 })}</p>}
                <div className={styles.lineGridTakings}>
                  <Field label={text.method}>
                    {(control) => (
                      <Select {...control} value={row.method} disabled={busy !== null} onChange={(event) => patchExtra(row.key, { method: event.target.value as Extra["method"] })}>
                        {METHODS.map((method) => <option key={method} value={method}>{text.methods[method]}</option>)}
                      </Select>
                    )}
                  </Field>
                  <Field label={text.kind}>
                    {(control) => (
                      <Select {...control} value={row.kind} disabled={busy !== null} onChange={(event) => patchExtra(row.key, { kind: event.target.value as Extra["kind"] })}>
                        {KINDS.map((kind) => <option key={kind} value={kind}>{text.kinds[kind]}</option>)}
                      </Select>
                    )}
                  </Field>
                  <Field label={text.amount} {...fieldError(`amount-${row.key}`)}>
                    {(control) => <AmountInput {...control} value={row.amount} disabled={busy !== null} onValueChange={(value) => patchExtra(row.key, { amount: value })} />}
                  </Field>
                </div>
                {row.kind === "tip" && <p className="lh-field-hint">{text.tipHint}</p>}
                {row.kind === "service_charge" && (
                  <>
                    <div data-invalid={errors[`compulsory-${row.key}`] ? "true" : undefined}>
                      <SegmentedChoice
                        legend={text.serviceChargeCompulsory}
                        name={`tak-compulsory-${row.key}`}
                        value={row.compulsory}
                        options={[{ value: "yes", label: copy.common.yes }, { value: "no", label: copy.common.no }]}
                        onChange={(answer) => patchExtra(row.key, { compulsory: answer as Extra["compulsory"] })}
                      />
                      <p className="lh-field-hint">{text.serviceChargeCompulsoryHint}</p>
                      {errors[`compulsory-${row.key}`] && <p className="lh-field-error" role="alert"><span>{errors[`compulsory-${row.key}`]}</span></p>}
                    </div>
                    <Field label={text.serviceChargePassed} hint={text.serviceChargePassedHint} {...fieldError(`passed-${row.key}`)}>
                      {(control) => <TextInput {...control} value={row.passed} maxLength={500} autoComplete="off" disabled={busy !== null} onChange={(event) => patchExtra(row.key, { passed: event.target.value })} />}
                    </Field>
                  </>
                )}
                <Field label={text.note}>
                  {(control) => <TextInput {...control} value={row.note} maxLength={500} autoComplete="off" disabled={busy !== null} onChange={(event) => patchExtra(row.key, { note: event.target.value })} />}
                </Field>
                <div className="lh-actions">
                  <Button variant="quiet" disabled={busy !== null} onClick={() => setExtra((current) => current.filter((item) => item.key !== row.key))}>{fill(text.removeRow, { n: index + 1 })}</Button>
                </div>
              </div>
            ))}
            <div className="lh-actions">
              <Button variant="secondary" disabled={busy !== null} onClick={() => setExtra((current) => [...current, newExtra()])}>{text.addOther}</Button>
              {noting ? null : <Button variant="quiet" disabled={busy !== null} onClick={() => setNoting(true)}>{text.addNote}</Button>}
            </div>
            {noting && (
              <Field label={text.note}>
                {(control) => <TextInput {...control} value={note} maxLength={500} autoComplete="off" autoFocus={!restored} disabled={busy !== null} onChange={(event) => setNote(event.target.value)} />}
              </Field>
            )}
            {hasCash && cashKnown && (
              <div className={styles.cashGoes}>
                <p className={compact.muted}>{fill(text.cashGoes, { account: cashAccounts.find((account) => account.id === cashAccountId)?.name ?? "", category: incomeHeadings.find((heading) => heading.id === headingId)?.displayName ?? "" })}</p>
                <Button variant="quiet" disabled={busy !== null} onClick={() => setChanging(true)}>{text.change}</Button>
              </div>
            )}
            {hasCash && !cashKnown && (
              <div className={`${styles.lineGridTakings} ${styles.cashChoice}`}>
                {cashAccounts.length === 0 ? (
                  <div className={styles.stack}>
                    <Notice tone="warning" action={<ButtonLink variant="secondary" href={plainHref(`/business/${businessId}/settings/accounts`)}>{text.noCashAccountLink}</ButtonLink>}>{text.noCashAccount}</Notice>
                    {errors.cashAccountId && <p className="lh-field-error" role="alert"><span>{errors.cashAccountId}</span></p>}
                  </div>
                ) : (
                  <Field label={text.cashAccount} hint={text.cashAccountHint} {...fieldError("cashAccountId")}>
                    {(control) => (
                      <Select {...control} value={cashAccountId} disabled={busy !== null} onChange={(event) => setCashAccountId(event.target.value)}>
                        <option value="">{text.chooseAccount}</option>
                        {cashAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                      </Select>
                    )}
                  </Field>
                )}
                {incomeHeadings.length === 0 ? (
                  <div className={styles.stack}>
                    <Notice tone="warning" action={<ButtonLink variant="secondary" href={plainHref(`/business/${businessId}/settings/categories`)}>{text.noIncomeHeadingLink}</ButtonLink>}>{text.noIncomeHeading}</Notice>
                    {errors.headingId && <p className="lh-field-error" role="alert"><span>{errors.headingId}</span></p>}
                  </div>
                ) : (
                  <Field label={text.cashHeading} {...fieldError("headingId")}>
                    {(control) => (
                      <Select {...control} value={headingId} disabled={busy !== null} onChange={(event) => setHeadingId(event.target.value)}>
                        <option value="">{text.chooseHeading}</option>
                        {incomeHeadings.map((heading) => <option key={heading.id} value={heading.id}>{heading.displayName}</option>)}
                      </Select>
                    )}
                  </Field>
                )}
              </div>
            )}
            {sameDay > 0 && total > 0 && <p className={compact.muted}>{fill(text.alreadyThatDay, { amount: poundsText(sameDay) })}</p>}
            {owed && <p className={`${compact.muted} ${styles.checkFirst}`}>{text.notInvoices} <Link href={withLocale(`/business/${businessId}/sales`, "tab=invoices", locale)}>{text.seeUnpaid}</Link></p>}
            {errors.form && <Notice tone="error">{errors.form}</Notice>}
            <div className="lh-actions">
              <Button variant="primary" type="submit" busy={busy === "save"} busyLabel={copy.common.working} disabled={busy !== null}>{total > 0 ? fill(text.saveAmount, { amount: poundsText(total) }) : text.save}</Button>
            </div>
          </form>
        </details>
      )}
      {list}
    </section>
  );
}

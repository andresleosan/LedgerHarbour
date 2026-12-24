"use client";

import { useEffect, useRef, useState } from "react";

import type { messages } from "@/i18n/config";
import type { ReadingProblem, ReadingRow } from "@/modules/accounting/statement-reading";
import type { StatementReadingView } from "@/modules/bank/statement-pdf";
import { formatDate, formatMoney } from "@/ui/format";
import { AmountInput, Badge, Button, ChoiceCards, DataTable, Field, Notice, StickyActions, TextInput, focusFirstInvalid } from "@/ui/primitives";

import styles from "../../_money/money.module.css";
import { SignedAmount } from "../SignedAmount";
import local from "./import.module.css";
import { fill, linesToCheck, problemTone, rootProblems, rowKey, shortNumber, statementDates } from "./import-shared";

type Copy = (typeof messages)["en"]["statementPdf"];
type Locale = "en" | "es";
type Correction = { field: "date" | "description" | "amount"; value: string };
type Edit = { key: string; date: string; description: string; amount: string };
type EditErrors = Partial<Record<"date" | "description" | "amount" | "form", string>>;

export const NEW = "new";
const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** Pounds as the correction form shows them: "-62.30"; empty when the reader's amount could not be read. */
const pounds = (pence: number) => (Number.isSafeInteger(pence) ? (pence / 100).toFixed(2) : "");
const money = (pence: number | null, copy: Copy) => (pence !== null && Number.isSafeInteger(pence) ? formatMoney(pence) : copy.notRead);

/** One sentence per D9 problem, with the page and the amounts, so the owner sees where the statement does not add up. */
function problemText(problem: ReadingProblem, copy: Copy): string {
  const text = copy.problems;
  switch (problem.kind) {
    case "no_pages": return text.no_pages;
    case "not_pence": return problem.page === 0 ? text.summary_not_pence : fill(text.not_pence, { page: problem.page });
    case "missing_balances": return fill(text.missing_balances, { page: problem.page });
    case "page_does_not_add_up":
      return fill(text.page_does_not_add_up, { page: problem.page, printed: formatMoney(problem.printedPence), computed: formatMoney(problem.computedPence), difference: formatMoney(Math.abs(problem.printedPence - problem.computedPence)) });
    case "line_balance": return fill(text.line_balance, { page: problem.page, line: problem.line, printed: formatMoney(problem.printedPence), computed: formatMoney(problem.computedPence) });
    case "pages_do_not_join": return fill(text.pages_do_not_join, { page: problem.page, opening: formatMoney(problem.openingPence), previous: formatMoney(problem.previousClosingPence) });
    case "statement_opening": return fill(text.statement_opening, { printed: formatMoney(problem.printedPence), computed: formatMoney(problem.firstPagePence) });
    case "statement_closing": return fill(text.statement_closing, { printed: formatMoney(problem.printedPence), computed: formatMoney(problem.lastPagePence) });
    case "bad_date": return fill(text.bad_date, { page: problem.page, line: problem.line });
    case "outside_period": return fill(text.outside_period, { page: problem.page, line: problem.line });
  }
}

export interface ReadingProposalProps {
  view: StatementReadingView;
  proposal: NonNullable<StatementReadingView["proposal"]>;
  locale: Locale;
  copy: Copy;
  /** The active bank accounts; `number` is the mask of the one a statement gave it, empty when it has none. */
  accounts: Array<{ id: string; name: string; number: string }>;
  busy: boolean;
  disabled: boolean;
  /** Why the last confirmation did not go in. */
  error: string | null;
  /** The account the server refused, so the question opens on it. */
  refusedAccount: boolean;
  onConfirm: (target: { accountId: string } | { newAccountName: string }, setOpening: boolean) => void;
  onDiscard: () => void;
  /** Saves the changed fields of one line; the error's text when it could not. */
  onCorrect: (row: ReadingRow, changes: Correction[]) => Promise<string | null>;
}

/**
 * A statement read and waiting for the owner: what it is, which account it goes to, one notice, the lines to look at, and
 * the rest folded. The button never goes dead: with something missing it takes the owner there.
 */
export function ReadingProposal({ view, proposal, locale, copy, accounts, busy, disabled, error, refusedAccount, onConfirm, onDiscard, onCorrect }: ReadingProposalProps) {
  // The account that already has the number, or the only one there is when no other number says it is not that one.
  const only = accounts.length === 1 && (!accounts[0].number || !proposal.accountNumberMasked) ? accounts[0].id : "";
  const known = view.matchedAccountId ?? only;
  const [target, setTarget] = useState(known || (accounts.length === 0 ? NEW : ""));
  const [asking, setAsking] = useState(known === "");
  const [newName, setNewName] = useState(proposal.bankName);
  const [missing, setMissing] = useState<string | null>(null);
  const [starts, setStarts] = useState(true);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [editErrors, setEditErrors] = useState<EditErrors>({});
  const card = useRef<HTMLDivElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const back = useRef<string | null>(null);

  useEffect(() => { if (refusedAccount) setAsking(true); }, [refusedAccount]);
  // A confirmation that failed halfway may have made the account: from then on it is that one.
  useEffect(() => { if (view.matchedAccountId) { setTarget(view.matchedAccountId); setAsking(false); } }, [view.matchedAccountId]);
  // The correction opens in its row with the keyboard inside, and gives it back to the row's button.
  useEffect(() => {
    if (edit) { form.current?.querySelector("input")?.focus(); return; }
    if (!back.current || busy) return;
    const button = card.current?.querySelector<HTMLElement>(`[data-correct="${back.current}"]`);
    back.current = null;
    button?.focus();
  }, [edit?.key, busy]);
  useEffect(() => {
    if (Object.keys(editErrors).length > 0 && form.current) focusFirstInvalid(form.current);
  }, [editErrors]);

  // The first statement of an account that never said what it had says it for the owner, who can leave it out.
  const opening = view.opening && (target === NEW ? view.opening.newAccount : view.opening.accountIds.includes(target)) ? view.opening : null;
  const { rows } = proposal;
  const manyPages = new Set(rows.map((row) => row.page)).size > 1;
  const corrected = new Set(view.corrections.map(rowKey));
  // A code this screen has no words for (a newer reader) gets the general text, never the code itself. A page whose balances
  // the app found right is never said not to match: its amounts are what the reader asks to look at.
  const pageWords = (page: number, code: string) => (code === "balance_mismatch" ? fill(copy.checkPage, { page })
    : fill(copy.warningPage, { page, text: (copy.warnings as Record<string, string | undefined>)[code] ?? copy.warnings.other }));
  const toCheck = linesToCheck(proposal, corrected);
  const first = rows.filter((row) => toCheck.has(rowKey(row)) || corrected.has(rowKey(row)));
  const rest = rows.filter((row) => !first.includes(row));
  const problems = rootProblems(proposal.problems);
  const problemTitle = { balances: copy.problemsTitle, unread: copy.unreadTitle, dates: copy.datesTitle }[problemTone(problems)];
  // With the balances wrong, the list of problems already says where.
  const pageWarnings = proposal.warnings.filter((warning) => warning.line === null && (proposal.ok || warning.code !== "balance_mismatch"));
  const waits = view.failure !== null && Object.hasOwn(copy.waits, view.failure) ? copy.waits[view.failure as keyof Copy["waits"]] : null;
  const checkText = toCheck.size === 0 ? "" : toCheck.size === 1 ? copy.checkOne : fill(copy.checkMany, { count: toCheck.size });
  // With the balances wrong and no line to blame, the owner needs all of them.
  const [showRest, setShowRest] = useState(!proposal.ok && toCheck.size === 0);

  const open = (row: ReadingRow) => {
    setEditErrors({});
    setEdit({ key: rowKey(row), date: ISO.test(row.date) ? row.date : "", description: row.description, amount: pounds(row.amountPence) });
  };
  const close = (key: string) => { back.current = key; setEdit(null); setEditErrors({}); };
  const save = async (row: ReadingRow) => {
    if (!edit) return;
    const errors: EditErrors = {
      ...(edit.date ? {} : { date: copy.dateMissing }),
      ...(edit.description.trim() ? {} : { description: copy.descriptionMissing }),
      ...(/\d/.test(edit.amount) ? {} : { amount: copy.amountMissing }),
    };
    if (Object.keys(errors).length > 0) { setEditErrors(errors); return; }
    const changes = ([{ field: "date", value: edit.date }, { field: "description", value: edit.description.trim() }, { field: "amount", value: edit.amount }] satisfies Correction[])
      .filter(({ field, value }) => value !== { date: row.date, description: row.description, amount: pounds(row.amountPence) }[field]);
    const failed = await onCorrect(row, changes);
    if (failed) setEditErrors({ form: failed }); else close(edit.key);
  };

  const confirm = () => {
    if (!proposal.ok) { notice.current?.focus(); notice.current?.scrollIntoView({ block: "center" }); return; }
    const lacks = target === "" ? copy.accountMissing : target === NEW && !newName.trim() ? copy.nameMissing : null;
    setMissing(lacks);
    if (lacks) {
      const asked = card.current?.querySelector<HTMLElement>(target === "" ? "[data-choice-cards] input" : "[data-new-account] input");
      asked?.focus();
      asked?.scrollIntoView({ block: "center" });
      return;
    }
    onConfirm(target === NEW ? { newAccountName: newName.trim() } : { accountId: target }, opening !== null && starts);
  };

  const table = (shown: ReadingRow[], caption: string) => (
    <DataTable compact caption={caption} captionHidden rows={shown} rowKey={rowKey} actionsHeader={copy.correct} empty={null}
      columns={[
        { key: "date", header: copy.date, hideLabelInCard: true, cell: (row) => (ISO.test(row.date) ? formatDate(row.date, locale) : row.date || copy.notRead) },
        {
          key: "description", header: copy.description, primary: true,
          cell: (row) => {
            const key = rowKey(row);
            return (
              <>
                {row.description || copy.notRead}
                {corrected.has(key) ? <> <Badge tone="neutral">{copy.corrected}</Badge></> : null}
                {(toCheck.get(key) ?? []).map((code) => <span className={local.flag} key={code}>{copy.warnings[code]}</span>)}
              </>
            );
          },
        },
        ...(manyPages ? [{ key: "page", header: copy.page, cell: (row: ReadingRow) => row.page }] : []),
        { key: "amount", header: copy.amount, align: "end", cell: (row) => (Number.isSafeInteger(row.amountPence) ? <SignedAmount pence={row.amountPence} copy={{ amountIn: `+{amount} ${copy.moneyIn.toLowerCase()}`, amountOut: `-{amount} ${copy.moneyOut.toLowerCase()}` }} /> : copy.notRead) },
      ]}
      actions={(row) => (
        <Button variant="quiet" iconOnly disabled={busy} data-correct={rowKey(row)} aria-expanded={edit?.key === rowKey(row)} aria-label={`${fill(copy.correctTitle, { page: row.page, line: row.line })}: ${row.description}`}
          icon={<svg viewBox="0 0 24 24" focusable="false"><path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>}
          onClick={() => (edit?.key === rowKey(row) ? close(rowKey(row)) : open(row))} />
      )}
      detail={(row) => edit?.key === rowKey(row) && (
        <form ref={form} className={local.correction} noValidate aria-label={fill(copy.correctTitle, { page: row.page, line: row.line })} onSubmit={(event) => { event.preventDefault(); void save(row); }}
          onKeyDown={(event) => { if (event.key === "Escape") close(edit.key); }}>
          <Field label={copy.date} hint={row.date && !ISO.test(row.date) ? fill(copy.readAs, { value: row.date }) : undefined} error={editErrors.date}>
            {(control) => <TextInput {...control} type="date" value={edit.date} onChange={(event) => setEdit({ ...edit, date: event.target.value })} />}
          </Field>
          <Field label={copy.description} error={editErrors.description}>{(control) => <TextInput {...control} maxLength={500} autoComplete="off" value={edit.description} onChange={(event) => setEdit({ ...edit, description: event.target.value })} />}</Field>
          <Field label={copy.amount} error={editErrors.amount}>
            {(control) => <AmountInput {...control} signed signLabels={{ positive: copy.moneyIn, negative: copy.moneyOut, legend: copy.direction }} value={edit.amount} onValueChange={(amount) => setEdit((current) => current && { ...current, amount })} />}
          </Field>
          {editErrors.form && <Notice tone="error">{editErrors.form}</Notice>}
          <div className={local.moreRow}>
            <Button type="submit" variant="primary" busy={busy}>{copy.saveCorrection}</Button>
            <Button variant="quiet" disabled={busy} onClick={() => close(edit.key)}>{copy.cancel}</Button>
          </div>
        </form>
      )} />
  );

  const range = proposal.periodStart && proposal.periodEnd ? statementDates(proposal.periodStart, proposal.periodEnd, locale) : "";
  const count = rows.length === 1 ? copy.lineOne : fill(copy.lineMany, { count: rows.length });
  const chosen = accounts.find((account) => account.id === target);
  return (
    <div className={styles.stack} ref={card}>
      <div className={styles.stackTight}>
        <h2 className={`${styles.sectionTitle} ${local.focusTarget}`} tabIndex={-1}>{copy.proposalTitle}</h2>
        <p className={local.what}>{[`${proposal.bankName || copy.notRead} ${shortNumber(proposal.accountNumberMasked)}`.trim(), range, count].filter(Boolean).join(" · ")}</p>
        <p className={styles.muted}>{fill(copy.balances, { opening: money(proposal.openingPence, copy), closing: money(proposal.closingPence, copy) })}</p>
        {!asking && chosen && (
          <div className={local.goes}>
            <p>{fill(copy.goesTo, { account: chosen.name })}</p>
            <Button variant="quiet" disabled={busy} onClick={() => setAsking(true)}>{copy.changeAccount}<span className="sr-only">: {copy.accountLabel}</span></Button>
          </div>
        )}
      </div>

      {asking && accounts.length > 0 && (
        <ChoiceCards legend={copy.accountLabel} name="statement-account" value={target} disabled={busy} error={target === "" ? missing : null}
          options={[...accounts.map((account) => ({ value: account.id, label: account.name, description: account.number ? shortNumber(account.number) : undefined })), { value: NEW, label: copy.newAccount }]}
          onChange={(value) => { setTarget(value); setMissing(null); }} />
      )}
      {target === NEW && (
        <div data-new-account="">
          <Field label={copy.newAccountName} error={missing}>{(control) => <TextInput {...control} maxLength={100} autoComplete="off" value={newName} disabled={busy} onChange={(event) => { setNewName(event.target.value); setMissing(null); }} />}</Field>
        </div>
      )}

      {opening && (
        <label className="lh-choice"><input type="checkbox" checked={starts} disabled={busy} onChange={(event) => setStarts(event.target.checked)} /><span>{fill(copy.startsWith, { amount: formatMoney(opening.pence), date: formatDate(opening.date, locale) })}</span></label>
      )}

      {/* One notice: whether it adds up, how many lines to look at and, when it waited, why. */}
      <div ref={notice} tabIndex={-1} className={local.focusTarget}>
        {proposal.ok ? (
          <Notice tone={waits || toCheck.size > 0 || pageWarnings.length > 0 ? "info" : "success"}>
            <p className={styles.line}>{[copy.ties, checkText].filter(Boolean).join(" ")}</p>
            {pageWarnings.map((warning, index) => <p className={styles.line} key={index}>{pageWords(warning.page, warning.code)}</p>)}
            {waits && <p className={styles.line}>{waits}</p>}
          </Notice>
        ) : (
          <Notice tone="warning" title={problemTitle}>
            <ul className={local.summary}>
              {problems.map((problem, index) => <li key={index}>{problemText(problem, copy)}</li>)}
              {pageWarnings.map((warning, index) => <li key={`page-${index}`}>{pageWords(warning.page, warning.code)}</li>)}
            </ul>
          </Notice>
        )}
      </div>

      {rows.length === 0 && <p className={styles.muted}>{copy.noLines}</p>}
      {first.length > 0 && table(first, copy.linesToCheck)}
      {rest.length > 0 && (
        <details className="lh-disclosure" open={showRest} onToggle={(event) => setShowRest(event.currentTarget.open)}>
          <summary>{first.length === 0 ? (rest.length === 1 ? copy.seeAllOne : fill(copy.seeAll, { count: rest.length })) : rest.length === 1 ? copy.seeOthersOne : fill(copy.seeOthers, { count: rest.length })}</summary>
          <div className={local.lines}>{table(rest, copy.linesCaption)}</div>
        </details>
      )}
      <div className={local.discard}><Button variant="quiet" disabled={busy} onClick={onDiscard}>{copy.discard}</Button></div>

      <StickyActions>
        {error && <p className="lh-field-error" role="alert"><span>{error}</span></p>}
        <Button variant="primary" busy={busy && !edit} disabled={busy || disabled} onClick={confirm}>{rows.length === 1 ? copy.importOne : fill(copy.importMany, { count: rows.length })}</Button>
      </StickyActions>
    </div>
  );
}


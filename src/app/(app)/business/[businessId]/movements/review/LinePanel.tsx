"use client";

import { useState } from "react";

import type { SupportedLocale } from "@/i18n/config";
import { messages } from "@/i18n/config";
import type { AccountHeading } from "@/modules/accounting/heading-service";
import type { MoneyAccount } from "@/modules/accounting/money-repository";
import type { LineProposalView, OwedItem, ReviewChoice, ReviewProposal } from "@/modules/bank/review";
import { Button, Field, Notice, Select, TextInput } from "@/ui/primitives";

import { CategorySelect } from "../../_money/CategorySelect";
import { fill } from "../movements-shared";
import styles from "./pending-lines.module.css";
import { choiceText, forMany, matchesText, matchingHeadings, needsMore, owedOption, owedOptions, paysStaff, saleAtRisk, signedPence, type LineGroup, type LineState, type PanelOption, type ReviewCopy } from "./pending-lines-shared";

export interface LinePanelProps {
  id: string;
  group: LineGroup;
  /** The proposed answer, when confirming it needs something more than a tap. */
  pending: LineProposalView | null;
  state: LineState;
  patch: (change: Partial<LineState>) => void;
  copy: ReviewCopy;
  locale: SupportedLocale;
  headings: AccountHeading[];
  accounts: MoneyAccount[];
  /** The category of the latest transfer. */
  transferHeading: string | null;
  /** The categories and accounts are still being read. */
  loading: boolean;
  aiEnabled: boolean;
  /** The business settles GST with Revenue Jersey. */
  gst: boolean;
  /** The unpaid invoices, and what pay runs in the books are still owed. */
  owed: readonly OwedItem[];
  busy: boolean;
  disabled: boolean;
  /** What a screen reader hears after each button: which line it is. */
  context: string;
  onApply: (choice: ReviewChoice, ruleText?: string | null) => void;
  onConfirm: (proposal: Pick<ReviewProposal, "choice" | "ruleText">) => void;
  onPropose: () => void;
  onApart: () => void;
  /** Takes out a line imported by mistake. */
  onDelete: () => void;
}

/** Every way to say what one line is: one field that finds a category or asks the AI, and the few things that are not a category. */
export function LinePanel({ id, group, pending, state, patch, copy, locale, headings, accounts, transferHeading, loading, aiEnabled, gst, owed, busy, disabled, context, onApply, onConfirm, onPropose, onApart, onDelete }: LinePanelProps) {
  const [all, setAll] = useState(false);
  const [transfer, setTransfer] = useState(false);
  // A loan received, chosen from the list: who lends it, called as the bank calls the line until the owner says otherwise.
  const [lender, setLender] = useState<string | null>(null);
  // «Guardar como traspaso» was pressed with something missing: the field says so.
  const [missing, setMissing] = useState(false);
  const groupLabels = messages[locale].workbookSettings.groups;
  const [line] = group.lines;
  const many = group.lines.length > 1;
  const pence = signedPence(line);
  // Part of the line is matched: only a category or another unpaid item can take the rest.
  const part = line.ofPence !== undefined;
  const others = accounts.filter((account) => account.id !== line.accountId);
  // With one account it can be, it arrives chosen.
  const account = state.account || (others.length === 1 ? others[0].id : "");
  const transferChoice = state.transferHeading || (transferHeading && headings.some((heading) => heading.id === transferHeading) ? transferHeading : "");
  const hidden = <span className="sr-only"> {context}</span>;
  const proposal: Pick<ReviewProposal, "choice" | "label" | "ruleText"> & Partial<ReviewProposal> | null = state.proposal ?? (pending ? { choice: pending.choice, label: pending.label, ruleText: pending.ruleText } : null);
  const isProposed = (choice: { headingId?: string; source?: string; itemId?: string }) => group.proposal !== null
    && ((group.proposal.choice.kind === "category" && group.proposal.choice.headingId === choice.headingId) || (group.proposal.choice.kind === "invoice" && group.proposal.choice.source === choice.source && group.proposal.choice.itemId === choice.itemId));
  const quick = line.answers.filter((answer) => (answer.kind === "heading" || !many) && !isProposed(answer.kind === "heading" ? { headingId: answer.headingId } : { source: answer.source, itemId: answer.itemId }));

  const transferCategory = (
    <Field label={copy.transferCategory} hint={copy.transferCategoryHint} error={missing && !transferChoice ? copy.chooseCategory : undefined}>
      {(control) => <CategorySelect {...control} value={transferChoice} headings={headings} groupLabels={groupLabels} placeholder={copy.chooseCategory} disabled={disabled} onChange={(headingId) => patch({ transferHeading: headingId })} />}
    </Field>
  );
  const owedItem = ({ source, itemId }: { source: string; itemId: string }) => owed.find((item) => item.source === source && item.itemId === itemId);
  const typed = state.text.trim() !== "";
  // The sale it collects to the penny goes before the usual categories.
  const sale = many ? undefined : saleAtRisk(owed, group.lines);
  const found = typed || all ? matchingHeadings(headings, state.text, line.direction, groupLabels) : [];
  const control: PanelOption[] = !(typed || all) || many || part ? [] : [
    ...(gst ? [{ key: "gst", label: copy.kinds.gst, choice: { kind: "gst" as const } }] : []),
    ...(pence > 0 ? [{ key: "loan_in", label: copy.kinds.loan_in, choice: { kind: "loan_in" as const, loanId: null } }] : []),
  ].filter((option) => matchesText(option.label, state.text));
  const payable = many ? [] : owedOptions(owed, line, state.text, copy, locale);
  const categories: PanelOption[] = [...found.map((heading) => ({ key: heading.id, label: heading.displayName, choice: { kind: "category" as const, headingId: heading.id } })), ...control];
  // An invoice or the pay of a run comes before the categories when it was typed or is for this very amount: filed under one of them it would count twice.
  const exact = many ? [] : owed.filter((item) => item.leftPence === pence).map((item) => owedOption(item, copy, locale));
  const unpaidFirst = typed ? payable : exact;
  const unpaidRest = all && !typed ? payable.filter((option) => !exact.some(({ key }) => key === option.key)) : [];
  const listed: PanelOption[] = typed || all ? [...unpaidFirst, ...categories] : [];
  // The usual answers: one tap on any of them files the line. They stay while something is typed, so the field does not move.
  const usual: PanelOption[] = quick.map((answer) => (answer.kind === "heading"
    ? { key: answer.headingId, label: answer.label, choice: { kind: "category", headingId: answer.headingId } }
    : owedItem(answer) ? owedOption(owedItem(answer)!, copy, locale)
    : { key: `${answer.source}:${answer.itemId}`, label: choiceText({ kind: "invoice", source: answer.source, itemId: answer.itemId }, answer.label, copy, locale), choice: { kind: "invoice", source: answer.source, itemId: answer.itemId } }));
  const saleKey = sale && `${sale.source}:${sale.itemId}`;
  const shortcuts = sale && !usual.some((option) => option.key === saleKey) && !isProposed(sale) ? [owedOption(sale, copy, locale), ...usual] : usual;
  const button = (option: PanelOption) => <button key={option.key} type="button" className={styles.option} disabled={disabled} onClick={() => choose(option.choice)}>{option.label}</button>;
  const choose = (choice: ReviewChoice) => { if (choice.kind === "loan_in") setLender(line.narrative); else onApply(choice); };
  const submit = () => {
    if (aiEnabled) { if (typed) onPropose(); } else if (typed && listed.length === 1) choose(listed[0].choice);
  };
  const answer = (
    // Always in the page, so a screen reader announces the proposal when it arrives.
    <div aria-live="polite">
      {proposal && (
        <div className={styles.proposal} data-testid="review-proposal">
          <p><strong>{choiceText(proposal.choice, proposal.label, copy, locale)}</strong></p>
          {proposal.reason && <p className={styles.muted}>{proposal.reason}</p>}
          {proposal.source && <p className={styles.muted}>{copy.proposalSource[proposal.source]}</p>}
          {proposal.externalPending && (
            <Notice tone="info" action={<Button busy={busy} busyLabel={copy.proposing} disabled={disabled} onClick={onPropose}>{copy.askAgain}{hidden}</Button>}>{copy.externalPending}</Notice>
          )}
          {proposal.choice.kind === "category" && (proposal.ruleText ?? line.narrative) && <p className={styles.muted}>{fill(copy.ruleWillKeep, { text: proposal.ruleText ?? line.narrative, heading: proposal.label })}</p>}
          {many && !forMany(proposal.choice) && <p className={styles.muted}>{copy.onlyOne}</p>}
          {needsMore(proposal.choice) && transferCategory}
          {proposal.choice.kind === "loan" && (
            <Field label={copy.interest} hint={copy.interestHint}>
              {(control) => <TextInput {...control} value={state.interest} inputMode="decimal" autoComplete="off" disabled={disabled} onChange={(event) => patch({ interest: event.target.value })} />}
            </Field>
          )}
          <div><Button variant="primary" disabled={disabled} onClick={() => onConfirm({ choice: needsMore(proposal.choice) && transferChoice ? { ...proposal.choice, headingId: transferChoice } as ReviewChoice : proposal.choice, ruleText: proposal.ruleText })}>{copy.confirm}{hidden}</Button></div>
        </div>
      )}
    </div>
  );
  return (
    <div className={styles.panel} id={id} tabIndex={-1} role="group" aria-label={`${copy.panelLabel}: ${context}`}>
      {many && (
        <div className={styles.bar}>
          <p className={styles.muted}>{fill(copy.alikeNote, { count: group.lines.length })}</p>
          <Button variant="quiet" disabled={disabled} onClick={onApart}>{copy.apart}{hidden}</Button>
        </div>
      )}
      {/* A loan or a transfer to complete is why the row was opened, so it comes first. */}
      {pending && answer}
      <form className={styles.ask} noValidate onSubmit={(event) => { event.preventDefault(); submit(); }}>
        {!state.proposal && !all && shortcuts.length > 0 && <div role="group" className={styles.options} aria-label={copy.quickAnswers}>{shortcuts.map(button)}</div>}
        <Field label={copy.whatIsIt}>
          {(control) => <TextInput {...control} type="search" value={state.text} maxLength={200} autoComplete="off" enterKeyHint={aiEnabled ? "send" : "search"} disabled={disabled} onChange={(event) => patch({ text: event.target.value, proposal: null, error: null })} />}
        </Field>
        {!state.proposal && listed.length + unpaidRest.length > 0 && (
          <div role="group" className={`${styles.options} ${styles.optionsLong}`} aria-label={copy.categories}>
            {listed.map(button)}
            {unpaidRest.length > 0 && <p className={styles.optionsTitle}>{copy.unpaidRest}</p>}
            {unpaidRest.map(button)}
          </div>
        )}
        <p className={typed && !state.proposal && !loading && listed.length === 0 ? styles.muted : "sr-only"} role="status">
          {!typed || state.proposal || loading ? "" : listed.length === 0 ? copy.noMatch : fill(listed.length === 1 ? copy.matchesOne : copy.matches, { count: listed.length })}
        </p>
        {!state.proposal && typed && aiEnabled && <div><Button type="submit" busy={busy} busyLabel={copy.proposing} disabled={disabled}>{copy.propose}{hidden}</Button></div>}
        {!state.proposal && (typed ? !loading && listed.length === 0 : !all) && (
          <div><Button variant="quiet" disabled={disabled || loading} onClick={() => { patch({ text: "", error: null }); setAll(true); }}>{!typed && payable.some(({ choice }) => choice.kind === "invoice" && !paysStaff(choice.source, copy)) ? copy.allWithInvoices : copy.allCategories}{hidden}</Button></div>
        )}
      </form>
      {lender !== null && (
        <form className={styles.fields} noValidate onSubmit={(event) => { event.preventDefault(); if (lender.trim()) onApply({ kind: "loan_in", loanId: null, lender: lender.trim() }); }}>
          <Field label={copy.lender} error={lender.trim() ? undefined : copy.errors.lender}>
            {(control) => <TextInput {...control} value={lender} maxLength={200} autoFocus autoComplete="off" disabled={disabled} onChange={(event) => setLender(event.target.value)} />}
          </Field>
          <div><Button variant="primary" type="submit" disabled={disabled}>{copy.saveLoan}{hidden}</Button></div>
        </form>
      )}
      {!pending && answer}
      {!part && <div className={styles.others}>
        <Button variant="quiet" disabled={disabled} onClick={() => onApply({ kind: pence < 0 ? "owner_out" : "owner_in" })}>{pence < 0 ? copy.ownerOut : copy.ownerIn}{hidden}</Button>
        {!many && others.length > 0 && <Button variant="quiet" disabled={disabled} aria-expanded={transfer} onClick={() => setTransfer(!transfer)}>{copy.transfer}{hidden}</Button>}
        {!many && <span className={styles.deleteLine}><Button variant="quiet" disabled={disabled} onClick={onDelete}>{copy.delete}{hidden}</Button></span>}
      </div>}
      {transfer && !many && others.length > 0 && (
        <div className={styles.fields}>
          <Field label={pence < 0 ? copy.transferTo : copy.transferFrom} error={missing && !account ? copy.chooseAccount : undefined}>
            {(control) => (
              <Select {...control} value={account} disabled={disabled} onChange={(event) => patch({ account: event.target.value })}>
                <option value="">{copy.chooseAccount}</option>
                {others.map((other) => <option key={other.id} value={other.id}>{other.name}</option>)}
              </Select>
            )}
          </Field>
          {transferCategory}
          <div><Button variant="primary" disabled={disabled} onClick={() => { if (account && transferChoice) onApply({ kind: "transfer", accountId: account, headingId: transferChoice }); else setMissing(true); }}>{copy.saveTransfer}{hidden}</Button></div>
        </div>
      )}
    </div>
  );
}

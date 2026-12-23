"use client";

import type { SupportedLocale } from "@/i18n/config";
import { messages } from "@/i18n/config";
import type { AccountHeading } from "@/modules/accounting/heading-service";
import type { MoneyAccount } from "@/modules/accounting/money-repository";
import type { LineProposalView, ReviewChoice, ReviewProposal } from "@/modules/bank/review";
import { Button, Field, Notice, Select, TextInput } from "@/ui/primitives";

import { CategorySelect } from "../../_money/CategorySelect";
import { fill } from "../movements-shared";
import styles from "./pending-lines.module.css";
import { choiceText, forMany, needsMore, signedPence, type LineGroup, type LineState, type ReviewCopy } from "./pending-lines-shared";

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
  aiEnabled: boolean;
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

/** «Otra cosa»: every way to say what one line is. Only the open row shows it. */
export function LinePanel({ id, group, pending, state, patch, copy, locale, headings, accounts, transferHeading, aiEnabled, busy, disabled, context, onApply, onConfirm, onPropose, onApart, onDelete }: LinePanelProps) {
  const groupLabels = messages[locale].workbookSettings.groups;
  const [line] = group.lines;
  const many = group.lines.length > 1;
  const pence = signedPence(line);
  const others = accounts.filter((account) => account.id !== line.accountId);
  const transferChoice = state.transferHeading || (transferHeading && headings.some((heading) => heading.id === transferHeading) ? transferHeading : "");
  const hidden = <span className="sr-only"> {context}</span>;
  const proposal: Pick<ReviewProposal, "choice" | "label" | "ruleText"> & Partial<ReviewProposal> | null = state.proposal ?? (pending ? { choice: pending.choice, label: pending.label, ruleText: pending.ruleText } : null);
  const isProposed = (choice: { headingId?: string; itemId?: string }) => group.proposal !== null
    && ((group.proposal.choice.kind === "category" && group.proposal.choice.headingId === choice.headingId) || (group.proposal.choice.kind === "invoice" && group.proposal.choice.itemId === choice.itemId));
  const quick = line.answers.filter((answer) => (answer.kind === "heading" || !many) && !isProposed(answer.kind === "heading" ? { headingId: answer.headingId } : { itemId: answer.itemId }));

  const transferCategory = (
    <Field label={copy.transferCategory} hint={copy.transferCategoryHint}>
      {(control) => <CategorySelect {...control} value={transferChoice} headings={headings} groupLabels={groupLabels} placeholder={copy.chooseCategory} disabled={disabled} onChange={(headingId) => patch({ transferHeading: headingId })} />}
    </Field>
  );
  return (
    <div className={styles.panel} id={id} tabIndex={-1} role="group" aria-label={`${copy.panelLabel}: ${context}`}>
      {many && (
        <div className={styles.bar}>
          <p className={styles.muted}>{fill(copy.alikeNote, { count: group.lines.length })}</p>
          <Button variant="quiet" disabled={disabled} onClick={onApart}>{copy.apart}{hidden}</Button>
        </div>
      )}
      {quick.length > 0 && (
        <div className={styles.chips} role="group" aria-label={copy.quickAnswers}>
          {quick.map((answer) => (
            <Button key={answer.kind === "heading" ? answer.headingId : `${answer.source}:${answer.itemId}`} variant="secondary" disabled={disabled}
              onClick={() => onApply(answer.kind === "heading" ? { kind: "category", headingId: answer.headingId } : { kind: "invoice", source: answer.source, itemId: answer.itemId })}>
              {answer.kind === "item" ? `${copy.kinds.invoice}: ${answer.label}` : answer.label}{hidden}
            </Button>
          ))}
        </div>
      )}
      {aiEnabled && (
        <form className={styles.ask} noValidate onSubmit={(event) => { event.preventDefault(); onPropose(); }}>
          <Field label={copy.whatIsIt} hint={copy.whatIsItHint}>
            {(control) => <TextInput {...control} value={state.text} maxLength={200} autoComplete="off" disabled={disabled} onChange={(event) => patch({ text: event.target.value })} />}
          </Field>
          <Button type="submit" busy={busy && !state.proposal} busyLabel={copy.proposing} disabled={disabled}>{copy.propose}{hidden}</Button>
        </form>
      )}
      {/* Always in the page, so a screen reader announces the proposal when it arrives. */}
      <div aria-live="polite">
        {proposal && (
          <div className={styles.proposal} data-testid="review-proposal">
            <p><strong>{choiceText(proposal.choice, proposal.label, copy)}</strong></p>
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
      <div className={styles.ask}>
        <Field label={copy.category}>
          {(control) => <CategorySelect {...control} value={state.heading} headings={headings} groupLabels={groupLabels} placeholder={copy.chooseCategory} disabled={disabled} onChange={(headingId) => patch({ heading: headingId })} />}
        </Field>
        <Button disabled={disabled || !state.heading} onClick={() => onApply({ kind: "category", headingId: state.heading })}>{copy.save}{hidden}</Button>
      </div>
      <div className={styles.chips}>
        <Button disabled={disabled} onClick={() => onApply({ kind: pence < 0 ? "owner_out" : "owner_in" })}>{pence < 0 ? copy.ownerOut : copy.ownerIn}{hidden}</Button>
        {!many && <Button variant="quiet" disabled={disabled} onClick={onDelete}>{copy.delete}{hidden}</Button>}
      </div>
      {!many && others.length > 0 && (
        <details className="lh-disclosure">
          <summary>{pence < 0 ? copy.transferTo : copy.transferFrom}</summary>
          <div className={styles.fields}>
            <Field label={copy.otherAccount}>
              {(control) => (
                <Select {...control} value={state.account} disabled={disabled} onChange={(event) => patch({ account: event.target.value })}>
                  <option value="">{copy.chooseAccount}</option>
                  {others.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                </Select>
              )}
            </Field>
            {transferCategory}
            <div><Button disabled={disabled || !state.account || !transferChoice} onClick={() => onApply({ kind: "transfer", accountId: state.account, headingId: transferChoice })}>{copy.saveTransfer}{hidden}</Button></div>
          </div>
        </details>
      )}
    </div>
  );
}

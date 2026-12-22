"use client";

import { useCallback, useEffect, useState } from "react";

import { messages } from "@/i18n/config";
import type { AccountHeading } from "@/modules/accounting/heading-service";
import { parsePounds } from "@/modules/accounting/money";
import type { MoneyAccount } from "@/modules/accounting/money-repository";
import type { KeptRule, ReviewChoice, ReviewProposal, ReviewQueue } from "@/modules/bank/review";
import type { StatementQuestion } from "@/modules/experience/questions";
import { formatDate, formatMoney } from "@/ui/format";
import { Badge, Button, EmptyState, ErrorState, Field, LoadingState, Notice, PageHeader, Select, TextInput, useToast } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { CategorySelect } from "../../_money/CategorySelect";
import styles from "../../_money/money.module.css";
import { MovementsTabs } from "../MovementsTabs";
import { fill, usable } from "../movements-shared";
import local from "../movements.module.css";

const PAGE = 25;
// The list route answers at most 200 lines; older ones show up as these are filed.
const MAX_LIMIT = 200;
const JSON_HEADERS = { "Content-Type": "application/json" };

interface LineState {
  text: string;
  proposal: ReviewProposal | null;
  /** The owner set the proposal aside to choose something else; it is still recorded as "changed". */
  setAside: boolean;
  interest: string;
  heading: string;
  /** A transfer by hand: the other account, and the category both sides take when the app knows none yet. */
  account: string;
  transferHeading: string;
  error: string | null;
}
const blank = (): LineState => ({ text: "", proposal: null, setAside: false, interest: "", heading: "", account: "", transferHeading: "", error: null });
type Kept = KeptRule & { movementId: string; headingName: string };
type Linked = { transferGroupId: string; accountName: string };

/** LH-081 «Por revisar»: each waiting statement line with its one-tap answers, the AI's proposal from the owner's words, and a choice by hand. */
export function ReviewClient({ businessId, canEdit }: { businessId: string; canEdit: boolean }) {
  const { locale } = useUrlLocale();
  const copy = messages[locale].review;
  const movementCopy = messages[locale].movements;
  const ui = messages[locale].ui;
  const groupLabels = messages[locale].workbookSettings.groups;
  const toast = useToast();
  const api = `/api/businesses/${businessId}`;
  const [limit, setLimit] = useState(PAGE);
  const [queue, setQueue] = useState<ReviewQueue | null>(null);
  const [headings, setHeadings] = useState<AccountHeading[]>([]);
  const [accounts, setAccounts] = useState<MoneyAccount[]>([]);
  // The category of the latest transfer, which a new one takes unless the owner chooses another.
  const [transferHeading, setTransferHeading] = useState<string | null>(null);
  const [linked, setLinked] = useState<Linked | null>(null);
  const [linkedError, setLinkedError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [lines, setLines] = useState<Record<string, LineState>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [kept, setKept] = useState<Kept | null>(null);
  const [ruleDraft, setRuleDraft] = useState<string | null>(null);
  const [ruleError, setRuleError] = useState<string | null>(null);
  const [undoError, setUndoError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const [queueResponse, headingResponse, accountResponse, suggestionResponse] = await Promise.all([fetch(`${api}/review?limit=${limit}`), fetch(`${api}/headings`), fetch(`${api}/money-accounts`), fetch(`${api}/transfers/suggestion`)]);
      if (!queueResponse.ok || !headingResponse.ok || !accountResponse.ok || !suggestionResponse.ok) throw new Error("load");
      setQueue(await queueResponse.json() as ReviewQueue);
      setHeadings((await headingResponse.json() as AccountHeading[]).filter(usable));
      setAccounts((await accountResponse.json() as MoneyAccount[]).filter((account) => account.isActive));
      setTransferHeading((await suggestionResponse.json() as { headingId: string | null }).headingId);
    } catch {
      setLoadError(true);
    }
  }, [api, limit]);
  useEffect(() => { void load(); }, [load]);

  const stateOf = (id: string) => lines[id] ?? blank();
  const patch = (id: string, change: Partial<LineState>) => setLines((current) => ({ ...current, [id]: { ...(current[id] ?? blank()), ...change } }));
  const signed = (pence: number) => fill(pence < 0 ? movementCopy.amountOut : movementCopy.amountIn, { amount: formatMoney(Math.abs(pence)) });
  const fromProposal = (id: string) => (stateOf(id).proposal ? "changed" as const : null);

  const errorText = async (response: Response) => {
    const code = (await response.json().catch(() => null) as { error?: { code?: string } } | null)?.error?.code;
    if (code === "AI_LIMIT") return copy.errors.aiLimit;
    if (code === "AI_TIMEOUT") return copy.errors.aiTimeout;
    if (code === "AI_TOO_MANY_OPTIONS") return copy.errors.aiTooManyOptions;
    if (code === "AI_UNAVAILABLE" || code === "AI_OFF") return copy.errors.aiUnavailable;
    if (code === "INVALID_TEXT") return copy.errors.text;
    if (code === "INVALID_RULE") return copy.errors.ruleText;
    if (code === "LINE_NOT_WAITING") return copy.errors.notWaiting;
    if (code === "PERIOD_LOCKED" || code === "FINANCIAL_YEAR_CLOSED") return copy.errors.locked;
    if (code === "SPLIT_MISMATCH") return copy.errors.loanSplit;
    if (code === "TRANSFER_NO_MATCH") return copy.errors.transferNoMatch;
    if (code === "TRANSFER_UNDO_COVERED") return copy.errors.transferUndoCovered;
    return copy.errors.generic;
  };

  const propose = async (id: string) => {
    const text = stateOf(id).text.trim();
    if (!text || text.length > 200) { patch(id, { error: copy.errors.text }); return; }
    setBusy(id);
    try {
      const response = await fetch(`${api}/review/${id}/proposal`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ text, locale }) });
      if (!response.ok) { patch(id, { error: await errorText(response), proposal: null }); return; }
      patch(id, { proposal: await response.json() as ReviewProposal, setAside: false, interest: "", error: null });
    } catch {
      patch(id, { error: copy.errors.generic });
    } finally {
      setBusy(null);
    }
  };

  const apply = async (id: string, choice: ReviewChoice, options: { ruleText?: string | null; proposal?: "accepted" | "changed" | null } = {}) => {
    setBusy(id);
    try {
      const response = await fetch(`${api}/review/${id}`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ choice, ...options }) });
      if (!response.ok) { patch(id, { error: await errorText(response) }); return; }
      const result = await response.json() as { rule: KeptRule | null; transferGroupId: string | null };
      const headingName = choice.kind === "category" ? headings.find((heading) => heading.id === choice.headingId)?.displayName ?? "" : "";
      setKept(result.rule ? { ...result.rule, movementId: id, headingName } : null);
      setLinked(choice.kind === "transfer" && result.transferGroupId ? { transferGroupId: result.transferGroupId, accountName: accounts.find((account) => account.id === choice.accountId)?.name ?? "" } : null);
      setLinkedError(null);
      setRuleDraft(null);
      setRuleError(null);
      setLines((current) => { const next = { ...current }; delete next[id]; return next; });
      toast.show({ message: copy.filed });
      await load();
    } catch {
      patch(id, { error: copy.errors.generic });
    } finally {
      setBusy(null);
    }
  };

  const confirmProposal = (id: string, proposal: ReviewProposal) => {
    let choice = proposal.choice;
    const typed = stateOf(id).interest.trim();
    if (choice.kind === "transfer" && choice.headingId === null) {
      // The app knew no transfer category yet: the owner chose one under the proposal.
      if (!stateOf(id).transferHeading) { patch(id, { error: copy.errors.transferCategory }); return; }
      choice = { ...choice, headingId: stateOf(id).transferHeading };
    }
    if (choice.kind === "loan" && typed) {
      // Left empty, the server puts what is still owed to the loan and the rest to interest.
      try {
        choice = { ...choice, interestPence: parsePounds(typed) };
      } catch {
        patch(id, { error: copy.errors.loanSplit });
        return;
      }
    }
    void apply(id, choice, { ruleText: choice.kind === "category" ? proposal.ruleText : undefined, proposal: "accepted" });
  };

  const saveRuleText = async () => {
    if (!kept || ruleDraft === null) return;
    setBusy("rule");
    try {
      const response = await fetch(`${api}/review/rules/${kept.id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ movementId: kept.movementId, text: ruleDraft }) });
      if (!response.ok) { setRuleError(await errorText(response)); return; }
      setKept({ ...kept, ...(await response.json() as KeptRule) });
      setRuleDraft(null);
      setRuleError(null);
      toast.show({ message: copy.ruleSaved });
    } catch {
      setRuleError(copy.errors.generic);
    } finally {
      setBusy(null);
    }
  };

  const removeRule = async () => {
    if (!kept) return;
    setBusy("rule");
    try {
      const response = await fetch(`${api}/bank/rules/${kept.id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ isActive: false }) });
      if (!response.ok) { setRuleError(copy.errors.generic); return; }
      setKept(null);
      toast.show({ message: copy.ruleRemoved });
    } catch {
      setRuleError(copy.errors.generic);
    } finally {
      setBusy(null);
    }
  };

  const undoTransfer = async () => {
    if (!linked) return;
    setBusy("transfer");
    setLinkedError(null);
    try {
      const response = await fetch(`${api}/transfers/${linked.transferGroupId}`, { method: "DELETE" });
      if (!response.ok) { setLinkedError(await errorText(response)); return; }
      setLinked(null);
      toast.show({ message: copy.transferUndone });
      await load();
    } catch {
      setLinkedError(copy.errors.generic);
    } finally {
      setBusy(null);
    }
  };

  const undo = async (id: string) => {
    setBusy(id);
    setUndoError(null);
    try {
      const response = await fetch(`${api}/review/${id}/undo`, { method: "POST" });
      if (!response.ok) { setUndoError(await errorText(response)); return; }
      toast.show({ message: copy.undone });
      await load();
    } catch {
      setUndoError(copy.errors.generic);
    } finally {
      setBusy(null);
    }
  };

  const renderLine = (line: StatementQuestion, aiEnabled: boolean) => {
    const id = line.movementId;
    const state = stateOf(id);
    const pence = line.direction === "out" ? -line.amountPence : line.amountPence;
    const title = line.narrative || copy.noDescription;
    const context = <span className="sr-only"> {title}, {signed(pence)}</span>;
    const disabled = busy !== null;
    const proposal = state.proposal && !state.setAside ? state.proposal : null;
    const others = accounts.filter((account) => account.id !== line.accountId);
    const transferChoice = state.transferHeading || (transferHeading && headings.some((heading) => heading.id === transferHeading) ? transferHeading : "");
    return (
      <li className={styles.row} key={id}>
        <div className={styles.rowHead}>
          <strong className={styles.rowTitle}>{title}</strong>
          <span className={styles.amount}>{signed(pence)}</span>
        </div>
        <p className={styles.rowMeta}>{formatDate(line.date, locale)}</p>
        {/* LH-082: the reader is still classifying this line by itself; the person may file it meanwhile. */}
        {queue?.classifying?.includes(id) && <p className={styles.muted} data-testid="review-classifying">{copy.classifying}</p>}
        {queue?.tooBig?.includes(id) && <p className={styles.muted} data-testid="review-too-big">{copy.tooBig}</p>}
        {queue?.mayPay?.includes(id) && <p className={styles.muted} data-testid="review-may-pay">{copy.mayPay}</p>}
        {canEdit && (
          <div className={local.reviewBody}>
            {line.answers.length > 0 && (
              <div className={local.answers} role="group" aria-label={`${copy.quickAnswers}: ${title}`}>
                {line.answers.map((answer) => (
                  <Button key={answer.kind === "heading" ? answer.headingId : `${answer.source}:${answer.itemId}`} variant="secondary" disabled={disabled}
                    onClick={() => void apply(id, answer.kind === "heading" ? { kind: "category", headingId: answer.headingId } : { kind: "invoice", source: answer.source, itemId: answer.itemId }, { proposal: fromProposal(id) })}>
                    {answer.label}
                  </Button>
                ))}
              </div>
            )}
            {aiEnabled && (
              <form className={local.ask} noValidate onSubmit={(event) => { event.preventDefault(); void propose(id); }}>
                <Field label={copy.whatIsIt} hint={copy.whatIsItHint}>
                  {(control) => <TextInput {...control} value={state.text} maxLength={200} autoComplete="off" disabled={disabled} onChange={(event) => patch(id, { text: event.target.value })} />}
                </Field>
                <div><Button variant="secondary" type="submit" busy={busy === id && !proposal} busyLabel={copy.proposing} disabled={disabled}>{copy.propose}{context}</Button></div>
              </form>
            )}
            {/* Always in the page, so a screen reader announces the proposal when it arrives. */}
            <div aria-live="polite">
            {proposal && (
              <div className={local.proposal}>
                <p><Badge tone="neutral">{copy.proposalTitle}</Badge> <strong>{copy.kinds[proposal.choice.kind]}{proposal.label ? `: ${proposal.label}` : ""}</strong></p>
                <p className={styles.muted}>{proposal.reason}</p>
                {/* LH-082: who answered, when the local reader did. */}
                {proposal.source && <p className={styles.muted}>{copy.proposalSource[proposal.source]}</p>}
                {proposal.externalPending && (
                  <Notice tone="info" action={<Button variant="secondary" busy={busy === id} busyLabel={copy.proposing} disabled={disabled} onClick={() => void propose(id)}>{copy.askAgain}{context}</Button>}>
                    {copy.externalPending}
                  </Notice>
                )}
                {proposal.choice.kind === "category" && (proposal.ruleText ?? line.narrative) && (
                  <p className={styles.muted}>{fill(copy.ruleWillKeep, { text: proposal.ruleText ?? line.narrative, heading: proposal.label })}</p>
                )}
                {proposal.choice.kind === "transfer" && proposal.choice.headingId === null && (
                  <Field label={copy.transferCategory} hint={copy.transferCategoryHint}>
                    {(control) => <CategorySelect {...control} value={state.transferHeading} headings={headings} groupLabels={groupLabels} placeholder={copy.chooseCategory} disabled={disabled} onChange={(headingId) => patch(id, { transferHeading: headingId })} />}
                  </Field>
                )}
                {proposal.choice.kind === "loan" && (
                  <Field label={copy.interest} hint={copy.interestHint}>
                    {(control) => <TextInput {...control} value={state.interest} inputMode="decimal" autoComplete="off" disabled={disabled} onChange={(event) => patch(id, { interest: event.target.value })} />}
                  </Field>
                )}
                <div className="lh-row-actions">
                  <Button variant="primary" disabled={disabled} onClick={() => confirmProposal(id, proposal)}>{copy.confirm}{context}</Button>
                  <Button variant="quiet" disabled={disabled} onClick={() => {
                    patch(id, { setAside: true });
                    // The button goes away with the proposal: keep the focus on the choice by hand that opens instead.
                    requestAnimationFrame(() => document.getElementById(`hand-${id}`)?.focus());
                  }}>{copy.other}{context}</Button>
                </div>
              </div>
            )}
            </div>
            <details className={local.byHand} open={state.setAside || undefined}>
              <summary id={`hand-${id}`}>{copy.byHand}</summary>
              <div className={local.handRow}>
                <Field label={copy.category}>
                  {(control) => <CategorySelect {...control} value={state.heading} headings={headings} groupLabels={groupLabels} placeholder={copy.chooseCategory} disabled={disabled} onChange={(headingId) => patch(id, { heading: headingId })} />}
                </Field>
                <div className="lh-row-actions">
                  <Button variant="secondary" disabled={disabled || !state.heading} onClick={() => void apply(id, { kind: "category", headingId: state.heading }, { proposal: fromProposal(id) })}>{copy.save}{context}</Button>
                  <Button variant="quiet" disabled={disabled} onClick={() => void apply(id, { kind: pence < 0 ? "owner_out" : "owner_in" }, { proposal: fromProposal(id) })}>{pence < 0 ? copy.ownerOut : copy.ownerIn}{context}</Button>
                </div>
              </div>
              {others.length > 0 && (
                <div className={local.handRow}>
                  <Field label={pence < 0 ? copy.transferTo : copy.transferFrom}>
                    {(control) => (
                      <Select {...control} value={state.account} disabled={disabled} onChange={(event) => patch(id, { account: event.target.value })}>
                        <option value="">{copy.chooseAccount}</option>
                        {others.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                      </Select>
                    )}
                  </Field>
                  <Field label={copy.transferCategory} hint={copy.transferCategoryHint}>
                    {(control) => <CategorySelect {...control} value={transferChoice} headings={headings} groupLabels={groupLabels} placeholder={copy.chooseCategory} disabled={disabled} onChange={(headingId) => patch(id, { transferHeading: headingId })} />}
                  </Field>
                  <div className="lh-row-actions">
                    <Button variant="secondary" disabled={disabled || !state.account || !transferChoice} onClick={() => void apply(id, { kind: "transfer", accountId: state.account, headingId: transferChoice }, { proposal: fromProposal(id) })}>{copy.saveTransfer}{context}</Button>
                  </div>
                </div>
              )}
            </details>
            {state.error && (
              <Notice tone="error" action={state.error === copy.errors.aiTimeout && aiEnabled ? <Button variant="secondary" busy={busy === id} busyLabel={copy.proposing} disabled={disabled} onClick={() => void propose(id)}>{copy.askAgain}{context}</Button> : undefined}>
                {state.error}
              </Notice>
            )}
          </div>
        )}
      </li>
    );
  };

  return (
    <div className={styles.page}>
      <PageHeader title={copy.title} description={copy.description} />
      <MovementsTabs businessId={businessId} current="review" count={queue?.total ?? null} />
      {!canEdit && <Notice tone="info">{copy.readOnly}</Notice>}
      {linked && (
        <Notice tone="success">
          <div className={styles.stack}>
            <p className={styles.muted}>{fill(copy.transferLinked, { account: linked.accountName })}</p>
            <div className="lh-row-actions">
              <Button variant="quiet" busy={busy === "transfer"} disabled={busy !== null} onClick={() => void undoTransfer()}>{copy.undoTransfer}</Button>
            </div>
            {linkedError && <p className={styles.muted}>{linkedError}</p>}
          </div>
        </Notice>
      )}
      {kept && (
        <Notice tone="success">
          <div className={styles.stack}>
            <p className={styles.muted}>{fill(copy.ruleKept, { text: kept.descriptionContains, heading: kept.headingName })}</p>
            {ruleDraft === null ? (
              <div className="lh-row-actions">
                <Button variant="secondary" disabled={busy !== null} onClick={() => setRuleDraft(kept.descriptionContains)}>{copy.changeRule}</Button>
                <Button variant="quiet" disabled={busy !== null} onClick={() => void removeRule()}>{copy.removeRule}</Button>
              </div>
            ) : (
              <form className={local.ask} noValidate onSubmit={(event) => { event.preventDefault(); void saveRuleText(); }}>
                <Field label={copy.ruleText} hint={copy.ruleTextHint} error={ruleError}>
                  {(control) => <TextInput {...control} value={ruleDraft} maxLength={200} autoComplete="off" onChange={(event) => setRuleDraft(event.target.value)} />}
                </Field>
                <div><Button variant="primary" type="submit" busy={busy === "rule"} disabled={busy !== null}>{copy.saveRule}</Button></div>
              </form>
            )}
            {ruleError && ruleDraft === null && <p className={styles.muted}>{ruleError}</p>}
          </div>
        </Notice>
      )}
      {loadError ? <ErrorState title={copy.loadErrorTitle} body={copy.loadError} retry={{ label: ui.states.retry, onClick: () => void load() }} />
        : !queue ? <LoadingState label={ui.states.loadingDefault} />
        : (
          <>
            <section className="lh-card" aria-labelledby="review-title">
              <div className={styles.stack}>
                <h2 className={styles.sectionTitle} id="review-title">{fill(copy.tabReviewCount, { count: queue.total })}</h2>
                {queue.lines.length === 0 ? <EmptyState title={copy.emptyTitle} body={copy.empty} /> : (
                  <ul className={styles.rows}>{queue.lines.map((line) => renderLine(line, queue.aiEnabled))}</ul>
                )}
                {queue.total > queue.lines.length && (
                  <div className={local.moreRow}>
                    {limit < MAX_LIMIT && <Button variant="secondary" disabled={busy !== null} onClick={() => setLimit((current) => Math.min(current + PAGE, MAX_LIMIT))}>{copy.showMore}</Button>}
                    <p className={styles.muted}>{fill(copy.showing, { shown: queue.lines.length, total: queue.total })}</p>
                  </div>
                )}
              </div>
            </section>
            {queue.byRule.length > 0 && (
              <section className="lh-card" aria-labelledby="by-rule-title">
                <div className={styles.stack}>
                  <h2 className={styles.sectionTitle} id="by-rule-title">{copy.byRuleTitle}</h2>
                  <p className={styles.muted}>{copy.byRuleHint}</p>
                  {undoError && <Notice tone="error">{undoError}</Notice>}
                  <ul className={styles.rows}>
                    {queue.byRule.map((line) => {
                      const title = line.narrative || copy.noDescription;
                      return (
                        <li className={styles.row} key={line.movementId}>
                          <div className={styles.rowHead}>
                            <strong className={styles.rowTitle}>{title}</strong>
                            <span className={styles.amount}>{signed(line.amountPence)}</span>
                          </div>
                          <p className={styles.rowMeta}>{formatDate(line.date, locale)} · {fill(copy.byRule, { text: line.ruleText, heading: line.headingName })}</p>
                          {canEdit && (
                            <div className="lh-row-actions">
                              <Button variant="quiet" disabled={busy !== null} onClick={() => void undo(line.movementId)}>{copy.undo}<span className="sr-only"> {title}, {signed(line.amountPence)}</span></Button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </section>
            )}
            {(queue.byReader?.length ?? 0) > 0 && (
              <section className="lh-card" aria-labelledby="by-reader-title" data-testid="review-by-reader">
                <div className={styles.stack}>
                  <h2 className={styles.sectionTitle} id="by-reader-title">{copy.byReaderTitle}</h2>
                  <p className={styles.muted}>{copy.byReaderHint}</p>
                  {undoError && queue.byRule.length === 0 && <Notice tone="error">{undoError}</Notice>}
                  <ul className={styles.rows}>
                    {queue.byReader!.map((line) => {
                      const title = line.narrative || copy.noDescription;
                      return (
                        <li className={styles.row} key={line.movementId} data-automatic="true">
                          <div className={styles.rowHead}>
                            <strong className={styles.rowTitle}>{title} <Badge tone="neutral">{copy.automatic}</Badge></strong>
                            <span className={styles.amount}>{signed(line.amountPence)}</span>
                          </div>
                          <p className={styles.rowMeta}>{formatDate(line.date, locale)} · {fill(copy.byReader, { heading: line.headingName })}</p>
                          {canEdit && (
                            <div className="lh-row-actions">
                              {/* Back to the list above, where the person files it the usual way. */}
                              <Button variant="quiet" disabled={busy !== null} onClick={() => void undo(line.movementId)}>{copy.change}<span className="sr-only"> {title}, {signed(line.amountPence)}</span></Button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </section>
            )}
          </>
        )}
    </div>
  );
}

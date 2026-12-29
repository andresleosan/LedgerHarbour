"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import type { AccountHeading } from "@/modules/accounting/heading-service";
import { parsePounds } from "@/modules/accounting/money";
import type { MoneyAccount } from "@/modules/accounting/money-repository";
import type { KeptRule, ReviewChoice, ReviewProposal, ReviewQueue, TogetherResult } from "@/modules/bank/review";
import { formatDate, formatMoney } from "@/ui/format";
import { Button, ButtonLink, EmptyState, ErrorState, Field, LoadingState, Notice, TextInput, useConfirm, useToast } from "@/ui/primitives";

import { fill, usable } from "../movements-shared";
import { SignedAmount, signedText } from "../SignedAmount";
import { FiledLine } from "./FiledLine";
import { LinePanel } from "./LinePanel";
import styles from "./pending-lines.module.css";
import { blankState, choiceText, forMany, groupLines, needsMore, payAtRisk, reviewErrorText, rowAnswers, saleAtRisk, signedPence, sureTogether, undoable, withFiled, type FiledGroup, type LineGroup, type LineState } from "./pending-lines-shared";
import { PlacedLines } from "./PlacedLines";

const PAGE = 50;
// The list route answers at most 200 lines; older ones show up as these are filed.
const MAX_LIMIT = 200;
const JSON_HEADERS = { "Content-Type": "application/json" };
/** While the reader works on the lines, the list is looked at again; seldom once it has taken long or is off. */
const POLL_MS = 6_000;
const SLOW_POLL_MS = 45_000;
const FAST_POLLS = 30;

type Kept = KeptRule & { movementId: string; headingName: string };
type Filed = { movementId: string; choice: ReviewChoice };
type Linked = { transferGroupId: string; accountName: string };

export interface PendingLinesProps {
  businessId: string;
  locale: SupportedLocale;
  /** Shows only the first ones, with a link to the rest, and leaves out what was placed by itself. */
  limit?: number;
  /** After something was filed or undone here, or by the reader meanwhile. */
  onChanged?: () => void;
  /** The first answer, when the page asked for it before drawing the list. */
  ahead?: Promise<Response>;
  /** The movement to open on arrival, from a link to it. */
  line?: string;
  /** How many wait, each time the list is read. */
  onTotal?: (total: number) => void;
}

/**
 * LH-081 «Por revisar»: the bank lines waiting for the owner, one row each, with the proposed answer already marked. One tap
 * confirms it, one button confirms all the ones the app is sure of, and «Otra cosa», or the whole row when nothing is
 * proposed, opens every other way to say what a line is.
 */
export function PendingLines({ businessId, locale, limit, onChanged, ahead, line: asked, onTotal }: PendingLinesProps) {
  const copy = messages[locale].review;
  const movementCopy = messages[locale].movements;
  const ui = messages[locale].ui;
  const toast = useToast();
  const confirm = useConfirm();
  const api = `/api/businesses/${businessId}`;
  const [shown, setShown] = useState(limit ?? PAGE);
  const [queue, setQueue] = useState<ReviewQueue | null>(null);
  const [headings, setHeadings] = useState<AccountHeading[]>([]);
  const [accounts, setAccounts] = useState<MoneyAccount[]>([]);
  const [transferHeading, setTransferHeading] = useState<string | null>(null);
  const [optionsRead, setOptionsRead] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [lines, setLines] = useState<Record<string, LineState>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [apart, setApart] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [kept, setKept] = useState<Kept | null>(null);
  const [ruleDraft, setRuleDraft] = useState<string | null>(null);
  const [ruleError, setRuleError] = useState<string | null>(null);
  const [linked, setLinked] = useState<Linked | null>(null);
  const [linkedError, setLinkedError] = useState<string | null>(null);
  const [undoError, setUndoError] = useState<string | null>(null);
  const [result, setResult] = useState<{ done: number; total: number; failures: string[]; filed: Filed[] } | null>(null);
  const [filed, setFiled] = useState<FiledGroup[]>([]);
  const [filedErrors, setFiledErrors] = useState<Record<string, string>>({});
  /** What was proposed for the lines brought back on this visit: the server no longer offers the reader's answer once a line changed. */
  const [restored, setRestored] = useState<NonNullable<ReviewQueue["proposals"]>>({});
  const [announced, setAnnounced] = useState("");
  /** The rules that were on before a tap, so undoing it also undoes what the tap did to them. */
  const rulesOn = useRef<ReadonlySet<string> | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const latest = useRef(0);
  const first = useRef(ahead);
  const total = useRef<number | null>(null);
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const told = useRef(onTotal);
  told.current = onTotal;
  const canEdit = queue?.canEdit ?? false;

  const load = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const asked = first.current;
      first.current = undefined;
      const response = await (asked ?? fetch(`${api}/review?limit=${shown}`, { cache: "no-store" }));
      if (!response.ok) throw new Error("load");
      const next = await response.json() as ReviewQueue;
      if (mine !== latest.current) return;
      const before = total.current;
      total.current = next.total;
      setQueue(next);
      setLoadError(false);
      told.current?.(next.total);
      if (before !== null && before !== next.total) changed.current?.();
    } catch {
      if (mine === latest.current) setLoadError(true);
    }
  }, [api, shown]);
  useEffect(() => { void load(); }, [load]);

  // The lines the reader was never asked about go to it once, for whoever may file them.
  useEffect(() => {
    if (!canEdit) return;
    let live = true;
    fetch(`${api}/review/ask?locale=${locale}`, { method: "POST" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { queued?: number } | null) => { if (live && body?.queued) void load(); })
      .catch(() => undefined);
    return () => { live = false; };
    // Once per visit: `load` changes with «Mostrar más», and asks nothing again.
  }, [api, canEdit]);

  type Rule = { id: string; isActive: boolean };
  const readRules = async (): Promise<Rule[] | null> => {
    try { const response = await fetch(`${api}/bank/rules`, { cache: "no-store" }); return response.ok ? await response.json() as Rule[] : null; } catch { return null; }
  };
  const rememberRules = async () => {
    const rules = await readRules();
    rulesOn.current = rules && new Set(rules.filter((rule) => rule.isActive).map((rule) => rule.id));
  };
  useEffect(() => { if (canEdit) void rememberRules(); }, [api, canEdit]);
  /** A rule the owner has taken away is no longer one that was on before a tap: undoing a later tap must not bring it back. */
  const ruleTakenAway = (ruleId: string) => {
    const without = (rules: ReadonlySet<string> | null) => rules && new Set([...rules].filter((id) => id !== ruleId));
    rulesOn.current = without(rulesOn.current);
    setFiled((current) => current.map((item) => ({ ...item, rulesBefore: without(item.rulesBefore) })));
  };

  // What the panel chooses from, when the first one opens.
  const needOptions = open !== null && !optionsRead;
  useEffect(() => {
    if (!needOptions) return;
    let live = true;
    void (async () => {
      const read = async <T,>(path: string, otherwise: T): Promise<T> => {
        try { const response = await fetch(`${api}/${path}`); return response.ok ? await response.json() as T : otherwise; } catch { return otherwise; }
      };
      const [allHeadings, allAccounts, suggestion] = await Promise.all([
        read<AccountHeading[]>("headings", []), read<MoneyAccount[]>("money-accounts", []), read<{ headingId: string | null }>("transfers/suggestion", { headingId: null }),
      ]);
      if (!live) return;
      setHeadings(allHeadings.filter(usable));
      setAccounts(allAccounts.filter((account) => account.isActive));
      setTransferHeading(suggestion.headingId);
      setOptionsRead(true);
    })();
    return () => { live = false; };
  }, [api, needOptions]);

  const waitingForReader = (queue?.classifying?.length ?? 0) > 0;
  const polls = useRef(0);
  useEffect(() => {
    if (!waitingForReader || busy !== null) return;
    const timer = setTimeout(() => {
      polls.current += 1;
      if (document.visibilityState === "visible") void load(); else setQueue((current) => current && { ...current });
    }, queue?.readerOnline && polls.current < FAST_POLLS ? POLL_MS : SLOW_POLL_MS);
    return () => clearTimeout(timer);
  }, [waitingForReader, busy, load, queue]);

  const groups = useMemo(() => (queue ? groupLines({ ...queue, proposals: { ...restored, ...queue.proposals } }, apart) : []), [queue, apart, restored]);
  const stateOf = (id: string) => lines[id] ?? blankState();
  const patch = (id: string, change: Partial<LineState>) => setLines((current) => ({ ...current, [id]: { ...(current[id] ?? blankState()), ...change } }));
  const signed = (pence: number) => signedText(pence, movementCopy);
  const amountOf = (group: LineGroup) => group.lines.reduce((sum, line) => sum + signedPence(line), 0);
  const titleOf = (group: LineGroup) => group.lines[0].narrative || copy.noDescription;
  const codeOf = async (response: Response) => (await response.json().catch(() => null) as { error?: { code?: string } } | null)?.error?.code;
  // Where the keyboard goes once the row it was on has left. An effect, so the new list is already on the page, and only
  // when the focus was lost with the row: whoever moved on meanwhile, to «Deshacer» for example, stays where they are.
  const [landing, setLanding] = useState<{ find?: () => HTMLElement | null | undefined } | null>(null);
  useEffect(() => {
    if (!landing) return;
    const active = document.activeElement;
    if (active && active !== document.body && !active.matches(":disabled")) return;
    (landing.find?.() ?? top.current)?.focus();
  }, [landing]);

  /** The focus goes to the row now at that place, or to the last one. */
  const focusRow = (at: number) => setLanding({ find: () => {
    const rows = top.current?.querySelectorAll<HTMLElement>("[data-testid='review-line'] button");
    return top.current?.querySelectorAll("[data-testid='review-line']")[at]?.querySelector<HTMLElement>("button") ?? rows?.[rows.length - 1];
  } });

  const show = (id: string | null) => {
    setOpen(id);
    if (id) requestAnimationFrame(() => document.getElementById(`line-${id}`)?.focus());
  };

  // After one answered by hand the next one opens. An effect, so `groups` is already the new list: the row that took the
  // place of the one just filed. One with a proposal has its «Confirm» in sight and is left closed.
  const [advance, setAdvance] = useState<{ at: number } | null>(null);
  useEffect(() => {
    if (!advance) return;
    const next = groups[advance.at];
    if (next && !next.proposal && canEdit) show(next.id);
    else focusRow(advance.at);
    setAdvance(null);
  }, [advance]);

  // A link to one line opens it, once; it may be further down than what was read first.
  const looking = useRef(asked);
  const [sorted, setSorted] = useState(false);
  useEffect(() => {
    if (!queue || !looking.current) return;
    const found = groups.find((group) => group.lines.some((item) => item.movementId === looking.current));
    if (!found && queue.lines.length < queue.total && shown < MAX_LIMIT) { setShown(MAX_LIMIT); return; }
    looking.current = undefined;
    if (!found) setSorted(queue.lines.length >= queue.total);
    else if (found.proposal || !canEdit) setLanding({ find: () => {
      const row = top.current?.querySelector<HTMLElement>(`[data-movement="${found.id}"]`);
      row?.scrollIntoView({ block: "center" });
      return row?.querySelector<HTMLElement>("button");
    } });
    else show(found.id);
  }, [queue]);

  const propose = async (id: string) => {
    const text = stateOf(id).text.trim();
    if (!text || text.length > 200) { patch(id, { error: copy.errors.text, late: false }); return; }
    setBusy(id);
    try {
      const response = await fetch(`${api}/review/${id}/proposal`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ text, locale }) });
      if (!response.ok) {
        const code = await codeOf(response);
        patch(id, { error: reviewErrorText(code, copy), late: code === "AI_TIMEOUT", proposal: null });
        return;
      }
      patch(id, { proposal: await response.json() as ReviewProposal, interest: "", error: null });
    } catch {
      patch(id, { error: copy.errors.generic, late: false });
    } finally {
      setBusy(null);
    }
  };

  const apply = async (group: LineGroup, choice: ReviewChoice, options: { ruleText?: string | null; proposal?: "accepted" | "changed" | null }) => {
    const { id } = group;
    const at = groups.indexOf(group);
    const byHand = open === id;
    const pay = choice.kind === "category" ? payAtRisk(queue?.owed ?? [], group.lines, copy) : [];
    if (pay.length > 0 && !await confirm({
      title: copy.twiceTitle, body: fill(copy.twiceBody, { what: pay.map(({ source, itemId, label }) => choiceText({ kind: "invoice", source, itemId }, label, copy, locale)).join(copy.twiceAnd) }),
      confirmLabel: copy.twiceGoOn, cancelLabel: copy.twiceBack, tone: "danger",
    })) return;
    const sale = choice.kind === "category" ? saleAtRisk(queue?.owed ?? [], group.lines) : undefined;
    if (sale && !await confirm({
      title: copy.twiceTitle, body: fill(copy.twiceBodySale, { what: sale.label }), confirmLabel: copy.twiceGoOn, cancelLabel: copy.twiceBack, tone: "danger",
    })) return;
    setBusy(id);
    setResult(null);
    // An answer that is about one payment only (an invoice, a loan, a transfer) never goes to the rest of its row.
    const targets = forMany(choice) ? group.lines : group.lines.slice(0, 1);
    let rule: KeptRule | null = null;
    let transferGroupId: string | null = null;
    let failure: string | null = null;
    const done: string[] = [];
    try {
      for (const line of targets) {
        const response = await fetch(`${api}/review/${line.movementId}`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ choice, ...options }) });
        if (!response.ok) { failure = reviewErrorText(await codeOf(response), copy); break; }
        const saved = await response.json() as { rule: KeptRule | null; transferGroupId: string | null };
        rule ??= saved.rule;
        transferGroupId ??= saved.transferGroupId;
        done.push(line.movementId);
      }
    } catch {
      failure = copy.errors.generic;
    }
    setBusy(null);
    // The row that stays is called after its first line still waiting, so the reason is told there.
    if (failure) patch(targets[done.length].movementId, { error: failure, late: false });
    if (done.length > 0) {
      const headingName = choice.kind === "category" ? group.proposal?.choice.kind === "category" && group.proposal.choice.headingId === choice.headingId ? group.proposal.label
        : [...headings.map((heading) => [heading.id, heading.displayName]), ...group.lines[0].answers.map((answer) => (answer.kind === "heading" ? [answer.headingId, answer.label] : []))].find(([headingId]) => headingId === choice.headingId)?.[1] ?? "" : "";
      setKept(rule ? { ...rule, movementId: id, headingName } : null);
      setLinked(choice.kind === "transfer" && transferGroupId ? { transferGroupId, accountName: accounts.find((account) => account.id === choice.accountId)?.name ?? group.proposal?.label ?? "" } : null);
      setLinkedError(null);
      setRuleDraft(null);
      setRuleError(null);
      setLines((current) => { const next = { ...current }; delete next[id]; return next; });
      setOpen(null);
      const owed = choice.kind === "invoice" ? queue?.owed?.find((item) => item.source === choice.source && item.itemId === choice.itemId) : undefined;
      // A line that paid more than was left to pay is still in the list for the rest.
      if (undoable(choice) && !(owed && Math.abs(owed.leftPence) < group.lines[0].amountPence)) {
        const place = choice.kind === "category" ? headingName : choiceText(choice, owed?.label ?? "", copy, locale);
        const next: FiledGroup = { group, before: failure ? targets[done.length].movementId : groups[at + 1]?.id ?? null, place, choice, movementIds: done, ruleId: rule?.id ?? null, rulesBefore: rulesOn.current };
        setFiled((current) => [...current.filter((item) => item.group.id !== id), next]);
        setAnnounced(fill(copy.filedAs, { line: titleOf(group), place }));
        if (rule) void rememberRules();
      } else toast.show({ message: copy.filed });
    }
    await load();
    // The row is gone: on to the one that took its place.
    if (failure) return;
    if (byHand) setAdvance({ at });
    else focusRow(at);
  };

  /** Confirms a proposed answer; the owner's own words count as having changed the one that was marked. */
  const confirmOne = (group: LineGroup, proposal: Pick<ReviewProposal, "choice" | "ruleText">) => {
    const state = stateOf(group.id);
    let { choice } = proposal;
    if (needsMore(choice)) { patch(group.id, { error: copy.errors.transferCategory, late: false }); return; }
    if (choice.kind === "loan" && state.interest.trim()) {
      // Left empty, the server puts what is still owed to the loan and the rest to interest.
      try {
        choice = { ...choice, interestPence: parsePounds(state.interest.trim()) };
      } catch {
        patch(group.id, { error: copy.errors.loanSplit, late: false });
        return;
      }
    }
    void apply(group, choice, { ruleText: choice.kind === "category" ? proposal.ruleText : undefined, proposal: "accepted" });
  };

  const lastTogether = useRef<NonNullable<ReviewQueue["proposals"]>>({});
  const together = sureTogether(groups).filter((group) => !stateOf(group.id).proposal);
  const count = together.reduce((sum, group) => sum + group.lines.length, 0);
  const confirmAll = async () => {
    const sent = together;
    // The answers are in sight and «Undo» takes them all back; one it cannot take back is asked about first.
    if (!sent.every((group) => undoable(group.proposal!.choice)) && !await confirm({
      title: fill(copy.allTitle, { count }), tone: "default", confirmLabel: fill(copy.confirmAll, { count }), cancelLabel: copy.cancel,
      body: (
        <ul className={styles.summary} tabIndex={0}>
          {sent.map((group) => (
            <li key={group.id}>
              <span className={styles.main}>
                <span className={styles.name}>{titleOf(group)}{group.lines.length > 1 && <span className={styles.count}>{fill(copy.alike, { count: group.lines.length })}</span>}</span>
                <span>{choiceText(group.proposal!.choice, group.proposal!.label, copy, locale)}</span>
              </span>
              <span className={styles.amount}><SignedAmount pence={amountOf(group)} copy={movementCopy} /></span>
            </li>
          ))}
        </ul>
      ),
    })) return;
    setBusy("all");
    lastTogether.current = Object.fromEntries(sent.flatMap((group) => group.lines.map((line) => [line.movementId, group.proposal!])));
    setKept(null);
    setLinked(null);
    try {
      const body = { lines: sent.flatMap((group) => group.lines.map((line) => ({ movementId: line.movementId, choice: group.proposal!.choice }))) };
      const response = await fetch(`${api}/review/confirm`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) });
      if (!response.ok) throw new Error("confirm");
      const { results } = await response.json() as { results: TogetherResult[] };
      const names = new Map(sent.flatMap((group) => group.lines.map((line) => [line.movementId, titleOf(group)])));
      setResult({
        done: results.filter((item) => item.ok).length, total: results.length,
        filed: body.lines.filter((line) => results.some((item) => item.ok && item.movementId === line.movementId)),
        failures: results.filter((item) => !item.ok).map((item) => `${names.get(item.movementId) ?? ""}: ${reviewErrorText(item.code, copy)}`),
      });
    } catch {
      setResult({ done: 0, total: count, failures: [copy.errors.generic], filed: [] });
    } finally {
      setBusy(null);
    }
    await load();
    setLanding({});
  };

  const saveRuleText = async () => {
    if (!kept || ruleDraft === null) return;
    setBusy("rule");
    try {
      const response = await fetch(`${api}/review/rules/${kept.id}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ movementId: kept.movementId, text: ruleDraft }) });
      if (!response.ok) { setRuleError(reviewErrorText(await codeOf(response), copy)); return; }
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
      ruleTakenAway(kept.id);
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
      if (!response.ok) { setLinkedError(reviewErrorText(await codeOf(response), copy)); return; }
      setLinked(null);
      toast.show({ message: copy.transferUndone });
      await load();
    } catch {
      setLinkedError(copy.errors.generic);
    } finally {
      setBusy(null);
    }
  };

  /** Puts filed lines back to wait, through the same routes the rest of the app uses; how many went back and why one did not. */
  const sendBack = async (lines: readonly Filed[]): Promise<{ done: Set<string>; failure: string | null }> => {
    const done = new Set<string>();
    for (const { movementId, choice } of lines) {
      try {
        if (choice.kind === "invoice") {
          // The payment comes off the invoice, which is owed again, and the line waits.
          const off = await fetch(`${api}/bank/allocations`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ movementId, parts: [{ source: choice.source, itemId: choice.itemId, amountPence: 0 }] }) });
          if (!off.ok) return { done, failure: reviewErrorText(await codeOf(off), copy) };
          done.add(movementId);
          continue;
        }
        const [path, body] = choice.kind === "category" ? [`statement-imports/tray/${movementId}`, { headingId: null }] : [`bank/movements/${movementId}/kind`, { kind: "ordinary" }];
        const response = await fetch(`${api}/${path}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(body) });
        if (!response.ok) return { done, failure: reviewErrorText(await codeOf(response), copy) };
        done.add(movementId);
      } catch {
        return { done, failure: copy.errors.generic };
      }
    }
    return { done, failure: null };
  };

  /** «Deshacer» of one row: the line waits again as it was, and the rule the tap kept goes with it. */
  const undoFiled = async (item: FiledGroup) => {
    const { id } = item.group;
    setBusy(id);
    setFiledErrors((current) => { const next = { ...current }; delete next[id]; return next; });
    // The rule first: were it to fail halfway, no rule is left filing lines on its own by a mistaken tap.
    let failure: string | null = null;
    if (item.ruleId && item.rulesBefore && !item.rulesBefore.has(item.ruleId)) {
      const off = (await readRules())?.filter((rule) => !rule.isActive && item.rulesBefore!.has(rule.id)).map((rule) => rule.id) ?? null;
      const turn = async (ruleId: string, isActive: boolean) => {
        try { return (await fetch(`${api}/bank/rules/${ruleId}`, { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ isActive }) })).ok; } catch { return false; }
      };
      if (off === null || !await turn(item.ruleId, false)) failure = copy.errors.generic;
      else for (const ruleId of off) if (!await turn(ruleId, true)) failure = copy.errors.generic;
    }
    const back = failure ? null : await sendBack(item.movementIds.map((movementId) => ({ movementId, choice: item.choice })));
    failure ??= back!.failure;
    setBusy(null);
    if (failure) { setFiledErrors((current) => ({ ...current, [id]: failure! })); await load(); return; }
    if (item.group.proposal) setRestored((current) => ({ ...current, ...Object.fromEntries(item.movementIds.map((movementId) => [movementId, item.group.proposal!])) }));
    setFiled((current) => current.filter((other) => other !== item));
    if (item.ruleId && item.rulesBefore && !item.rulesBefore.has(item.ruleId)) ruleTakenAway(item.ruleId);
    // Without knowing which rules were on, the notice stays, with its own «Quitar la regla».
    if (kept?.id === item.ruleId && item.rulesBefore) setKept(null);
    setAnnounced("");
    toast.show({ message: copy.undone });
    void rememberRules();
    await load();
    setLanding({ find: () => top.current?.querySelector<HTMLElement>(`[data-movement="${id}"] button`) });
  };

  /** «Deshacer» of «Confirmar N seguras»: it kept no rules, so only the lines go back. */
  const undoTogether = async () => {
    if (!result) return;
    setBusy("all");
    const { done, failure } = await sendBack(result.filed);
    const proposals = lastTogether.current;
    setRestored((current) => ({ ...current, ...Object.fromEntries(Object.entries(proposals).filter(([movementId]) => done.has(movementId))) }));
    setBusy(null);
    if (failure) setResult({ ...result, filed: result.filed.filter(({ movementId }) => !done.has(movementId)), failures: [`${fill(copy.undoPartial, { done: done.size, total: result.filed.length })} ${failure}`] });
    else { setResult(null); toast.show({ message: copy.undone }); }
    await load();
    setLanding({});
  };

  const undo = async (id: string) => {
    setBusy(id);
    setUndoError(null);
    try {
      const response = await fetch(`${api}/review/${id}/undo`, { method: "POST" });
      if (!response.ok) { setUndoError(reviewErrorText(await codeOf(response), copy)); return; }
      toast.show({ message: copy.undone });
      await load();
    } catch {
      setUndoError(copy.errors.generic);
    } finally {
      setBusy(null);
    }
  };

  const remove = async (group: LineGroup) => {
    const line = `${titleOf(group)}, ${signed(amountOf(group))}`;
    if (!await confirm({ title: copy.deleteTitle, body: fill(copy.deleteBody, { line }), confirmLabel: copy.delete, cancelLabel: copy.cancel, tone: "danger" })) return;
    setBusy(group.id);
    try {
      const response = await fetch(`${api}/statement-imports/tray/${group.id}`, { method: "DELETE" });
      if (!response.ok) { patch(group.id, { error: reviewErrorText(await codeOf(response), copy), late: false }); return; }
      setOpen(null);
      toast.show({ message: copy.deleted });
      await load();
      setLanding({});
    } catch {
      patch(group.id, { error: copy.errors.generic, late: false });
    } finally {
      setBusy(null);
    }
  };

  const row = (group: LineGroup) => {
    const { id, proposal } = group;
    const state = stateOf(id);
    const [line] = group.lines;
    const many = group.lines.length > 1;
    const title = titleOf(group);
    const context = `${title}, ${signed(amountOf(group))}`;
    const hidden = <span className="sr-only"> {context}</span>;
    const isOpen = open === id;
    const disabled = busy !== null;
    // A loan shows its split, and a transfer its missing category, before anything is written.
    const more = proposal !== null && (proposal.choice.kind === "loan" || needsMore(proposal.choice));
    const why = !proposal ? null : proposal.basis === "reader" || proposal.basis === "invoice" ? null : copy.basis[proposal.basis];
    const dates = many ? `${formatDate(group.lines.at(-1)!.date, locale)} – ${formatDate(line.date, locale)}` : formatDate(line.date, locale);
    const classifying = !proposal && group.lines.some((item) => queue?.classifying?.includes(item.movementId));
    const answers = !proposal && canEdit && !isOpen ? rowAnswers(group, queue?.owed ?? []) : [];
    const text = (
      <>
        <span className={styles.name}>{title}{many && <span className={styles.count}>{fill(copy.alike, { count: group.lines.length })}</span>}</span>
        <span className={styles.amount}><SignedAmount pence={amountOf(group)} copy={movementCopy} /></span>
        <span className={styles.meta}>
          {dates}
          {line.ofPence !== undefined && <> · <span className={styles.note} data-testid="review-rest">{fill(copy.rest, { amount: formatMoney(line.ofPence) })}</span></>}
          {queue?.tooBig?.includes(id) && <> · <span className={styles.note} data-testid="review-too-big">{copy.tooBig}</span></>}
          {queue?.mayPay?.includes(id) && proposal?.choice.kind !== "invoice" && <> · <span className={styles.note} data-testid="review-may-pay">{copy.mayPay}</span></>}
          {classifying && queue?.readerOnline && <> · <span data-testid="review-classifying">{copy.classifying}</span></>}
        </span>
      </>
    );
    return (
      <li className={proposal ? styles.row : `${styles.row} ${styles.bare}`} key={id} data-testid="review-line" data-movement={id} aria-busy={busy === id || undefined}>
        {proposal || !canEdit ? <div className={styles.line}>{text}</div> : (
          // Nothing to confirm: the whole row is the way in.
          <div className={styles.bareHead}>
            <button type="button" className={`${styles.line} ${styles.open}`} disabled={disabled} aria-expanded={isOpen} aria-controls={isOpen ? `line-${id}` : undefined} onClick={() => show(isOpen ? null : id)}>
              <span className="sr-only">{copy.choose}: </span>
              {text}
              <svg className={styles.chevron} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            {answers.length > 0 && (
              <div role="group" aria-label={copy.quickAnswers} className={styles.rowAnswers}>
                {answers.map(({ headingId, label }) => <button key={headingId} type="button" className={styles.option} title={label} disabled={disabled} onClick={() => void apply(group, { kind: "category", headingId }, { proposal: null })}>{label}{hidden}</button>)}
              </div>
            )}
          </div>
        )}
        {proposal && (
          <p className={styles.answer} data-testid="review-answer" data-sure={proposal.sure}>
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d={proposal.sure ? "M12 21a9 9 0 100-18 9 9 0 000 18zM8 12.5l3 3 5-6" : "M12 21a9 9 0 100-18 9 9 0 000 18zM9.5 9.5a2.5 2.5 0 113.6 2.2c-.7.4-1.1.9-1.1 1.8M12 16.5v.01"} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className={styles.answerText}>
              {!proposal.sure && <><span className={styles.note}>{copy.unsure}</span> </>}
              <strong><span className="sr-only">{copy.proposed}: </span>{choiceText(proposal.choice, proposal.label, copy, locale)}</strong>
              {why && <span className={styles.meta}> · {why}</span>}
            </span>
          </p>
        )}
        {proposal && canEdit && (
          <div className={styles.actions}>
            {!(isOpen && more) && <Button busy={busy === id} busyLabel={copy.saving} disabled={disabled} onClick={() => (more ? show(id) : confirmOne(group, proposal))}>{more ? copy.complete : copy.confirm}{hidden}</Button>}
            <Button variant="quiet" disabled={disabled} aria-expanded={isOpen} aria-controls={isOpen ? `line-${id}` : undefined} onClick={() => show(isOpen ? null : id)}>{isOpen ? copy.close : copy.other}{hidden}</Button>
          </div>
        )}
        {isOpen && canEdit && (
          <LinePanel id={`line-${id}`} group={group} pending={more ? proposal : null} state={state} patch={(change) => patch(id, change)} copy={copy} locale={locale}
            headings={headings} accounts={accounts} transferHeading={transferHeading} loading={!optionsRead} aiEnabled={queue!.aiEnabled} gst={queue!.gst ?? false} owed={queue!.owed ?? []} busy={busy === id} disabled={disabled} context={context}
            onApply={(choice) => void apply(group, choice, { proposal: proposal || state.proposal ? "changed" : null })}
            onConfirm={(chosen) => confirmOne(group, chosen)} onPropose={() => void propose(id)}
            onApart={() => { const key = queue?.alike?.[id]; if (key) setApart((current) => new Set([...current, key])); show(null); }} onDelete={() => void remove(group)} />
        )}
        {state.error && (
          <div className={styles.wide}>
            <Notice tone="error" action={state.late ? <Button busy={busy === id} busyLabel={copy.proposing} disabled={disabled} onClick={() => void propose(id)}>{copy.askAgain}{hidden}</Button> : undefined}>{state.error}</Notice>
          </div>
        )}
      </li>
    );
  };

  if (loadError && !queue) return <ErrorState title={copy.loadErrorTitle} body={copy.loadError} retry={{ label: ui.states.retry, onClick: () => void load() }} />;
  if (!queue) return <LoadingState label={ui.states.loadingDefault} />;
  return (
    <div className={styles.stack} ref={top} tabIndex={-1} data-testid="pending-lines">
      <p className="sr-only" role="status">{announced}</p>
      {sorted && <Notice tone="info">{copy.alreadySorted}</Notice>}
      {!canEdit && limit === undefined && <Notice tone="info">{copy.readOnly}</Notice>}
      {result && (
        <Notice tone={result.failures.length === 0 ? "success" : "warning"} action={canEdit && result.filed.length > 0 ? <Button variant="quiet" busy={busy === "all"} disabled={busy !== null} onClick={() => void undoTogether()}>{copy.undo}<span className="sr-only">: {fill(copy.allDone, { count: result.filed.length })}</span></Button> : undefined}>
          {result.failures.length === 0 ? (result.done === 1 ? copy.confirmedOne : fill(copy.confirmedMany, { count: result.done })) : fill(copy.someDone, { done: result.done, total: result.total })}
          {result.failures.length > 0 && <ul className={styles.failures}>{result.failures.map((failure, index) => <li key={index}>{failure}</li>)}</ul>}
        </Notice>
      )}
      {canEdit && count > 1 && (
        <div className={styles.bar}>
          <Button variant="primary" busy={busy === "all"} busyLabel={copy.saving} disabled={busy !== null} onClick={() => void confirmAll()}>{fill(copy.confirmAll, { count })}</Button>
        </div>
      )}
      {canEdit && groups.some((group) => !group.proposal) && <p className={styles.muted}>{copy.tapHint}{!queue.readerOnline && waitingForReader ? <> <span data-testid="review-classifying-later">{copy.classifyingLater}</span></> : null}</p>}
      <section aria-label={fill(copy.region, { count: queue.total })}>
        {groups.length + filed.length > 0 ? (
          <ul className={styles.list}>
            {withFiled(groups, filed).map((item) => ("group" in item ? (
              <FiledLine key={`filed-${item.group.id}`} title={titleOf(item.group)} place={item.place} pence={item.group.lines.filter((line) => item.movementIds.includes(line.movementId)).reduce((sum, line) => sum + signedPence(line), 0)}
                copy={copy} amounts={movementCopy} busy={busy === item.group.id} disabled={busy !== null} error={filedErrors[item.group.id] ?? null} ruled={item.ruleId !== null} onUndo={() => void undoFiled(item)}
                onGone={() => setFiled((current) => current.filter((other) => other !== item))} />
            ) : row(item)))}
          </ul>
        )
          : limit === undefined ? <EmptyState title={copy.emptyTitle} body={copy.empty} /> : null}
      </section>
      {/* Under the list, so it does not jump as a line is filed. */}
      {linked && (
        <Notice tone="success" action={<Button variant="quiet" busy={busy === "transfer"} disabled={busy !== null} onClick={() => void undoTransfer()}>{copy.undoTransfer}</Button>}>
          {fill(copy.transferLinked, { account: linked.accountName })}
          {linkedError && <p className={styles.muted}>{linkedError}</p>}
        </Notice>
      )}
      {kept && (
        <Notice tone="info" action={ruleDraft === null ? (
          <div className="lh-row-actions">
            <Button variant="quiet" disabled={busy !== null} onClick={() => setRuleDraft(kept.descriptionContains)}>{copy.changeRule}</Button>
            <Button variant="quiet" disabled={busy !== null} onClick={() => void removeRule()}>{copy.removeRule}</Button>
          </div>
        ) : undefined}>
          {fill(copy.ruleKept, { text: kept.descriptionContains, heading: kept.headingName })}
          {ruleDraft !== null && (
            <form className={styles.ask} noValidate onSubmit={(event) => { event.preventDefault(); void saveRuleText(); }}>
              <Field label={copy.ruleText} hint={copy.ruleTextHint} error={ruleError}>
                {(control) => <TextInput {...control} value={ruleDraft} maxLength={200} autoComplete="off" onChange={(event) => setRuleDraft(event.target.value)} />}
              </Field>
              <Button variant="primary" type="submit" busy={busy === "rule"} disabled={busy !== null}>{copy.saveRule}</Button>
            </form>
          )}
          {ruleError && ruleDraft === null && <p className={styles.muted}>{ruleError}</p>}
        </Notice>
      )}
      {queue.total > queue.lines.length && (limit === undefined ? (
        <div className={styles.bar}>
          <p className={styles.muted}>{fill(copy.showing, { shown: queue.lines.length, total: queue.total })}</p>
          {shown < MAX_LIMIT && <Button disabled={busy !== null} onClick={() => setShown((current) => Math.min(current + PAGE, MAX_LIMIT))}>{copy.showMore}</Button>}
        </div>
      ) : <div><ButtonLink variant="quiet" href={`/business/${businessId}/movements/review?locale=${locale}`}>{fill(copy.seeAll, { count: queue.total })}</ButtonLink></div>)}
      {limit === undefined && <PlacedLines queue={queue} copy={copy} locale={locale} canEdit={canEdit} busy={busy !== null} error={undoError} amounts={movementCopy} onUndo={(id) => void undo(id)} />}
    </div>
  );
}

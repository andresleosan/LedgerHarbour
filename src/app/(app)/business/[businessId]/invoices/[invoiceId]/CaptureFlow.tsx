"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import type { AccountHeading } from "@/modules/accounting/heading-service";
import { formatPence } from "@/modules/accounting/money";
import { guideEntry, type FieldGuideEntry } from "@/modules/documents/field-guide";
import type { GstTreatment } from "@/modules/gst/contract";
import { formatDate, formatMoney } from "@/ui/format";
import {
  AmountInput, Button, ButtonLink, CategoryPicker, ChoiceCards, DateQuick, DocumentViewer, Field, GuidedStep, Notice, PageHeader, SegmentedChoice,
  StickyActions, WhereToFind, fillText, useCaptureText, useToast,
} from "@/ui/primitives";

import { CheckAnswers, type CheckAnswerRow } from "./CheckAnswers";
import { FieldInput } from "./FieldInput";
import { ReviewFieldCard } from "./ReviewFieldCard";
import styles from "./capture.module.css";
import {
  accountsFor, answerFromStored, blockingFields, cardsFor, confirmableFields, isPending, isRequired, manualSteps, paperWarnings, paymentFrom, problemWith,
  proposedPayment, rememberRecent, resumeIndex, warningsFor, type InvoicePaper, type PaymentAnswer, type ReaderWarning, type StepId,
} from "./capture-shared";
import {
  codingMessageFor, gstMessageFor, ISO_DAY, messageForError, paymentMessageFor, penceOf, type ApprovalReason, type FieldKey, type Invoice, type Kind, type MoneyAccount, type ReviewPayload,
} from "./review-shared";

export type FlowView = "cards" | "check" | "manual" | "done";
type EditTarget = StepId | "kind";

export interface CaptureFlowProps {
  businessId: string;
  invoiceId: string;
  payload: ReviewPayload;
  headings: AccountHeading[];
  accounts: MoneyAccount[];
  hasOpenYear: boolean;
  locale: SupportedLocale;
  hrefFor(path: string): string;
  initialPaper: InvoicePaper;
  initialView: FlowView;
  /** Keeps the page's copy of the invoice in step with what the flow saved. */
  onInvoice(invoice: Invoice): void;
  onOpenForm(): void;
  onApproved(invoice: Invoice): void;
}

const FIELD_KEYS: FieldKey[] = ["supplier", "invoiceNumber", "invoiceDate", "dueDate", "subtotal", "taxAmount", "total", "currencyReference", "notes"];
const COMMON_TREATMENTS: GstTreatment[] = ["standard", "unregistered_supplier"];
const storage = {
  get(kind: "local" | "session", key: string): string | null { try { return (kind === "local" ? window.localStorage : window.sessionStorage).getItem(key); } catch { return null; } },
  set(kind: "local" | "session", key: string, value: string | null) {
    try { const store = kind === "local" ? window.localStorage : window.sessionStorage; if (value === null) store.removeItem(key); else store.setItem(key, value); } catch { /* private mode: nothing kept */ }
  },
};
const valuesOf = (invoice: Invoice) => Object.fromEntries(FIELD_KEYS.map((field) => [field, invoice[field] ?? ""])) as Record<FieldKey, string>;

/**
 * LH-082, the phone review of an invoice or a receipt. Three ways over the same record: the cards (each read detail
 * confirmed with one tap or changed in place), the one-question-per-screen entry for what is missing, and "Check and
 * approve". Every "Continue" saves; leaving half way keeps a draft the list shows as half done; nothing is approved
 * without the owner's last tap.
 */
export function CaptureFlow(props: CaptureFlowProps) {
  const { businessId, invoiceId, payload, headings, accounts, hasOpenYear, locale, hrefFor, onInvoice, onOpenForm, onApproved } = props;
  const { capture } = useCaptureText();
  const copy = messages[locale].invoices;
  const gstCopy = messages[locale].purchases.gst;
  const groupLabels = messages[locale].workbookSettings.groups;
  const toast = useToast();

  const [invoice, setInvoice] = useState<Invoice>(payload.invoice);
  const [values, setValues] = useState<Record<FieldKey, string>>(() => valuesOf(payload.invoice));
  const [drafts, setDrafts] = useState<Partial<Record<FieldKey, string>>>({});
  const [warnings, setWarnings] = useState<ReaderWarning[]>(payload.warnings ?? []);
  const [kind, setKind] = useState<Kind>(payload.kind ?? "invoice");
  const [paper, setPaperState] = useState<InvoicePaper>(props.initialPaper);
  const split = payload.coding.length > 1;
  const [headingId, setHeadingId] = useState(payload.coding[0]?.headingId ?? payload.suggestedHeadingId ?? "");
  const [treatment, setTreatment] = useState<GstTreatment | "">(payload.coding[0]?.gstTreatment ?? "");
  const [codingSaved, setCodingSaved] = useState(payload.coding.length > 0);
  const [answer, setAnswer] = useState<PaymentAnswer>("");
  const [accountId, setAccountId] = useState("");
  const [paidOn, setPaidOn] = useState("");
  const [amount, setAmount] = useState("");
  const [view, setView] = useState<FlowView>(props.initialView);
  const [steps, setSteps] = useState<StepId[]>([]);
  const [stepIndex, setStepIndex] = useState(0);
  const [edit, setEdit] = useState<EditTarget | null>(null);
  const [filter, setFilter] = useState<"pending" | "all">("pending");
  const [busy, setBusy] = useState<"field" | "all" | "approve" | "save" | null>(null);
  const [stepError, setStepError] = useState<string | null>(null);
  const [flowError, setFlowError] = useState<string | null>(null);
  const [codingError, setCodingError] = useState<string | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [reasons, setReasons] = useState<ApprovalReason[]>([]);
  const [readLines, setReadLines] = useState<{ description: string; quantity: number }[]>([]);
  const [, setRenderTick] = useState(0);
  const [suppliers, setSuppliers] = useState<string[]>([]);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [announce, setAnnounce] = useState("");
  const [offline, setOffline] = useState(false);
  const focusAfter = useRef<string | null>(null);
  const viewHeading = useRef<HTMLHeadingElement>(null);

  const draftKey = `lh-capture-draft:${invoiceId}`;
  const stepsKey = `lh-capture-steps:${invoiceId}`;
  const paymentKey = `lh-capture-payment:${invoiceId}`;
  const recentKey = `lh-recent-headings:${businessId}`;

  const answered = useMemo(() => ({ category: headingId !== "" || split, gstTreatment: treatment !== "", payment: answer !== "" }), [headingId, split, treatment, answer]);
  const label = (field: string) => (capture.fields[paper] as Record<string, { label: string }>)[field]?.label ?? (capture.fields.invoice as Record<string, { label: string }>)[field]?.label ?? field;
  const words = (field: string) => (capture.fields[paper] as Record<string, { label: string; question: string; hint: string; where: string }>)[field] ?? (capture.fields.invoice as Record<string, { label: string; question: string; hint: string; where: string }>)[field];
  const entryFor = (field: string): FieldGuideEntry => guideEntry(paper, field) ?? guideEntry("invoice", field)!;
  const offered = headings.filter((heading) => (heading.isActive && heading.blockedReason === null) || heading.id === headingId);

  // ---- Setup: the paper kind remembered for this invoice, the payment draft, the suppliers and the recent categories.
  useEffect(() => {
    storage.set("local", `lh-paper:${invoiceId}`, props.initialPaper);
    const recent = storage.get("local", recentKey);
    if (recent) try { setRecentIds((JSON.parse(recent) as string[]).filter((id) => typeof id === "string")); } catch { /* ignore */ }
    const stored = storage.get("session", paymentKey);
    const paidAccount = accounts.find((account) => account.id === invoice.paidAccountId);
    if (stored) {
      try {
        const saved = JSON.parse(stored) as { answer: PaymentAnswer; accountId: string; paidOn: string; amount: string };
        setAnswer(saved.answer); setAccountId(saved.accountId); setPaidOn(saved.paidOn); setAmount(saved.amount);
      } catch { /* ignore */ }
    } else if (invoice.paymentStatus) {
      setAnswer(answerFromStored(invoice.paymentStatus, paidAccount));
      setAccountId(invoice.paidAccountId ?? ""); setPaidOn(invoice.paidOn ?? ""); setAmount(invoice.amountDebited ?? "");
    }
    let active = true;
    void fetch(`/api/businesses/${businessId}/contacts`).then(async (response) => {
      if (!response.ok) return;
      const result = await response.json() as { contacts?: { name: string; kind?: string }[] };
      if (active) setSuppliers((result.contacts ?? []).filter((contact) => contact.kind !== "customer").map((contact) => contact.name));
    }).catch(() => undefined);
    return () => { active = false; };
    // (once per invoice)
  }, [invoiceId]);

  // The payment answer is kept on this phone until approval sends it (the server only stores it then).
  useEffect(() => {
    if (answer === "" && !accountId && !paidOn && !amount) return;
    storage.set("session", paymentKey, JSON.stringify({ answer, accountId, paidOn, amount }));
  }, [answer, accountId, paidOn, amount, paymentKey]);

  // What still blocks approval on the server (lines, GST), read again after each coding save and on the summary.
  const [reasonsTick, setReasonsTick] = useState(0);
  useEffect(() => {
    let active = true;
    void fetch(`/api/invoices/${invoiceId}/lines`).then(async (response) => {
      if (!response.ok) return;
      const result = await response.json() as { reasons?: ApprovalReason[]; lines?: { description: string; quantity: number }[] };
      if (active) { setReasons(result.reasons ?? []); setReadLines(result.lines ?? []); }
    }).catch(() => undefined);
    return () => { active = false; };
  }, [invoiceId, reasonsTick]);

  // ---- The address keeps the place: reloading resumes the same screen.
  const setUrl = useCallback((next: FlowView) => {
    const url = new URL(window.location.href);
    url.searchParams.delete("mode");
    url.searchParams.delete("view");
    if (next === "manual") url.searchParams.set("mode", "manual");
    if (next === "check" || next === "cards") url.searchParams.set("view", next);
    url.searchParams.set("paper", paper);
    window.history.replaceState(window.history.state, "", url);
  }, [paper]);

  const go = (next: FlowView, focus: string | null = "heading") => {
    focusAfter.current = focus;
    setView(next);
    setEdit(null);
    setStepError(null);
    if (next !== "done") setUrl(next);
  };

  // Focus moves are asked for before a screen change and done once the new screen is drawn.
  useEffect(() => {
    const target = focusAfter.current;
    if (!target) return;
    focusAfter.current = null;
    requestAnimationFrame(() => {
      if (target === "heading") { viewHeading.current?.focus(); return; }
      // A card: its main action ("Looks right", or "Fill in" when it is empty), else its title.
      const element = target.startsWith("card:")
        ? document.querySelector<HTMLElement>(`[data-card="${target.slice(5)}"] [data-card-primary]`) ?? document.querySelector<HTMLElement>(`[data-card="${target.slice(5)}"] h3`)
        : document.querySelector<HTMLElement>(target);
      element?.focus();
      element?.scrollIntoView({ block: "center", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    });
  });

  // ---- Sending. A lost connection keeps the answer on this phone and sends it when the phone is back online.
  const send = async (body: Record<string, unknown>): Promise<{ invoice: Invoice } | { code: string }> => {
    try {
      const response = await fetch(`/api/invoices/${invoiceId}/review`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json() as Invoice & { error?: { code?: string } };
      if (!response.ok) return { code: result.error?.code ?? "REVIEW_FAILED" };
      return { invoice: result };
    } catch {
      return { code: "NETWORK_ERROR" };
    }
  };

  const keepOffline = (fields: Partial<Record<FieldKey, string>>) => {
    const stored = storage.get("session", draftKey);
    const previous = stored ? JSON.parse(stored) as Partial<Record<FieldKey, string>> : {};
    storage.set("session", draftKey, JSON.stringify({ ...previous, ...fields }));
    setValues((current) => ({ ...current, ...fields }));
    setOffline(true);
  };

  useEffect(() => {
    const flush = async () => {
      const stored = storage.get("session", draftKey);
      if (!stored) return;
      const fields = JSON.parse(stored) as Partial<Record<FieldKey, string>>;
      if (Object.keys(fields).length === 0) return;
      const result = await send(fields);
      if ("invoice" in result) {
        storage.set("session", draftKey, null);
        applySaved(result.invoice, Object.keys(fields) as FieldKey[]);
        setOffline(false);
        toast.show({ message: capture.errors.sentLater });
      }
    };
    void flush();
    window.addEventListener("online", flush);
    return () => window.removeEventListener("online", flush);
    // (the listener reads the latest state through closures it does not keep)
  }, [draftKey]);

  const applySaved = (saved: Invoice, fields: FieldKey[]) => {
    setInvoice(saved);
    setValues((current) => ({ ...current, ...Object.fromEntries(fields.map((field) => [field, saved[field] ?? ""])) }));
    setWarnings((current) => current.filter((warning) => !fields.includes(warning.field as FieldKey)));
    setDrafts((current) => { const next = { ...current }; for (const field of fields) delete next[field]; return next; });
    onInvoice(saved);
  };

  const failureText = (code: string) => messageForError(code, copy);

  /** Validates and saves some fields (the owner's answer is now the record: the server marks them checked). */
  const saveFields = async (fields: Partial<Record<FieldKey, string>>): Promise<string | null> => {
    for (const [field, value] of Object.entries(fields) as [FieldKey, string][]) {
      const problem = problemWith(field, value);
      if (problem === "required") return fillText(capture.errors.required, { field: label(field) });
      if (problem === "amount") return fillText(capture.errors.amount, { field: label(field) });
      if (problem === "date") return capture.errors.date;
      if (problem === "currency") return capture.errors.currency;
    }
    const trimmed = Object.fromEntries(Object.entries(fields).map(([field, value]) => [field, (value ?? "").trim()])) as Partial<Record<FieldKey, string>>;
    // A receipt does not ask its currency: it is in pounds unless the owner changes it on the summary.
    if (paper === "receipt" && (values.currencyReference ?? "").trim() === "" && !("currencyReference" in trimmed)) trimmed.currencyReference = "GBP";
    const result = await send(trimmed);
    if ("code" in result) {
      if (result.code === "NETWORK_ERROR") { keepOffline(trimmed); return null; }
      return fillText(capture.review.saveError, { field: Object.keys(trimmed).map(label).join(", ") }) + ` ${failureText(result.code)}`;
    }
    applySaved(result.invoice, Object.keys(trimmed) as FieldKey[]);
    setAnnounce(capture.common.saved);
    // A new total changes what the category carries: send the category again with it.
    if ("total" in trimmed && headingId && !split) void saveCoding(headingId, treatment, result.invoice.total ?? trimmed.total ?? "");
    return null;
  };

  const saveCoding = async (nextHeading: string, nextTreatment: GstTreatment | "", total: string = values.total): Promise<string | null> => {
    if (split) return null;
    setCodingError(null);
    const pence = penceOf(total);
    if (!nextHeading || pence === null || pence <= 0) { setCodingSaved(false); return null; }
    const result = await send({ coding: [{ headingId: nextHeading, amount: formatPence(pence), ...(nextTreatment ? { gstTreatment: nextTreatment } : {}) }] });
    if ("code" in result) {
      const message = codingMessageFor(result.code, copy) ?? gstMessageFor(result.code, gstCopy) ?? failureText(result.code);
      setCodingError(message);
      setCodingSaved(false);
      return message;
    }
    setCodingSaved(true);
    setInvoice(result.invoice);
    onInvoice(result.invoice);
    setReasonsTick((tick) => tick + 1);
    return null;
  };

  const chooseHeading = (id: string) => {
    setHeadingId(id);
    const next = rememberRecent(recentIds, id);
    setRecentIds(next);
    storage.set("local", recentKey, JSON.stringify(next));
    void saveCoding(id, treatment);
  };
  const chooseTreatment = (value: GstTreatment) => { setTreatment(value); void saveCoding(headingId, value); };

  const setPaper = (next: InvoicePaper) => {
    setPaperState(next);
    storage.set("local", `lh-paper:${invoiceId}`, next);
    const url = new URL(window.location.href);
    url.searchParams.set("paper", next);
    window.history.replaceState(window.history.state, "", url);
  };
  const setPaperChoice = async (choice: string) => {
    if (choice === "receipt" || choice === "invoice") setPaper(choice);
    const nextKind: Kind = choice === "credit_note" ? "credit_note" : "invoice";
    if (choice === "credit_note") setPaper("invoice");
    if (nextKind !== kind) {
      setKind(nextKind);
      const result = await send({ kind: nextKind });
      if ("invoice" in result) { setInvoice(result.invoice); onInvoice(result.invoice); }
    }
  };

  const chooseAnswer = (next: string) => {
    const nextAnswer = next as PaymentAnswer;
    setAnswer(nextAnswer);
    setPaymentError(null);
    if (nextAnswer === "account" || nextAnswer === "cash") {
      const proposal = proposedPayment(values, accountsFor(nextAnswer, paper, accounts));
      const allowed = accountsFor(nextAnswer, paper, accounts);
      if (!allowed.some((account) => account.id === accountId)) setAccountId(proposal.accountId);
      if (!paidOn) setPaidOn(proposal.paidOn);
      if (!amount) setAmount(proposal.amount);
    }
  };

  // ---- Values as the owner reads them.
  const currency = (values.currencyReference || "GBP").toUpperCase();
  const display = (field: FieldKey, value: string = values[field]): string => {
    const text = (value ?? "").trim();
    if (text === "") return "";
    if (field === "total" || field === "taxAmount" || field === "subtotal") {
      const pence = penceOf(text);
      return pence !== null && currency === "GBP" ? formatMoney(pence) : `${text} ${currency}`;
    }
    if ((field === "invoiceDate" || field === "dueDate") && ISO_DAY.test(text)) return formatDate(text, locale);
    if (field === "currencyReference") return (capture.currency as Record<string, string>)[text] ?? text;
    return text;
  };
  const warningText = (field: FieldKey): string | undefined => {
    const found = warningsFor(field, warnings);
    if (found.length === 0) return undefined;
    return [...new Set(found.map((warning) => warning.code === "sum_mismatch" && field === "total" ? capture.warnings.sum_mismatch_total : (capture.warnings as Record<string, string>)[warning.code] ?? capture.warnings.document))].join(". ");
  };
  const paperNotes = [...new Set(paperWarnings(warnings).map((warning) => warning.field === "document" ? capture.warnings.document : capture.warnings.lines))];
  // The lines the reader found, as a clue for the category: "2 × A4 paper, 1 × Toner".
  const linesText = readLines.slice(0, 4).map((line) => `${line.quantity && line.quantity !== 1 ? `${line.quantity} × ` : ""}${line.description ?? ""}`.trim()).filter(Boolean).join(", ");

  const cards = cardsFor(paper, values, invoice.confidenceData, warnings);
  const pendingCards = cards.filter((card) => isPending(card.status));
  const confirmable = confirmableFields(paper, values, invoice.confidenceData, warnings);
  const blocking = blockingFields(values, invoice.confidenceData, warnings);
  const emptyRequired = cards.filter((card) => card.status === "unread").length;
  const paymentAccounts = accountsFor(answer, paper, accounts);
  const canPayFromAccount = accounts.some((account) => account.isActive) && hasOpenYear;

  const focusCard = (field: string) => `card:${field}`;
  const nextPendingAfter = (field: FieldKey): string | null => {
    const order = pendingCards.map((card) => card.field).filter((candidate) => candidate !== field);
    return order[0] ? focusCard(order[0]) : "[data-block='category'] h2";
  };

  // ---- Cards.
  const confirmField = async (field: FieldKey) => {
    const problem = await saveFields({ [field]: values[field] });
    if (!problem) { focusAfter.current = nextPendingAfter(field); setAnnounce(fillText(capture.common.looksRightLabel, { field: label(field) })); }
    return problem;
  };
  const changeField = async (field: FieldKey) => {
    const problem = await saveFields({ [field]: drafts[field] ?? values[field] });
    if (!problem) focusAfter.current = nextPendingAfter(field);
    return problem;
  };
  const confirmAll = async () => {
    setBusy("all");
    const problem = await saveFields(Object.fromEntries(confirmable.map((field) => [field, values[field]])));
    setBusy(null);
    if (problem) setFlowError(problem);
    else focusAfter.current = pendingCards.length > confirmable.length ? focusCard(pendingCards.find((card) => !confirmable.includes(card.field))!.field) : "[data-block='category'] h2";
  };

  // ---- The step-by-step entry.
  const startManual = () => {
    const list = manualSteps(paper, values, warnings, answered);
    const chosen = list.length > 0 ? list : (["category", "payment"] as StepId[]);
    setSteps(chosen);
    setStepIndex(0);
    storage.set("session", stepsKey, JSON.stringify(chosen));
    go("manual");
  };
  // Reloading half way resumes at the first question still unanswered.
  useEffect(() => {
    if (props.initialView !== "manual") return;
    const stored = storage.get("session", stepsKey);
    let list: StepId[] = [];
    try { list = stored ? JSON.parse(stored) as StepId[] : []; } catch { list = []; }
    if (list.length === 0) list = manualSteps(paper, values, warnings, answered);
    if (list.length === 0) { go("check"); return; }
    setSteps(list);
    storage.set("session", stepsKey, JSON.stringify(list));
    let skipped: StepId[] = [];
    try { skipped = JSON.parse(storage.get("session", `${stepsKey}:skipped`) ?? "[]") as StepId[]; } catch { skipped = []; }
    const index = resumeIndex(list, values, answered, new Set(skipped));
    if (index >= list.length) go("check");
    else { setStepIndex(index); focusAfter.current = "heading"; }
    // (once, on arrival)
  }, []);

  /** Saves the answer of one question (a field, the category, the GST or the payment); returns an error sentence or null. */
  const saveStep = async (step: EditTarget, options: { skip?: boolean } = {}): Promise<string | null> => {
    if (step === "kind") return null;
    if (step === "category") {
      if (!headingId && !split) return capture.errors.category;
      return saveCoding(headingId, treatment);
    }
    if (step === "gstTreatment") return treatment ? saveCoding(headingId, treatment) : null;
    if (step === "payment") {
      const payment = paymentFrom(answer, accountId, paidOn, amount);
      if (payment === "choose") return capture.errors.choose;
      if (payment === "invalid") return copy.paymentInvalid;
      return null;
    }
    const value = options.skip ? "" : drafts[step] ?? values[step];
    return saveFields({ [step]: value });
  };

  const continueStep = async (step: EditTarget, options: { skip?: boolean } = {}) => {
    setBusy("field"); setStepError(null);
    const problem = await saveStep(step, options);
    setBusy(null);
    if (problem) { setStepError(problem); return; }
    if (options.skip) {
      let skipped: string[] = [];
      try { skipped = JSON.parse(storage.get("session", `${stepsKey}:skipped`) ?? "[]") as string[]; } catch { skipped = []; }
      storage.set("session", `${stepsKey}:skipped`, JSON.stringify([...new Set([...skipped, step])]));
    }
    if (edit) { const back = edit; setEdit(null); focusAfter.current = `[data-check-row="${back}"] button`; setView("check"); setUrl("check"); return; }
    if (stepIndex + 1 >= steps.length) { storage.set("session", stepsKey, null); go("check"); return; }
    focusAfter.current = null;
    setStepIndex((index) => index + 1);
  };
  const backStep = () => {
    setStepError(null);
    if (edit) { const back = edit; setEdit(null); focusAfter.current = `[data-check-row="${back}"] button`; setView("check"); setUrl("check"); return; }
    if (stepIndex === 0) { go("cards"); return; }
    setStepIndex((index) => index - 1);
  };
  const later = async (step?: EditTarget) => {
    // What is on the screen is kept if it is a valid answer; nothing is lost if it is not (it stays in this tab).
    if (step && step !== "kind" && step !== "category" && step !== "gstTreatment" && step !== "payment") {
      const value = drafts[step];
      if (value !== undefined && value.trim() !== "" && problemWith(step, value) === null) await saveFields({ [step]: value });
    }
    window.location.assign(hrefFor(`/business/${businessId}/invoices`));
  };

  // ---- Approval.
  const approve = async () => {
    setFlowError(null); setPaymentError(null); setCodingError(null);
    if (blocking.length > 0) { setFlowError(copy.approvalRequired); go("cards", focusCard(blocking[0])); return; }
    if (!split && !headingId) { setCodingError(capture.errors.category); go("cards", "[data-block='category'] h2"); return; }
    const payment = paymentFrom(answer, accountId, paidOn, amount);
    if (payment === "choose" || payment === "invalid") { setPaymentError(payment === "choose" ? copy.paymentRequired : copy.paymentInvalid); go("cards", "[data-block='payment'] h2"); return; }
    setBusy("approve");
    if (!split && !codingSaved) {
      const problem = await saveCoding(headingId, treatment);
      if (problem) { setBusy(null); go("cards", "[data-block='category'] h2"); return; }
    }
    const result = await send({ action: "approve", payment });
    setBusy(null);
    if ("code" in result) {
      if (result.code === "INVOICE_INVALID_FOR_APPROVAL") { setFlowError(copy.approvalRequired); go("cards", pendingCards[0] ? focusCard(pendingCards[0].field) : "heading"); return; }
      const coding = codingMessageFor(result.code, copy) ?? gstMessageFor(result.code, gstCopy);
      if (coding) { setCodingError(coding); go("cards", "[data-block='category'] h2"); return; }
      const paymentMessage = paymentMessageFor(result.code, copy);
      if (paymentMessage) { setPaymentError(paymentMessage); go("cards", "[data-block='payment'] h2"); return; }
      setFlowError(failureText(result.code));
      return;
    }
    storage.set("session", paymentKey, null);
    storage.set("session", stepsKey, null);
    setInvoice(result.invoice);
    onApproved(result.invoice);
    toast.show({ message: copy.approved });
    focusAfter.current = "heading";
    setView("done");
  };
  const saveWithoutApproving = async () => {
    setBusy("save");
    const problem = headingId && !split ? await saveCoding(headingId, treatment) : null;
    setBusy(null);
    if (problem) { setFlowError(problem); return; }
    toast.show({ message: capture.check.savedOnly });
  };

  // ---- Pieces shared by the cards, the steps and the summary.
  const paperChoice = kind === "credit_note" ? "credit_note" : paper;
  const paperOptions = [{ value: "invoice", label: capture.papers.invoice }, { value: "receipt", label: capture.papers.receipt }, { value: "credit_note", label: copy.kindCreditNote }];
  const treatments = Object.keys(gstCopy.treatments) as GstTreatment[];
  const treatmentCards = (labelledBy?: string) => (
    <div className={styles.controlStack}>
      <ChoiceCards
        name="capture-gst-common" legend={labelledBy ? undefined : capture.bought.gstQuestion} labelledBy={labelledBy} value={COMMON_TREATMENTS.includes(treatment as GstTreatment) ? treatment : ""}
        options={COMMON_TREATMENTS.map((value) => ({ value, label: gstCopy.treatments[value] }))} onChange={(value) => chooseTreatment(value as GstTreatment)}
      />
      <details className={styles.otherCases} open={treatment !== "" && !COMMON_TREATMENTS.includes(treatment as GstTreatment)}>
        <summary>{capture.bought.otherCases}</summary>
        <div className={styles.otherCasesBody}>
          <ChoiceCards
            name="capture-gst-other" legend={capture.bought.otherCases} legendHidden value={treatments.includes(treatment as GstTreatment) && !COMMON_TREATMENTS.includes(treatment as GstTreatment) ? treatment : ""}
            options={treatments.filter((value) => !COMMON_TREATMENTS.includes(value)).map((value) => ({ value, label: gstCopy.treatments[value] }))} onChange={(value) => chooseTreatment(value as GstTreatment)}
          />
        </div>
      </details>
    </div>
  );

  const categoryControl = (labelledBy?: string) => offered.length === 0 ? (
    <Notice tone="info" action={<ButtonLink variant="secondary" href={hrefFor(`/business/${businessId}/settings/workbook`)}>{copy.codingSetupLink}</ButtonLink>}>{copy.codingNoHeadings}</Notice>
  ) : (
    <CategoryPicker
      name="capture-category" legend={labelledBy ? undefined : words("category").question} labelledBy={labelledBy} headings={offered} groupLabels={groupLabels}
      value={headingId} onChange={chooseHeading} suggestedId={payload.suggestedHeadingId} recentIds={recentIds} error={codingError}
    />
  );

  const paymentOptions = paper === "receipt"
    ? [
      { value: "account", label: capture.paid.receiptCard, disabled: !canPayFromAccount || accountsFor("account", paper, accounts).length === 0 },
      { value: "cash", label: capture.paid.receiptCash, disabled: !hasOpenYear || accountsFor("cash", paper, accounts).length === 0, description: accountsFor("cash", paper, accounts).length === 0 ? capture.paid.noCash : undefined },
      { value: "own", label: capture.paid.receiptOwn },
    ]
    : [
      { value: "account", label: copy.paidFromAccount, disabled: !canPayFromAccount, description: !canPayFromAccount ? capture.paid.noAccounts : undefined },
      { value: "unpaid", label: copy.notPaidYet },
      { value: "own", label: copy.paidPrivately },
    ];
  const proposedLine = paidOn && amount ? fillText(capture.paid.proposed, { date: ISO_DAY.test(paidOn) ? formatDate(paidOn, locale) : paidOn, amount: penceOf(amount) !== null ? formatMoney(penceOf(amount)!) : amount }) : null;
  const paidDetails = (
    <div className={styles.sub}>
      <ChoiceCards
        name="capture-account" legend={answer === "cash" ? capture.paid.cashQuestion : capture.paid.accountQuestion} value={accountId}
        options={paymentAccounts.map((account) => ({ value: account.id, label: account.name, description: copy.accountKinds[account.kind] }))} onChange={setAccountId}
      />
      {proposedLine ? <p className={styles.line}><strong>{proposedLine}</strong></p> : null}
      <details className={styles.otherCases} open={!proposedLine}>
        <summary>{proposedLine ? capture.paid.changeProposal : capture.paid.dateLabel}</summary>
        <div className={`${styles.otherCasesBody} ${styles.controlStack}`}>
          {proposedLine ? <p className={styles.muted}>{capture.paid.proposedHint}</p> : null}
          <Field label={capture.paid.dateLabel}>
            {(control) => <DateQuick {...control} value={paidOn} onChange={setPaidOn} shortcuts={[{ label: capture.dates.sameAsInvoice, value: ISO_DAY.test(values.invoiceDate) ? values.invoiceDate : "" }, { label: capture.dates.today, value: new Date().toISOString().slice(0, 10) }]} />}
          </Field>
          <Field label={capture.paid.amountLabel} hint={currency !== "GBP" ? copy.amountForeignHint : undefined}>
            {(control) => <AmountInput id={control.id} aria-describedby={control["aria-describedby"]} aria-invalid={control["aria-invalid"]} value={amount} onValueChange={setAmount} />}
          </Field>
        </div>
      </details>
    </div>
  );
  const paymentControl = (labelledBy?: string) => (
    <div className={styles.controlStack}>
      <ChoiceCards
        name="capture-payment" legend={labelledBy ? undefined : words("payment").question} labelledBy={labelledBy} value={answer} options={paymentOptions}
        onChange={chooseAnswer} error={paymentError} after={{ account: paidDetails, cash: paidDetails }}
      />
      {!canPayFromAccount ? <div><ButtonLink variant="quiet" href={hrefFor(`/business/${businessId}/settings/accounts`)}>{capture.paid.addAccount}</ButtonLink></div> : null}
    </div>
  );

  const viewer = (
    <details className={styles.paper} open>
      <summary className={styles.paperSummary}>{capture.review.showPaper}</summary>
      <div className={styles.paperBody}>
        <DocumentViewer
          src={`${payload.documentDownloadUrl}${payload.documentDownloadUrl.includes("?") ? "&" : "?"}inline=1`}
          openHref={`${payload.documentDownloadUrl}${payload.documentDownloadUrl.includes("?") ? "&" : "?"}inline=1`}
          mimeType={payload.document.originalMimeType}
          label={`${capture.viewer.label}: ${payload.document.originalFileName}`}
        />
      </div>
    </details>
  );

  const listHref = hrefFor(`/business/${businessId}/invoices`);
  const title = (() => {
    const supplier = invoice.supplier?.trim();
    if (paper === "receipt") return supplier ? fillText(capture.review.titleReceipt, { supplier }) : capture.review.titleReceiptUnknown;
    return supplier ? fillText(copy.reviewTitleKnown, { supplier }) : copy.reviewTitleUnknown;
  })();
  const live = <p className="sr-only" role="status" aria-live="polite">{announce}</p>;
  const offlineNotice = offline ? <Notice tone="warning">{capture.errors.offline}</Notice> : null;

  // ---- Screens.
  if (view === "done") {
    return (
      <div className={styles.flow}>
        <div className={styles.done} data-testid="capture-done">
          <svg className={styles.doneIcon} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 21a9 9 0 100-18 9 9 0 000 18zM8 12.5l3 3 5-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <h1 className={styles.doneTitle} ref={viewHeading} tabIndex={-1}>{capture.check.approvedTitle}</h1>
          <p className={styles.line}>{capture.check.approvedBody}</p>
          <div className={styles.doneActions}>
            <ButtonLink variant="primary" href={`${hrefFor(`/business/${businessId}/upload`)}&paper=${paper}`}>{capture.check.uploadAnother}</ButtonLink>
            <ButtonLink variant="secondary" href={listHref}>{capture.check.seeList}</ButtonLink>
            <Button variant="quiet" onClick={onOpenForm}>{capture.check.seeDetails}</Button>
          </div>
        </div>
      </div>
    );
  }

  const stepScreen = (step: EditTarget, position: number, total: number) => {
    const isFieldStep = step !== "kind" && step !== "category" && step !== "gstTreatment" && step !== "payment";
    const text = step === "kind" ? capture.fields.invoice.kind : words(step);
    const entry = step === "kind" ? guideEntry("invoice", "kind")! : entryFor(step);
    const optional = isFieldStep && !isRequired(step as FieldKey);
    return (
      <div className={styles.flow}>
        {live}
        {offlineNotice}
        <GuidedStep
          step={position} steps={total} stepKey={`${step}-${position}`} title={text.question} hint={text.hint} busy={busy === "field"}
          continueLabel={edit ? capture.common.save : undefined}
          onBack={backStep} onContinue={() => continueStep(step)} onLater={edit ? undefined : () => void later(step)}
          optionalSkipLabel={optional && !edit ? capture.common.notOnPaper : undefined} onSkip={() => void continueStep(step, { skip: true })}
        >
          {({ headingId: questionId, hintId }) => (
            <>
              {isFieldStep ? (
                <Field label={text.label} error={stepError}>
                  {(control) => (
                    <FieldInput
                      paper={paper} field={step as FieldKey} value={drafts[step as FieldKey] ?? values[step as FieldKey]} values={{ ...values, ...drafts }} invoiceId={invoiceId} suppliers={suppliers}
                      onChange={(value) => { setDrafts((current) => ({ ...current, [step]: value })); setStepError(null); }}
                      id={control.id} aria-describedby={[hintId, control["aria-describedby"]].filter(Boolean).join(" ") || undefined} aria-invalid={control["aria-invalid"]}
                      enterKeyHint={position >= total ? "done" : "next"}
                    />
                  )}
                </Field>
              ) : step === "kind" ? (
                <ChoiceCards name="capture-paper-step" labelledBy={questionId} value={paperChoice} options={paperOptions} onChange={(value) => void setPaperChoice(value)} />
              ) : (
                <>
                  {step === "category" && linesText ? <p className={styles.muted}>{fillText(capture.bought.linesSay, { lines: linesText })}</p> : null}
                  {step === "category" ? categoryControl(questionId) : step === "gstTreatment" ? treatmentCards(questionId) : paymentControl(questionId)}
                  {stepError ? <Notice tone="error">{stepError}</Notice> : null}
                </>
              )}
              <WhereToFind text={text.where} zone={entry.zones} paper={paper} />
            </>
          )}
        </GuidedStep>
      </div>
    );
  };

  if (edit) return stepScreen(edit, 1, 1);
  if (view === "manual" && steps.length > 0 && stepIndex < steps.length) return stepScreen(steps[stepIndex], stepIndex + 1, steps.length);

  if (view === "check") {
    const row = (key: string, rowLabel: string, value: string, target?: EditTarget): CheckAnswerRow => ({
      key, label: rowLabel, value, missingText: capture.common.notGiven, changeText: capture.common.change, changeLabel: rowLabel,
      onChange: target ? () => { setEdit(target); focusAfter.current = null; } : undefined,
    });
    const fieldRows = (summaryOnly: boolean) => cards.length === 0 ? [] : FIELD_KEYS
      .filter((field) => { const entry = guideEntry(paper, field); return entry && Boolean(entry.summaryOnly) === summaryOnly; })
      .sort((a, b) => (guideEntryIndex(paper, a) - guideEntryIndex(paper, b)))
      .map((field) => row(field, label(field), display(field), field));
    const heading = headings.find((candidate) => candidate.id === headingId);
    const account = accounts.find((candidate) => candidate.id === accountId);
    const answerLabel = paymentOptions.find((option) => option.value === answer)?.label ?? "";
    const groups = [
      { title: capture.check.groups.paper, rows: [row("kind", capture.review.paperQuestion, paperOptions.find((option) => option.value === paperChoice)?.label ?? "", "kind"), ...fieldRows(false)] },
      { title: capture.check.groups.bought, rows: [row("category", label("category"), split ? copy.splitCoding : heading?.displayName ?? "", split ? undefined : "category"), row("gstTreatment", label("gstTreatment"), treatment ? gstCopy.treatments[treatment] : "", split ? undefined : "gstTreatment")] },
      {
        title: capture.check.groups.paid,
        rows: [
          row("payment", label("payment"), answerLabel, "payment"),
          ...(answer === "account" || answer === "cash" ? [row("paidAccount", capture.paid.accountQuestion, account?.name ?? "", "payment"), row("paidOn", capture.paid.dateLabel, ISO_DAY.test(paidOn) ? formatDate(paidOn, locale) : paidOn, "payment"), row("amount", capture.paid.amountLabel, penceOf(amount) !== null ? formatMoney(penceOf(amount)!) : amount, "payment")] : []),
        ],
      },
      { title: capture.check.groups.more, rows: fieldRows(true) },
    ];
    return (
      <div className={styles.flow}>
        {live}
        <div className="lh-page-header">
          <button type="button" className={`lh-back ${styles.backButton}`} onClick={() => go("cards")}>{`‹ ${capture.common.back}`}</button>
          <h1 className="lh-page-title" ref={viewHeading} tabIndex={-1}>{capture.check.title}</h1>
          <p className="lh-page-description">{capture.check.lead}</p>
        </div>
        {offlineNotice}
        {reasons.length > 0 ? (
          <Notice tone="warning" title={capture.check.toFix}>
            <ul className={styles.line}>{reasons.map((reason) => <li key={reason}>{gstCopy.reasons[reason] ?? reason}</li>)}</ul>
          </Notice>
        ) : null}
        {flowError ? <Notice tone="error">{flowError}</Notice> : null}
        <CheckAnswers groups={groups} />
        <StickyActions footer={<ButtonLink variant="quiet" href={listHref}>{capture.common.later}</ButtonLink>}>
          <Button variant="primary" fullWidth busy={busy === "approve"} busyLabel={capture.common.saving} disabled={busy !== null && busy !== "approve"} onClick={() => void approve()}>{capture.check.approve}</Button>
          <Button variant="secondary" fullWidth busy={busy === "save"} busyLabel={capture.common.saving} disabled={busy !== null && busy !== "save"} onClick={() => void saveWithoutApproving()}>{capture.check.saveOnly}</Button>
        </StickyActions>
      </div>
    );
  }

  // The cards (P3).
  const shown = filter === "pending" && pendingCards.length > 0 ? pendingCards : cards;
  return (
    <div className={styles.flow}>
      {live}
      <PageHeader title={title} back={{ href: listHref, label: copy.backToList }} />
      {offlineNotice}
      <SegmentedChoice legend={capture.review.paperQuestion} name="capture-paper" value={paperChoice} options={paperOptions} onChange={(value) => void setPaperChoice(value)} />
      {viewer}
      {paperNotes.length > 0 ? <Notice tone="warning">{paperNotes.join(". ")}</Notice> : null}
      {emptyRequired >= 2 ? (
        <Notice tone="info" title={capture.review.fillStart} action={<Button variant="primary" onClick={startManual}>{capture.review.fillStart}</Button>}>{capture.review.fillStartHint}</Notice>
      ) : null}
      {flowError ? <Notice tone="error">{flowError}</Notice> : null}
      <section className={styles.section} aria-labelledby="capture-fields-title">
        <h2 className={styles.sectionTitle} id="capture-fields-title" ref={viewHeading} tabIndex={-1}>{copy.extractedFields}</h2>
        <div className={styles.counterRow}>
          <p className={styles.counter} aria-live="polite" data-testid="capture-counter">
            {pendingCards.length > 0 ? fillText(capture.review.counter, { n: pendingCards.length, total: cards.length }) : capture.review.allChecked}
          </p>
          <p className={styles.muted}>{capture.review.tapHint}</p>
          {pendingCards.length > 0 ? (
            <SegmentedChoice legend={capture.review.filterLabel} legendHidden name="capture-filter" value={filter} onChange={(value) => setFilter(value as "pending" | "all")} options={[{ value: "pending", label: capture.review.filterPending }, { value: "all", label: capture.review.filterAll }]} />
          ) : null}
          {confirmable.length > 0 ? (
            <Button variant="secondary" busy={busy === "all"} busyLabel={capture.common.saving} onClick={() => void confirmAll()}>{fillText(capture.review.confirmAll, { n: confirmable.length })}</Button>
          ) : null}
        </div>
        <ul className={styles.cards}>
          {shown.map((card) => (
            <li key={card.field}>
              <ReviewFieldCard
                field={card.field} label={label(card.field)} display={display(card.field)} status={card.status} warning={warningText(card.field)} guide={card.entry} paper={paper} whereText={words(card.field).where}
                disabled={busy === "all"}
                editor={(control) => (
                  <FieldInput
                    paper={paper} field={card.field} value={drafts[card.field] ?? values[card.field]} values={{ ...values, ...drafts }} invoiceId={invoiceId} suppliers={suppliers}
                    onChange={(value) => setDrafts((current) => ({ ...current, [card.field]: value }))} enterKeyHint="done" {...control}
                  />
                )}
                onStartEdit={() => setDrafts((current) => ({ ...current, [card.field]: values[card.field] }))}
                onCancelEdit={() => setDrafts((current) => { const next = { ...current }; delete next[card.field]; return next; })}
                onSave={() => changeField(card.field)}
                onConfirm={() => confirmField(card.field)}
              />
            </li>
          ))}
        </ul>
        {filter === "pending" && pendingCards.length > 0 && pendingCards.length < cards.length ? (
          <div><Button variant="quiet" onClick={() => setFilter("all")}>{capture.review.allFilter}</Button></div>
        ) : null}
      </section>

      <section className={styles.block} aria-labelledby="capture-bought-title" data-block="category">
        <h2 className={styles.blockTitle} id="capture-bought-title" tabIndex={-1}>{words("category").question}</h2>
        {linesText ? <p className={styles.muted}>{fillText(capture.bought.linesSay, { lines: linesText })}</p> : null}
        {split ? (
          <Notice tone="info" action={<Button variant="secondary" onClick={onOpenForm}>{capture.review.fullForm}</Button>}>{capture.bought.splitHint}</Notice>
        ) : (
          <>
            {categoryControl("capture-bought-title")}
            <WhereToFind text={words("category").where} zone={entryFor("category").zones} paper={paper} subject={label("category")} />
            <div className={styles.sub}>{treatmentCards()}</div>
            <div><Button variant="quiet" onClick={onOpenForm}>{capture.bought.split}</Button></div>
          </>
        )}
      </section>

      <section className={styles.block} aria-labelledby="capture-paid-title" data-block="payment">
        <h2 className={styles.blockTitle} id="capture-paid-title" tabIndex={-1}>{words("payment").question}</h2>
        {paymentControl("capture-paid-title")}
        <WhereToFind text={words("payment").where} zone={entryFor("payment").zones} paper={paper} subject={label("payment")} />
      </section>

      <div><Button variant="quiet" onClick={onOpenForm}>{capture.review.fullForm}</Button></div>

      <StickyActions footer={<ButtonLink variant="quiet" href={listHref}>{capture.common.later}</ButtonLink>}>
        {pendingCards.length > 0 ? (
          <Button variant="primary" fullWidth onClick={() => { setFilter("pending"); focusAfter.current = focusCard(pendingCards[0].field); setRenderTick((tick) => tick + 1); }}>{capture.review.next}</Button>
        ) : (
          <Button variant="primary" fullWidth onClick={() => go("check")}>{capture.common.continue}</Button>
        )}
      </StickyActions>
    </div>
  );
}

function guideEntryIndex(paper: InvoicePaper, field: string): number {
  const index = ["supplier", "invoiceNumber", "invoiceDate", "dueDate", "currencyReference", "total", "taxAmount", "subtotal", "notes"];
  if (paper === "receipt") return ["supplier", "invoiceDate", "total", "taxAmount", "invoiceNumber", "currencyReference", "dueDate", "subtotal", "notes"].indexOf(field);
  return index.indexOf(field);
}

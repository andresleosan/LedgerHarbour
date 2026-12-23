"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import type { AccountHeading } from "@/modules/accounting/heading-service";
import { guideEntry, type FieldGuideEntry } from "@/modules/documents/field-guide";
import { formatDate, formatMoney } from "@/ui/format";
import {
  AmountInput, Button, ButtonLink, CategoryPicker, ChoiceCards, DateQuick, DocumentViewer, Field, GuidedStep, Notice, PageHeader, SegmentedChoice,
  StickyActions, TextInput, WhereToFind, fillText, useCaptureText, useConfirm, useToast,
} from "@/ui/primitives";
import { UseStandardCategories } from "@/ui/standard-categories/UseStandardCategories";

import { approvePaper, sendReview, singleCoding } from "../_components/approve-paper";
import { noteReasons } from "../_components/pending-shared";
import { FieldInput } from "./FieldInput";
import { PaperPdf } from "./PaperPdf";
import styles from "./capture.module.css";
import {
  accountsFor, answerFromStored, DATE_FIELDS, ESSENTIAL_FIELDS, importantNotes, isEssential, isRequired, manualSteps, optionsFor, paymentFrom, problemWith, proposedPayment, questionsFor,
  rememberRecent, resumeIndex, paperWarningTexts, warningText as warningTextFor, type InvoicePaper, type PaymentAnswer, type ReaderWarning, type StepId,
} from "./capture-shared";
import type { PendingInvoices } from "@/modules/invoices/pending-invoices";
import { readersAgreed } from "@/modules/invoices/reader-choices";

import {
  codingMessageFor, gstMessageFor, invoiceDescription, ISO_DAY, messageForError, paymentMessageFor, penceOf, type FieldChoice, type FieldKey, type Invoice, type Kind, type MoneyAccount, type ReviewPayload,
} from "./review-shared";

export type FlowView = "review" | "manual" | "done";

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
  onDiscarded(): void;
  /** The business had no categories and now has the standard ones: the page reads them again. */
  onHeadingsChanged(): void;
  /** A wide window shows the paper open beside the details. */
  wide: boolean;
}

const FIELD_KEYS: FieldKey[] = ["supplier", "invoiceNumber", "invoiceDate", "dueDate", "subtotal", "taxAmount", "total", "currencyReference", "notes"];
/** The details behind "More details": right as read almost always, so they are never asked about. */
const EXTRA_FIELDS: FieldKey[] = ["invoiceNumber", "dueDate", "taxAmount", "subtotal", "currencyReference", "notes"];
const storage = {
  get(kind: "local" | "session", key: string): string | null { try { return (kind === "local" ? window.localStorage : window.sessionStorage).getItem(key); } catch { return null; } },
  set(kind: "local" | "session", key: string, value: string | null) {
    try { const store = kind === "local" ? window.localStorage : window.sessionStorage; if (value === null) store.removeItem(key); else store.setItem(key, value); } catch { /* private mode: nothing kept */ }
  },
};
const valuesOf = (invoice: Invoice) => Object.fromEntries(FIELD_KEYS.map((field) => [field, invoice[field] ?? ""])) as Record<FieldKey, string>;

/**
 * LH-082, the review of an invoice or a receipt on any width: one screen with what was read, the category already chosen
 * and two ways out, approve it as it is or discard it. It only asks about what could not be read or the reader doubted.
 * Filling one in by hand asks one question per screen. Nothing is approved without the owner's tap.
 */
export function CaptureFlow(props: CaptureFlowProps) {
  const { businessId, invoiceId, payload, headings, accounts, hasOpenYear, locale, hrefFor, onInvoice, onOpenForm, onApproved, onDiscarded, onHeadingsChanged, wide } = props;
  const { capture } = useCaptureText();
  const copy = messages[locale].invoices;
  const gstCopy = messages[locale].purchases.gst;
  const groupLabels = messages[locale].workbookSettings.groups;
  const toast = useToast();
  const confirm = useConfirm();

  const [invoice, setInvoice] = useState<Invoice>(payload.invoice);
  const [values, setValues] = useState<Record<FieldKey, string>>(() => valuesOf(payload.invoice));
  const [drafts, setDrafts] = useState<Partial<Record<FieldKey, string>>>({});
  const [warnings, setWarnings] = useState<ReaderWarning[]>(payload.warnings ?? []);
  /** Details read in more than one way, until the owner taps one. */
  const [choices, setChoices] = useState<FieldChoice[]>(payload.choices ?? []);
  const [kind, setKind] = useState<Kind>((payload.warnings ?? []).some((warning) => warning.code === "paper_credit_note") ? "credit_note" : payload.kind ?? "invoice");
  const [paper, setPaperState] = useState<InvoicePaper>(props.initialPaper);
  const split = payload.coding.length > 1;
  const [headingId, setHeadingId] = useState(payload.coding[0]?.headingId ?? payload.suggestedHeadingId ?? "");
  /** Categories added from this screen, until the page reads the list again. */
  const [added, setAdded] = useState<AccountHeading[]>([]);
  const [choosing, setChoosing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newCategory, setNewCategory] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<PaymentAnswer>("");
  const [accountId, setAccountId] = useState("");
  const [paidOn, setPaidOn] = useState("");
  const [amount, setAmount] = useState("");
  const [view, setView] = useState<FlowView>(props.initialView);
  const [steps, setSteps] = useState<StepId[]>([]);
  const [stepIndex, setStepIndex] = useState(0);
  /** The one thing being changed on the review: a detail, the category or the payment. */
  const [open, setOpen] = useState<FieldKey | "category" | "payment" | null>(null);
  const [busy, setBusy] = useState<"field" | "approve" | "discard" | "add" | null>(null);
  const [stepError, setStepError] = useState<string | null>(null);
  const [flowError, setFlowError] = useState<string | null>(null);
  const [codingError, setCodingError] = useState<string | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [readLines, setReadLines] = useState<{ description: string; quantity: number }[]>([]);
  const [suppliers, setSuppliers] = useState<string[]>([]);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [announce, setAnnounce] = useState("");
  const [offline, setOffline] = useState(false);
  /** How this one ended, and the next one waiting; undefined while it is being asked for. */
  const [ending, setEnding] = useState<"approved" | "discarded">("approved");
  const [next, setNext] = useState<{ id: string; supplier: string | null; unread: boolean; left: number } | null | undefined>(undefined);
  const focusAfter = useRef<string | null>(null);
  const viewHeading = useRef<HTMLHeadingElement>(null);

  const draftKey = `lh-capture-draft:${invoiceId}`;
  const stepsKey = `lh-capture-steps:${invoiceId}`;
  const paymentKey = `lh-capture-payment:${invoiceId}`;
  const recentKey = `lh-recent-headings:${businessId}`;

  const answered = useMemo(() => ({ category: headingId !== "" || split, payment: answer !== "" }), [headingId, split, answer]);
  const label = (field: string) => (capture.fields[paper] as Record<string, { label: string }>)[field]?.label ?? (capture.fields.invoice as Record<string, { label: string }>)[field]?.label ?? field;
  const words = (field: string) => (capture.fields[paper] as Record<string, { label: string; question: string; hint: string; where: string }>)[field] ?? (capture.fields.invoice as Record<string, { label: string; question: string; hint: string; where: string }>)[field];
  const entryFor = (field: string): FieldGuideEntry => guideEntry(paper, field) ?? guideEntry("invoice", field)!;
  const known = [...headings, ...added.filter((heading) => !headings.some((existing) => existing.id === heading.id))];
  const offered = known.filter((heading) => (heading.isActive && heading.blockedReason === null) || heading.id === headingId);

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

  // What the lines say was bought.
  useEffect(() => {
    let active = true;
    void fetch(`/api/invoices/${invoiceId}/lines`).then(async (response) => {
      if (!response.ok) return;
      const result = await response.json() as { lines?: { description: string; quantity: number }[] };
      if (active) setReadLines(result.lines ?? []);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [invoiceId]);

  // A supplier not filed before: the model chooses the category. A tap of the owner's meanwhile wins.
  const chosenByOwner = useRef(false);
  const canSuggest = offered.length > 0;
  useEffect(() => {
    if (headingId || split || !canSuggest) return;
    let active = true;
    setChoosing(true);
    void fetch(`/api/invoices/${invoiceId}/category`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ locale }) })
      .then(async (response) => response.ok ? (await response.json() as { headingId: string | null }).headingId : null)
      .catch(() => null)
      .then((id) => {
        if (!active) return;
        setChoosing(false);
        if (id && !chosenByOwner.current) { setHeadingId(id); void saveCoding(id); }
      });
    return () => { active = false; };
    // (once there are categories to choose from)
  }, [invoiceId, canSuggest]);

  // ---- The address keeps the place: reloading resumes the same screen.
  const setUrl = useCallback((next: FlowView) => {
    const url = new URL(window.location.href);
    url.searchParams.delete("mode");
    url.searchParams.delete("view");
    if (next === "manual") url.searchParams.set("mode", "manual");
    url.searchParams.set("paper", paper);
    window.history.replaceState(window.history.state, "", url);
  }, [paper]);

  const go = (next: FlowView, focus: string | null = "heading") => {
    focusAfter.current = focus;
    setView(next);
    setOpen(null);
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
      const element = document.querySelector<HTMLElement>(target);
      element?.focus();
      element?.scrollIntoView({ block: "center", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    });
  });

  // ---- Sending. A lost connection keeps the answer on this phone and sends it when the phone is back online.
  const send = (body: Record<string, unknown>) => sendReview(invoiceId, body);

  const keepOffline = (fields: Partial<Record<FieldKey, string>>) => {
    const stored = storage.get("session", draftKey);
    const previous = stored ? JSON.parse(stored) as Partial<Record<FieldKey, string>> : {};
    storage.set("session", draftKey, JSON.stringify({ ...previous, ...fields }));
    setValues((current) => ({ ...current, ...fields }));
    setChoices((current) => current.filter((choice) => !(choice.field in fields)));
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
    setChoices((current) => current.filter((choice) => !fields.includes(choice.field as FieldKey)));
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
    if (("total" in trimmed || "taxAmount" in trimmed) && headingId && !split) void saveCoding(headingId, { total: result.invoice.total, taxAmount: result.invoice.taxAmount });
    return null;
  };

  const saveCoding = async (id: string, from: { total?: string | null; taxAmount?: string | null } = values): Promise<string | null> => {
    if (split) return null;
    setCodingError(null);
    const coding = singleCoding(id, from.total ?? null, from.taxAmount ?? null, payload.coding[0]);
    if (!coding) return null;
    const result = await send({ coding });
    if ("code" in result) {
      const message = codingMessageFor(result.code, copy) ?? gstMessageFor(result.code, gstCopy) ?? failureText(result.code);
      setCodingError(message);
      return message;
    }
    setInvoice(result.invoice);
    onInvoice(result.invoice);
    return null;
  };

  const chooseHeading = (id: string) => {
    chosenByOwner.current = true;
    setHeadingId(id);
    setOpen(null);
    const next = rememberRecent(recentIds, id);
    setRecentIds(next);
    storage.set("local", recentKey, JSON.stringify(next));
    void saveCoding(id);
  };

  const addCategory = async () => {
    const name = newCategory.trim();
    if (!name) { setAddError(capture.simple.categoryNeedsName); return; }
    setBusy("add"); setAddError(null);
    try {
      const response = await fetch(`/api/businesses/${businessId}/headings`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, locale }) });
      const result = await response.json() as AccountHeading & { error?: { code?: string } };
      if (!response.ok) { setAddError(result.error?.code === "NOT_FOUND" ? capture.simple.categoryNoRoom : capture.simple.categoryFailed); return; }
      setAdded((current) => [...current, result]);
      setAdding(false);
      setNewCategory("");
      chooseHeading(result.id);
    } catch {
      setAddError(copy.networkError);
    } finally { setBusy(null); }
  };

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
  const warningText = (field: FieldKey): string | undefined => warningTextFor(field, warnings, capture.warnings);
  const notes = paperWarningTexts(importantNotes(warnings), capture.warnings, kind === "credit_note" ? "credit_note" : paper);
  // The lines the reader found, as a clue for the category: "2 × A4 paper, 1 × Toner".
  const linesText = readLines.slice(0, 4).map((line) => `${line.quantity && line.quantity !== 1 ? `${line.quantity} × ` : ""}${line.description ?? ""}`.trim()).filter(Boolean).join(", ");

  const questions = questionsFor(values, warnings);
  const paymentAccounts = accountsFor(answer, paper, accounts);
  const canPayFromAccount = accounts.some((account) => account.isActive) && hasOpenYear;

  // ---- The step-by-step entry.
  // Reloading half way resumes at the first question still unanswered.
  useEffect(() => {
    if (props.initialView !== "manual") return;
    const stored = storage.get("session", stepsKey);
    let list: StepId[] = [];
    try { list = stored ? JSON.parse(stored) as StepId[] : []; } catch { list = []; }
    if (list.length === 0) list = manualSteps(paper, values, warnings, answered);
    if (list.length === 0) { go("review"); return; }
    setSteps(list);
    storage.set("session", stepsKey, JSON.stringify(list));
    let skipped: StepId[] = [];
    try { skipped = JSON.parse(storage.get("session", `${stepsKey}:skipped`) ?? "[]") as StepId[]; } catch { skipped = []; }
    const index = resumeIndex(list, values, answered, new Set(skipped));
    if (index >= list.length) go("review");
    else { setStepIndex(index); focusAfter.current = "heading"; }
    // (once, on arrival)
  }, []);

  /** Saves the answer of one question (a field, the category or the payment); returns an error sentence or null. */
  const saveStep = async (step: StepId, options: { skip?: boolean } = {}): Promise<string | null> => {
    if (step === "category") {
      if (!headingId && !split) return capture.errors.category;
      return saveCoding(headingId);
    }
    if (step === "payment") {
      const payment = paymentFrom(answer, accountId, paidOn, amount);
      if (payment === "choose") return capture.errors.choose;
      if (payment === "invalid") return copy.paymentInvalid;
      return null;
    }
    const value = options.skip ? "" : drafts[step] ?? values[step];
    return saveFields({ [step]: value });
  };

  const continueStep = async (step: StepId, options: { skip?: boolean } = {}) => {
    setBusy("field"); setStepError(null);
    const problem = await saveStep(step, options);
    setBusy(null);
    if (problem) { setStepError(problem); return; }
    if (options.skip) {
      let skipped: string[] = [];
      try { skipped = JSON.parse(storage.get("session", `${stepsKey}:skipped`) ?? "[]") as string[]; } catch { skipped = []; }
      storage.set("session", `${stepsKey}:skipped`, JSON.stringify([...new Set([...skipped, step])]));
    }
    if (stepIndex + 1 >= steps.length) { storage.set("session", stepsKey, null); go("review"); return; }
    focusAfter.current = null;
    setStepIndex((index) => index + 1);
  };
  const backStep = () => {
    setStepError(null);
    if (stepIndex === 0) { go("review"); return; }
    setStepIndex((index) => index - 1);
  };
  const later = async (step?: StepId) => {
    // What is on the screen is kept if it is a valid answer; nothing is lost if it is not (it stays in this tab).
    if (step && step !== "category" && step !== "payment") {
      const value = drafts[step];
      if (value !== undefined && value.trim() !== "" && problemWith(step, value) === null) await saveFields({ [step]: value });
    }
    window.location.assign(hrefFor(`/business/${businessId}/invoices`));
  };

  // ---- Approval: everything as it stands. Only a missing date, total, supplier or category stops it.
  const current = (field: FieldKey) => (drafts[field] ?? values[field] ?? "").trim();
  const approve = async () => {
    setFlowError(null); setPaymentError(null); setCodingError(null);
    // A detail the books need and that was read in two ways is the owner's to choose: approving never picks one in silence.
    const pending = ESSENTIAL_FIELDS.filter((field) => optionsFor(field, choices) && drafts[field] === undefined);
    if (pending.length > 0) {
      setFlowError(fillText(capture.choice.pending, { fields: pending.map((field) => label(field).toLowerCase()).join(", ") }));
      setOpen(null);
      focusAfter.current = `[data-detail="${pending[0]}"] button`;
      return;
    }
    const missing = ESSENTIAL_FIELDS.filter((field) => current(field) === "" || (field === "total" && !((penceOf(current(field)) ?? 0) > 0)));
    if (missing.length > 0) {
      setFlowError(fillText(capture.simple.missing, { fields: missing.map((field) => label(field).toLowerCase()).join(", ") }));
      setOpen(missing[0]);
      focusAfter.current = `[data-detail="${missing[0]}"] input`;
      return;
    }
    if (!split && !headingId) { setCodingError(capture.errors.category); focusAfter.current = "[data-block='category'] h2"; return; }
    const payment = paymentFrom(answer === "" ? "unpaid" : answer, accountId, paidOn, amount);
    if (payment === "choose" || payment === "invalid") { setPaymentError(copy.paymentInvalid); setOpen("payment"); focusAfter.current = "[data-block='payment'] h2"; return; }
    // What the owner approves is the record: the details an approval needs are marked checked, with anything typed and not saved.
    const fields: Partial<Record<FieldKey, string>> = { ...drafts, supplier: current("supplier"), invoiceDate: current("invoiceDate"), total: current("total"), currencyReference: current("currencyReference") || "GBP" };
    for (const [field, value] of Object.entries(fields) as [FieldKey, string][]) {
      const problem = problemWith(field, value);
      if (problem) { setFlowError(problem === "date" ? capture.errors.date : problem === "currency" ? capture.errors.currency : fillText(problem === "amount" ? capture.errors.amount : capture.errors.required, { field: label(field) })); return; }
    }
    setBusy("approve");
    try {
      const result = await approvePaper(
        { invoiceId, fields, taxAmount: current("taxAmount"), kind, headingId: split ? null : headingId, storedLine: payload.coding[0], payment },
        (saved) => applySaved(saved, Object.keys(fields) as FieldKey[]),
      );
      if ("code" in result) { failApproval(result.code); return; }
      if (result.gstNotClaimed) toast.show({ message: capture.simple.gstNotClaimed });
      setInvoice(result.invoice);
      onApproved(result.invoice);
      toast.show({ message: copy.approved });
      finish("approved");
    } finally { setBusy(null); }
  };

  /** The end of this paper: its answers kept in the browser go, and the next one waiting is offered. */
  const finish = (how: "approved" | "discarded") => {
    for (const key of [paymentKey, stepsKey, draftKey]) storage.set("session", key, null);
    setEnding(how);
    focusAfter.current = "heading";
    setView("done");
    void fetch(`/api/businesses/${businessId}/invoices/pending`, { cache: "no-store" }).then(async (response) => {
      if (!response.ok) { setNext(null); return; }
      const others = (await response.json() as PendingInvoices).invoices.filter((other) => other.id !== invoiceId);
      setNext(others[0] ? { id: others[0].id, supplier: others[0].supplier, unread: others[0].unread, left: others.length - 1 } : null);
    }).catch(() => setNext(null));
  };

  const failApproval = (code: string) => {
    const coding = codingMessageFor(code, copy) ?? gstMessageFor(code, gstCopy);
    const paymentMessage = paymentMessageFor(code, copy);
    if (coding) { setCodingError(coding); focusAfter.current = "[data-block='category'] h2"; } else if (paymentMessage) { setPaymentError(paymentMessage); setOpen("payment"); focusAfter.current = "[data-block='payment'] h2"; } else setFlowError(failureText(code));
  };

  const discard = async () => {
    if (!await confirm({ title: capture.simple.discardTitle, body: capture.simple.discardBody, confirmLabel: capture.simple.discard, cancelLabel: capture.common.cancel, tone: "danger" })) return;
    setBusy("discard"); setFlowError(null);
    try {
      const response = await fetch(`/api/invoices/${invoiceId}/discard`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (!response.ok) { setFlowError(failureText((await response.json() as { error?: { code?: string } }).error?.code ?? "")); setBusy(null); return; }
      onDiscarded();
      setBusy(null);
      finish("discarded");
    } catch { setFlowError(copy.networkError); setBusy(null); }
  };

  // ---- Pieces shared by the review and the steps.
  const paperChoice = kind === "credit_note" ? "credit_note" : paper;
  const paperOptions = [{ value: "invoice", label: capture.papers.invoice }, { value: "receipt", label: capture.papers.receipt }, { value: "credit_note", label: copy.kindCreditNote }];
  const categoryControl = (labelledBy?: string) => offered.length === 0 ? (
    <Notice tone="info" action={<UseStandardCategories businessId={businessId} locale={locale} onDone={onHeadingsChanged} />}>{messages[locale].standardCategories.hint}</Notice>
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

  const addControl = adding ? (
    <div className={styles.controlStack}>
      <Field label={capture.simple.categoryName} error={addError}>
        {(control) => <TextInput {...control} value={newCategory} maxLength={100} autoFocus enterKeyHint="done" onChange={(event) => { setNewCategory(event.target.value); setAddError(null); }} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void addCategory(); } }} />}
      </Field>
      <div className="lh-actions">
        <Button variant="primary" busy={busy === "add"} busyLabel={capture.common.saving} onClick={() => void addCategory()}>{capture.simple.add}</Button>
        <Button variant="quiet" onClick={() => { setAdding(false); setAddError(null); }}>{capture.common.cancel}</Button>
      </div>
    </div>
  ) : <Button variant="quiet" onClick={() => setAdding(true)}>{capture.simple.addCategory}</Button>;

  const paperUrl = `${payload.documentDownloadUrl}${payload.documentDownloadUrl.includes("?") ? "&" : "?"}inline=1`;
  const paperLabel = `${capture.viewer.label}: ${payload.document.originalFileName}`;
  const viewer = wide && payload.document.originalMimeType === "application/pdf"
    ? <PaperPdf src={paperUrl} label={paperLabel} />
    : <DocumentViewer src={paperUrl} openHref={paperUrl} mimeType={payload.document.originalMimeType} label={paperLabel} />;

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
          <h1 className={styles.doneTitle} ref={viewHeading} tabIndex={-1}>{ending === "approved" ? capture.check.approvedTitle : capture.pending.discardedTitle}</h1>
          <p className={styles.line}>{ending === "approved" ? capture.check.approvedBody : capture.pending.discardedBody}</p>
          {next === null ? <p className={styles.line} role="status"><strong>{capture.pending.allClear}.</strong> {capture.pending.allClearBody}</p> : null}
          <div className={styles.doneActions}>
            {next ? (
              <ButtonLink variant="primary" href={`${hrefFor(`/business/${businessId}/invoices/${next.id}`)}${next.unread ? "&mode=manual" : ""}`}>
                {fillText(next.left > 0 ? capture.pending.nextMore : capture.pending.next, { supplier: next.supplier?.trim() || capture.pending.unknown, n: next.left })}
              </ButtonLink>
            ) : null}
            <ButtonLink variant={next === null ? "primary" : "secondary"} href={listHref}>{capture.check.seeList}</ButtonLink>
            <ButtonLink variant="quiet" href={hrefFor(`/business/${businessId}/upload`)}>{capture.check.uploadAnother}</ButtonLink>
            {ending === "approved" ? <Button variant="quiet" onClick={onOpenForm}>{capture.check.seeDetails}</Button> : null}
          </div>
        </div>
      </div>
    );
  }

  const stepScreen = (step: StepId, position: number, total: number) => {
    const isFieldStep = step !== "category" && step !== "payment";
    const text = words(step);
    const entry = entryFor(step);
    const optional = isFieldStep && !isRequired(step as FieldKey);
    return (
      <div className={styles.flow}>
        {live}
        {offlineNotice}
        <GuidedStep
          step={position} steps={total} stepKey={`${step}-${position}`} title={text.question} hint={text.hint} busy={busy === "field"}
          onBack={backStep} onContinue={() => continueStep(step)} onLater={() => void later(step)}
          optionalSkipLabel={optional ? capture.common.notOnPaper : undefined} onSkip={() => void continueStep(step, { skip: true })}
        >
          {({ headingId: questionId, hintId }) => (
            <>
              {position === 1 && isFieldStep ? (
                <SegmentedChoice
                  legend={capture.review.paperQuestion} name="manual-paper" value={paper} options={paperOptions.slice(0, 2)}
                  onChange={(value) => {
                    const chosen = value as InvoicePaper;
                    setPaper(chosen);
                    // Each paper asks its own questions, in its own order.
                    const list = manualSteps(chosen, values, warnings, answered);
                    setSteps(list);
                    storage.set("session", stepsKey, JSON.stringify(list));
                  }}
                />
              ) : null}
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
              ) : (
                <>
                  {step === "category" && linesText ? <p className={styles.muted}>{fillText(capture.bought.linesSay, { lines: linesText })}</p> : null}
                  {step === "category" ? <>{categoryControl(questionId)}{offered.length > 0 ? addControl : null}</> : paymentControl(questionId)}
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

  if (view === "manual" && steps.length > 0 && stepIndex < steps.length) return stepScreen(steps[stepIndex], stepIndex + 1, steps.length);

  // The review: what was read, in as few lines as it takes.
  const chosen = known.find((heading) => heading.id === headingId);
  // Paid already, or it may be: only the owner knows how.
  const paidAlready = paper === "receipt" || warnings.some((warning) => warning.code === "paper_paid" || warning.code === "paper_payment_unsure");
  const paymentOpen = open === "payment" || paidAlready;
  const kindDoubt = warnings.some((warning) => ["paper_credit_note", "paper_other", "paper_kind_unsure"].includes(warning.code));
  const kindChoice = <SegmentedChoice legend={capture.review.paperQuestion} name="capture-paper" value={paperChoice} options={paperOptions} onChange={(value) => void setPaperChoice(value)} />;
  const closeDetail = (field: FieldKey) => { setOpen(null); setStepError(null); setDrafts((all) => { const next = { ...all }; delete next[field]; return next; }); };
  const saveDetail = async (field: FieldKey) => {
    setBusy("field"); setStepError(null);
    const problem = await saveFields({ [field]: drafts[field] ?? values[field] });
    setBusy(null);
    if (problem) { setStepError(problem); return; }
    setOpen(null);
    focusAfter.current = `[data-detail="${field}"] button`;
  };
  const editSelector = (field: FieldKey) => `[data-detail="${field}"] input, [data-detail="${field}"] textarea`;
  /** One tap on a value read settles the detail; one that is not a valid value opens the box with it, to correct it. */
  const chooseValue = async (field: FieldKey, option: FieldChoice["options"][number]) => {
    setStepError(null); setFlowError(null);
    const correct = () => {
      // A date box cannot hold a text that is no date.
      if (!DATE_FIELDS.includes(field)) setDrafts((all) => ({ ...all, [field]: option.value }));
      setOpen(field);
      focusAfter.current = editSelector(field);
    };
    if (!option.readable) { correct(); return; }
    setBusy("field");
    const problem = await saveFields({ [field]: option.value });
    setBusy(null);
    if (problem) { correct(); setStepError(problem); return; }
    focusAfter.current = `[data-detail="${field}"] button`;
  };
  const choiceQuestion = (field: FieldKey, options: FieldChoice["options"]) => (
    <div className={`${styles.controlStack} ${styles.question}`} key={field} data-detail={field} role="group" aria-labelledby={`choice-${field}`} aria-describedby={`choice-${field}-hint`}>
      <p className={`lh-field-label ${styles.line}`} id={`choice-${field}`}>{words(field).question}</p>
      <p className={`lh-field-hint ${styles.line}`} id={`choice-${field}-hint`}>{capture.choice.hint}</p>
      <div className={styles.choiceButtons}>
        {options.map((option) => (
          <Button key={option.value} disabled={busy !== null} onClick={() => void chooseValue(field, option)}>
            {option.value === "" ? capture.choice.notOnPaper : option.readable ? display(field, option.value) : option.value}
          </Button>
        ))}
        <Button variant="quiet" disabled={busy !== null} onClick={() => { setStepError(null); setOpen(field); focusAfter.current = editSelector(field); }}>{capture.choice.other}</Button>
      </div>
    </div>
  );
  /** One detail on one line; the whole line changes it. */
  const row = (key: string, name: string, value: string, onChange: () => void, doubt?: string, testId?: string) => (
    <div key={key} data-detail={key}>
      <button type="button" className={styles.factRow} onClick={onChange}>
        <span className={styles.checkKey}>{name}</span>
        <span className={`${styles.checkValue} ${value === "" ? styles.checkValueMissing : ""}`}><span data-testid={testId}>{value || capture.common.notGiven}</span>{doubt ? <span className={styles.doubt}>{doubt}</span> : null}</span>
        <span className={styles.factChange}>{capture.common.change}</span>
      </button>
    </div>
  );
  const detail = (field: FieldKey) => {
    const asked = questions.includes(field);
    const editing = open === field;
    const options = optionsFor(field, choices);
    if (options && !editing) return choiceQuestion(field, options);
    if (!asked && !editing) {
      return row(field, label(field), display(field), () => { setStepError(null); setOpen(field); focusAfter.current = editSelector(field); }, warningText(field));
    }
    return (
      <div className={`${styles.controlStack} ${styles.question}`} key={field} data-detail={field}>
        <Field label={asked && isEssential(field) && values[field].trim() === "" ? words(field).question : label(field)} hint={asked ? warningText(field) : undefined} error={editing ? stepError : undefined}>
          {(control) => (
            <FieldInput
              paper={paper} field={field} value={drafts[field] ?? values[field]} values={{ ...values, ...drafts }} invoiceId={invoiceId} suppliers={suppliers} enterKeyHint="done"
              onChange={(value) => { setDrafts((all) => ({ ...all, [field]: value })); setOpen(field); setStepError(null); }}
              id={control.id} aria-describedby={control["aria-describedby"]} aria-invalid={control["aria-invalid"]}
            />
          )}
        </Field>
        {editing || values[field].trim() !== "" ? (
          <div className="lh-actions">
            <Button variant="secondary" busy={busy === "field" && editing} busyLabel={capture.common.saving} onClick={() => void saveDetail(field)}>{editing ? capture.common.save : capture.common.looksRight}<span className="sr-only"> {label(field)}</span></Button>
            {editing && (!asked || options) ? <Button variant="quiet" onClick={() => closeDetail(field)}>{capture.common.cancel}</Button> : null}
          </div>
        ) : null}
      </div>
    );
  };

  const toChoose = EXTRA_FIELDS.filter((field) => optionsFor(field, choices)).length;
  const reasons = noteReasons(importantNotes(warnings));
  const agreed = readersAgreed(invoice as unknown as Parameters<typeof readersAgreed>[0]) && questions.length === 0 && choices.length === 0;
  const categoryOpen = !split && (open === "category" || (!chosen && !(choosing && !headingId)));
  return (
    <div className={`${styles.flow} ${styles.review}`}>
      {live}
      <div className={styles.reviewHead}><PageHeader title={title} description={invoiceDescription(invoice, locale) || undefined} back={{ href: listHref, label: copy.backToList }} /></div>
      <div className={styles.reviewPaper}>
        {wide ? <section className={styles.paperOpen} aria-label={capture.review.documentTitle}>{viewer}</section> : (
          <details className={styles.paper}>
            <summary className={styles.paperSummary}>{capture.review.showPaper}</summary>
            <div className={styles.paperBody}>{viewer}</div>
          </details>
        )}
      </div>
      <div className={styles.reviewBody} data-testid="simple-review">
        {offlineNotice}
        {flowError ? <Notice tone="error">{flowError}</Notice> : null}
        {notes.length > 0 ? (
          <Notice tone="warning" title={reasons[0] ? capture.pending.reasons[reasons[0]] : undefined}>
            <details className={styles.why}>
              <summary>{notes.length > 1 ? fillText(capture.pending.moreNotes, { n: notes.length - 1 }) : capture.pending.why}</summary>
              {notes.map((note) => <p className={styles.line} key={note}>{note}.</p>)}
            </details>
          </Notice>
        ) : agreed ? (
          <p className={styles.agreed} data-testid="readers-agreed">
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12.5l4 4 10-10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
            {capture.pending.agreed}
          </p>
        ) : null}
        {kindDoubt ? kindChoice : null}
        <div className={styles.facts}>
          {ESSENTIAL_FIELDS.map(detail)}
          {categoryOpen || split ? (
            <section className={styles.factOpen} aria-labelledby="capture-bought-title" data-block="category">
              <h2 className={styles.blockTitle} id="capture-bought-title" tabIndex={-1}>{words("category").question}</h2>
              {linesText ? <p className={styles.muted}>{linesText}</p> : null}
              {split ? (
                <Notice tone="info" action={<Button variant="secondary" onClick={onOpenForm}>{capture.review.fullForm}</Button>}>{capture.bought.splitHint}</Notice>
              ) : (
                <>
                  {categoryControl("capture-bought-title")}
                  {offered.length > 0 ? addControl : null}
                  {chosen ? <div><Button variant="quiet" onClick={() => { setOpen(null); setAdding(false); focusAfter.current = "[data-detail='category'] button"; }}>{capture.common.cancel}</Button></div> : null}
                </>
              )}
            </section>
          ) : chosen ? row("category", label("category"), chosen.displayName, () => { setOpen("category"); focusAfter.current = "[data-block='category'] h2"; }, codingError ?? undefined, "chosen-category")
            : <p className={`${styles.muted} ${styles.factOpen}`} role="status">{capture.simple.choosing}</p>}
          {paymentOpen ? (
            <section className={styles.factOpen} aria-labelledby="capture-paid-title" data-block="payment">
              <h2 className={styles.blockTitle} id="capture-paid-title" tabIndex={-1}>{words("payment").question}</h2>
              {paidAlready ? <p className={styles.muted}>{capture.simple.paymentSkip}</p> : null}
              {paymentControl("capture-paid-title")}
            </section>
          ) : row("payment", label("payment"), paymentOptions.find((option) => option.value === answer)?.label ?? copy.notPaidYet, () => { setOpen("payment"); focusAfter.current = "[data-block='payment'] h2"; })}
        </div>

        <StickyActions>
          <div className={styles.decide}>
            <Button variant="primary" fullWidth busy={busy === "approve"} busyLabel={capture.common.saving} disabled={(busy !== null && busy !== "approve") || (choosing && !headingId)} onClick={() => void approve()}>{capture.check.approve}</Button>
            <Button variant="secondary" fullWidth busy={busy === "discard"} busyLabel={capture.common.saving} disabled={busy !== null && busy !== "discard"} onClick={() => void discard()}>{capture.simple.discard}</Button>
          </div>
        </StickyActions>

        <details className={styles.otherCases} open={EXTRA_FIELDS.includes(open as FieldKey) || undefined}>
          <summary>{capture.simple.more}{toChoose > 0 ? <span className={styles.toChoose}>{fillText(capture.choice.toChoose, { n: toChoose })}</span> : null}</summary>
          <div className={`${styles.otherCasesBody} ${styles.controlStack}`}>
            {kindDoubt ? null : kindChoice}
            <div className={styles.facts}>{EXTRA_FIELDS.map(detail)}</div>
            <div><Button variant="quiet" onClick={onOpenForm}>{capture.review.fullForm}</Button></div>
          </div>
        </details>
      </div>
    </div>
  );
}

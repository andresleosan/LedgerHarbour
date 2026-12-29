"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent, type ReactNode } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import type { AccountHeading } from "@/modules/accounting/heading-service";
import { guideEntry, type FieldGuideEntry } from "@/modules/documents/field-guide";
import { formatDate, formatMoney } from "@/ui/format";
import {
  AmountInput, Button, ButtonLink, CategoryPicker, DocumentViewer, Field, GuidedStep, Notice, PageHeader, SegmentedChoice,
  StickyActions, TextInput, WhereToFind, fillText, useCaptureText, useToast,
} from "@/ui/primitives";
import { pendingChanged } from "@/ui/shell/pending-count";
import { AddAccountButton, openCashBox } from "@/ui/start-books/StartBooks";
import { UseStandardCategories } from "@/ui/standard-categories/UseStandardCategories";

import { approvePaper, NOT_SAID, sendReview, singleCoding } from "../_components/approve-paper";
import { NO_PAYMENT, PaymentQuestion, type PaymentDraft } from "../_components/PaymentQuestion";
import { approvedPaper, useApprovedToast } from "../_components/useApprovedToast";
import { noteReasons } from "../_components/pending-shared";
import { useBankLine } from "../_components/useBankLine";
import { FieldInput } from "./FieldInput";
import { statementHref } from "../../upload/NotAnInvoice";
import { queueFor } from "../../upload/paper-queue";
import { OtherInvoice, sameIn, useOtherInvoice } from "./OtherInvoice";
import { PaperPdf } from "./PaperPdf";
import { SeePaper } from "./SeePaper";
import styles from "./capture.module.css";
import {
  accountsFor, answerFromStored, DATE_FIELDS, ESSENTIAL_FIELDS, importantNotes, isEssential, isRequired, likelySuppliers, manualSteps, mustChooseCurrency, optionsFor, paymentFrom, problemWith, proposedPayment, questionsFor,
  rememberRecent, resumeIndex, paperWarningTexts, warningText as warningTextFor, type InvoicePaper, type ReaderWarning, type StepId,
} from "./capture-shared";
import type { PendingInvoices } from "@/modules/invoices/pending-invoices";
import { readersAgreed } from "@/modules/invoices/reader-choices";

import {
  codingMessageFor, gstMessageFor, ISO_DAY, messageForError, paymentMessageFor, penceOf, type FieldChoice, type FieldKey, type Invoice, type Kind, type MoneyAccount, type ReviewPayload,
} from "./review-shared";

export type FlowView = "review" | "manual" | "done";
/** The ones reviewed one after another: `skipped` are the ones left for later, which do not come up again in it. */
interface Run { at: string; done: number; total: number; skipped?: string[] }

export interface CaptureFlowProps {
  businessId: string;
  invoiceId: string;
  payload: ReviewPayload;
  headings: AccountHeading[];
  accounts: MoneyAccount[];
  hasOpenYear: boolean;
  /** False for a business that never had a year: its first account opens it too. */
  hasAnyYear: boolean;
  locale: SupportedLocale;
  hrefFor(path: string): string;
  initialPaper: InvoicePaper;
  initialView: FlowView;
  /** Keeps the page's copy of the invoice in step with what the flow saved. */
  onInvoice(invoice: Invoice): void;
  onOpenForm(): void;
  onApproved(invoice: Invoice): void;
  /** Its approval was undone from the toast. */
  onUndone(invoiceId: string): void;
  onDiscarded(): void;
  /** The business now has categories, or an account, that it did not have: the page reads them again. */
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
/** The next paper came up by itself: whoever goes by ear or by keyboard starts at its title, not at the top of the page. */
const focusTitle = () => requestAnimationFrame(() => {
  const title = document.querySelector<HTMLElement>("#main h1");
  if (!title || (document.activeElement !== null && document.activeElement !== document.body)) return;
  title.tabIndex = -1;
  title.focus({ preventScroll: true });
});
/** How long the next paper is on screen before it can be approved: a second tap meant for the last one lands on the same button. */
const SEEN_MS = 800;
const valuesOf = (invoice: Invoice) => Object.fromEntries(FIELD_KEYS.map((field) => [field, invoice[field] ?? ""])) as Record<FieldKey, string>;

/** The paper says it is paid. One the reader could not tell about is only asked, never answered for the owner. */
const saysPaid = (paper: InvoicePaper, warnings: readonly ReaderWarning[]) => (paper === "receipt" || warnings.some((warning) => warning.code === "paper_paid")) && !warnings.some((warning) => warning.code === "paper_payment_unsure");
/** Paid already, or it may be: only the owner knows how. */
const paidAlreadyBy = (paper: InvoicePaper, warnings: readonly ReaderWarning[]) => paper === "receipt" || warnings.some((warning) => warning.code === "paper_paid" || warning.code === "paper_payment_unsure");

/**
 * LH-082, the review of an invoice or a receipt on any width: one screen with what was read, the category already chosen
 * and two ways out, approve it as it is or discard it. It only asks about what could not be read or the reader doubted.
 * Filling one in by hand asks one question per screen. Nothing is approved without the owner's tap.
 */
export function CaptureFlow(props: CaptureFlowProps) {
  const { businessId, invoiceId, payload, headings, accounts, hasOpenYear, hasAnyYear, locale, hrefFor, onInvoice, onOpenForm, onApproved, onUndone, onDiscarded, onHeadingsChanged, wide } = props;
  const { capture } = useCaptureText();
  const copy = messages[locale].invoices;
  const gstCopy = messages[locale].purchases.gst;
  const groupLabels = messages[locale].workbookSettings.groups;
  const toast = useToast();
  const approvedToast = useApprovedToast(businessId, locale);
  const [askBankLine, bankLineDialog] = useBankLine(locale);
  const router = useRouter();

  const [invoice, setInvoice] = useState<Invoice>(payload.invoice);
  /** Not in pounds: the paper's own amounts are not the ones to file, so the currency and the total are asked. What the paper says is kept to be shown. */
  const [foreignTotal] = useState(() => (mustChooseCurrency(payload.warnings, payload.invoice.confidenceData?.currencyReference) ? [payload.invoice.total, payload.invoice.currencyReference].filter(Boolean).join(" ") : null));
  const [values, setValues] = useState<Record<FieldKey, string>>(() => ({ ...valuesOf(payload.invoice), ...(foreignTotal === null ? {} : { currencyReference: "", total: "", subtotal: "", taxAmount: "" }) }));
  const typedKey = `lh-capture-typed:${invoiceId}`;
  /** What could not be saved when it was left for later is still in its box. */
  const [drafts, setDrafts] = useState<Partial<Record<FieldKey, string>>>(() => { try { return JSON.parse(storage.get("session", typedKey) ?? "{}") as Partial<Record<FieldKey, string>>; } catch { return {}; } });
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
  const [payment, setPayment] = useState<PaymentDraft>(NO_PAYMENT);
  const { answer, accountId, paidOn, amount } = payment;
  /** How it stood when its line was opened, for «Cancel». */
  const paymentBefore = useRef(NO_PAYMENT);
  /** Written by the owner: until then the payment's date and amount are the paper's, corrections included. */
  const paymentTyped = useRef({ paidOn: false, amount: false });
  const [view, setView] = useState<FlowView>(props.initialView);
  const [steps, setSteps] = useState<StepId[]>([]);
  const [stepIndex, setStepIndex] = useState(0);
  /** The one thing being changed on the review: a detail, the category or the payment. */
  const [open, setOpen] = useState<FieldKey | "category" | "payment" | null>(() => (Object.keys(drafts)[0] as FieldKey | undefined) ?? null);
  const [busy, setBusy] = useState<"field" | "approve" | "discard" | "add" | "statement" | "cash" | "later" | null>(null);
  /** It does not look like an invoice: nothing is asked of it until the owner says it is one. */
  const [isInvoice, setIsInvoice] = useState(() => props.initialView === "manual" || !(payload.warnings ?? []).some((warning) => warning.code === "paper_other"));
  const [stepError, setStepError] = useState<string | null>(null);
  const [flowError, setFlowError] = useState<string | null>(null);
  const [codingError, setCodingError] = useState<string | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [readLines, setReadLines] = useState<{ description: string; quantity: number }[]>([]);
  const [suppliers, setSuppliers] = useState<string[]>([]);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [announce, setAnnounce] = useState("");
  const [offline, setOffline] = useState(false);
  /** How the last one ended. */
  const [ending, setEnding] = useState<"approved" | "discarded">("approved");
  const [gstNote, setGstNote] = useState(false);
  /** False when the ones left could not be asked for: then it does not say that none is. */
  const [allClear, setAllClear] = useState(true);
  /** What still waits in "To review" besides invoices: an unread photo, a bank line, a date. */
  const [elsewhere, setElsewhere] = useState(0);
  /** The ones left for later, once no other is left. */
  const [laterLeft, setLaterLeft] = useState(0);
  /** Its place among the ones reviewed one after another: "2 of 5". */
  const [run, setRun] = useState<Run | null>(null);
  const other = useOtherInvoice(payload.repeats);
  /** False while a paper that came up by itself has only just come up. */
  const [seen, setSeen] = useState(() => {
    try { return (JSON.parse(storage.get("session", `lh-review-run:${businessId}`) ?? "null") as { at?: string } | null)?.at !== invoiceId; } catch { return true; }
  });
  useEffect(() => {
    if (seen) return undefined;
    const timer = setTimeout(() => setSeen(true), SEEN_MS);
    return () => clearTimeout(timer);
  }, [seen]);
  /** Only a business registered for GST is asked for it when an invoice is filled in by hand. */
  const [asksGst, setAsksGst] = useState(false);
  /** What was asked when the page opened goes first and stays there: answering it moves nothing. */
  const [askedFirst] = useState(() => {
    const doubts = questionsFor(values, payload.warnings ?? []);
    const fields: FieldKey[] = ESSENTIAL_FIELDS.filter((field) => doubts.includes(field) || optionsFor(field, payload.choices ?? []));
    if (foreignTotal !== null) fields.unshift("currencyReference");
    return { fields, category: payload.coding.length === 0 && !payload.suggestedHeadingId };
  });
  /** Two of the details the books need could not be read from the photo: another one is quicker than writing them. */
  const [blurred] = useState(() => /^image\//.test(payload.document.originalMimeType) && foreignTotal === null && askedFirst.fields.filter((field) => !optionsFor(field, payload.choices ?? [])).length >= 2);
  const camera = useRef<HTMLInputElement>(null);
  const focusAfter = useRef<string | null>(null);
  const viewHeading = useRef<HTMLHeadingElement>(null);
  const pressing = useRef(false);

  const draftKey = `lh-capture-draft:${invoiceId}`;
  const stepsKey = `lh-capture-steps:${invoiceId}`;
  const paymentKey = `lh-capture-payment:${invoiceId}`;
  const recentKey = `lh-recent-headings:${businessId}`;
  const runKey = `lh-review-run:${businessId}`;

  const answered = useMemo(() => ({ category: headingId !== "" || split, payment: answer !== "" }), [headingId, split, answer]);
  const label = (field: string) => (capture.fields[paper] as Record<string, { label: string }>)[field]?.label ?? (capture.fields.invoice as Record<string, { label: string }>)[field]?.label ?? field;
  const words = (field: string) => (capture.fields[paper] as Record<string, { label: string; question: string; hint: string; where: string }>)[field] ?? (capture.fields.invoice as Record<string, { label: string; question: string; hint: string; where: string }>)[field];
  const entryFor = (field: string): FieldGuideEntry => guideEntry(paper, field) ?? guideEntry("invoice", field)!;
  const known = [...headings, ...added.filter((heading) => !headings.some((existing) => existing.id === heading.id))];
  const offered = known.filter((heading) => (heading.isActive && heading.blockedReason === null) || heading.id === headingId);

  // ---- Setup: the paper kind remembered for this invoice, the payment draft, the suppliers and the recent categories.
  useEffect(() => {
    storage.set("local", `lh-paper:${invoiceId}`, props.initialPaper);
    storage.set("session", typedKey, null);
    const recent = storage.get("local", recentKey);
    if (recent) try { setRecentIds((JSON.parse(recent) as string[]).filter((id) => typeof id === "string")); } catch { /* ignore */ }
    const stored = storage.get("session", paymentKey);
    // Taken back to correct: how it had been paid is proposed again.
    const paidBefore = invoice.paymentStatus ? invoice : (invoice as unknown as { correctedFrom?: Record<string, string | null> }).correctedFrom;
    const paidAccount = accounts.find((account) => account.id === paidBefore?.paidAccountId);
    const keepTyped = (saved: { paidOn: string; amount: string }) => {
      const own = proposedPayment(values, []);
      paymentTyped.current = { paidOn: saved.paidOn !== "" && saved.paidOn !== own.paidOn, amount: saved.amount !== "" && saved.amount !== own.amount };
    };
    if (stored) {
      try {
        const saved = JSON.parse(stored) as PaymentDraft;
        setPayment(saved);
        keepTyped(saved);
      } catch { /* ignore */ }
    } else if (paidBefore?.paymentStatus) {
      setPayment({ answer: answerFromStored(paidBefore.paymentStatus, paidAccount), accountId: paidBefore.paidAccountId ?? "", paidOn: paidBefore.paidOn ?? "", amount: paidBefore.amountDebited ?? "" });
      keepTyped({ paidOn: paidBefore.paidOn ?? "", amount: paidBefore.amountDebited ?? "" });
    } else if (saysPaid(props.initialPaper, payload.warnings ?? []) && canPayFromAccount) {
      // Paid already, and there is only one place it can have been paid from: that is the answer proposed.
      const only = accounts.filter((account) => account.isActive);
      const proposal = proposedPayment(values, only);
      if (only.length === 1 && proposal.paidOn && proposal.amount) setPayment({ answer: only[0].kind === "cash" ? "cash" : "account", accountId: only[0].id, paidOn: proposal.paidOn, amount: proposal.amount });
    }
    try { const stored = JSON.parse(storage.get("session", runKey) ?? "null") as Run | null; if (stored?.at === invoiceId) setRun(stored); } catch { /* ignore */ }
    let active = true;
    if (props.initialView === "manual") void fetch(`/api/businesses/${businessId}/profile`).then(async (response) => {
      const profile = response.ok ? await response.json() as { profile?: { gst?: { registered?: boolean } } } : null;
      if (active) setAsksGst(Boolean(profile?.profile?.gst?.registered));
    }).catch(() => undefined);
    void fetch(`/api/businesses/${businessId}/contacts`).then(async (response) => {
      if (!response.ok) return;
      const result = await response.json() as { contacts?: { name: string; kind?: string; defaultHeadingId?: string | null }[] };
      if (active) setSuppliers(likelySuppliers((result.contacts ?? []).filter((contact) => contact.kind !== "customer").map((contact) => ({ name: contact.name, filed: Boolean(contact.defaultHeadingId) })), payload.invoice.supplier));
    }).catch(() => undefined);
    return () => { active = false; };
    // (once per invoice)
  }, [invoiceId]);

  // A corrected total or date is also what was paid and when, unless the owner wrote something else. Not in pounds, only the owner knows the pounds.
  const paperPayment = proposedPayment({ ...values, ...drafts }, []);
  const inPounds = (drafts.currencyReference ?? values.currencyReference).trim().toUpperCase() === "GBP";
  useEffect(() => {
    if (answer !== "account" && answer !== "cash") return;
    if (!paymentTyped.current.paidOn && paperPayment.paidOn) setPayment((now) => ({ ...now, paidOn: paperPayment.paidOn }));
    if (!paymentTyped.current.amount && (paperPayment.amount || !inPounds)) setPayment((now) => ({ ...now, amount: paperPayment.amount }));
  }, [answer, paperPayment.paidOn, paperPayment.amount, inPounds]);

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
  const canSuggest = offered.length > 0 && isInvoice;
  useEffect(() => {
    if (chosenByOwner.current || headingId || split || !canSuggest) return;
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

  // Once «2 of 8» is drawn: it goes beside the title, which is made again for it and would lose the focus.
  const inRun = run !== null;
  useEffect(() => { if (inRun && props.initialView === "review") focusTitle(); }, [inRun, props.initialView]);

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
  // What is saved while the owner goes on is saved in the order they did it, and approving waits for it: a category still on
  // its way would reach the invoice between its last save and its approval, as a change made elsewhere.
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const send = (body: Record<string, unknown>) => {
    const sent = writes.current.then(() => sendReview(invoiceId, body));
    writes.current = sent;
    return sent;
  };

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
      const result = await send("currencyReference" in fields ? { ...fields, currencyChosen: foreignTotal !== null } : fields);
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
    setWarnings((current) => current.filter((warning) => !fields.includes(warning.field as FieldKey) && !(warning.code === "paper_not_pounds" && saved.currencyReference === "GBP")));
    setChoices((current) => current.filter((choice) => !fields.includes(choice.field as FieldKey)));
    setDrafts((current) => { const next = { ...current }; for (const field of fields) delete next[field]; return next; });
    onInvoice(saved);
  };

  const failureText = (code: string) => messageForError(code, copy);

  /** What is wrong with an answer, in words, or null. */
  const problemText = (field: FieldKey, value: string): string | null => {
    const problem = problemWith(field, value);
    if (problem === "required") return fillText(capture.errors.required, { field: label(field) });
    if (problem === "amount") return fillText(capture.errors.amount, { field: label(field) });
    if (problem === "date") return capture.errors.date;
    return problem === "currency" ? capture.errors.currency : null;
  };

  /** Validates and saves some fields (the owner's answer is now the record: the server marks them checked). */
  const saveFields = async (fields: Partial<Record<FieldKey, string>>): Promise<string | null> => {
    for (const [field, value] of Object.entries(fields) as [FieldKey, string][]) {
      const problem = problemText(field, value);
      if (problem) return problem;
    }
    const trimmed = Object.fromEntries(Object.entries(fields).map(([field, value]) => [field, (value ?? "").trim()])) as Partial<Record<FieldKey, string>>;
    // The currency is not asked: a paper is in pounds unless the owner changes it on the summary.
    if (foreignTotal === null && (paper === "receipt" || view === "manual") && (values.currencyReference ?? "").trim() === "" && !("currencyReference" in trimmed)) trimmed.currencyReference = "GBP";
    // The paper's own total would stay as if it were in the currency just chosen: it goes with it.
    const chosen = foreignTotal !== null && "currencyReference" in trimmed;
    const result = await send(chosen ? { ...(values.total === "" && !("total" in trimmed) ? { total: "", subtotal: "", taxAmount: "" } : {}), ...trimmed, currencyChosen: true } : trimmed);
    if ("code" in result) {
      if (result.code === "NETWORK_ERROR") { keepOffline(trimmed); return null; }
      if (result.code === "INVOICE_REPOSITORY_CONFLICT" && trimmed.currencyReference && !["GBP", "EUR", "USD"].includes(trimmed.currencyReference)) return capture.errors.currencyNotKept;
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
    // The question closes into its line, and whoever answered it goes on from there.
    if (view === "review") focusAfter.current = "[data-detail='category'] button";
    const next = rememberRecent(recentIds, id);
    setRecentIds(next);
    storage.set("local", recentKey, JSON.stringify(next));
    void saveCoding(id);
  };

  const addCategory = async (close: () => void) => {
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
      close();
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

  const changePayment = (next: PaymentDraft, typed?: "paidOn" | "amount") => {
    if (typed) paymentTyped.current[typed] = next[typed] !== "";
    setPayment(next);
    setPaymentError(null);
    // Nothing else to say about it: the question closes into its line.
    if (!typed && open === "payment" && !paidAlreadyBy(paper, warnings) && (next.answer === "unpaid" || next.answer === "own")) closePayment();
  };
  const closePayment = () => { setOpen(null); setPaymentError(null); focusAfter.current = "[data-detail='payment'] button"; };

  /** Paid in cash and there is no cash box yet: this makes it. */
  const openCash = async () => {
    setBusy("cash"); setPaymentError(null);
    const id = await openCashBox(businessId, hasAnyYear, locale);
    setBusy(null);
    if (!id) { setPaymentError(messages[locale].moneySettings.saveError); return; }
    const proposal = proposedPayment(values, []);
    setPayment({ answer: "cash", accountId: id, paidOn: proposal.paidOn, amount: proposal.amount });
    toast.show({ message: messages[locale].moneySettings.accountAdded });
    onHeadingsChanged();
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
  const notesFrom = (list: readonly ReaderWarning[]) => paperWarningTexts(importantNotes(list.filter((warning) => warning.code !== "paper_other" && (foreignTotal === null || warning.code !== "paper_not_pounds"))), capture.warnings, kind === "credit_note" ? "credit_note" : paper);
  const notes = notesFrom(warnings);
  // The lines the reader found, as a clue for the category: "2 × A4 paper, 1 × Toner".
  const linesText = readLines.slice(0, 4).map((line) => `${line.quantity && line.quantity !== 1 ? `${line.quantity} × ` : ""}${line.description ?? ""}`.trim()).filter(Boolean).join(", ");

  const asksCurrency = foreignTotal !== null && values.currencyReference.trim() === "";
  const questions: FieldKey[] = [...(asksCurrency ? ["currencyReference" as const] : []), ...questionsFor(values, warnings)];
  const canOpenCash = accountsFor("cash", "receipt", accounts).length === 0 && (hasOpenYear || !hasAnyYear);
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
      const checked = paymentFrom(answer, accountId, paidOn, amount);
      if (checked === "choose") return capture.errors.choose;
      if (checked === "invalid") return copy.paymentInvalid;
      return null;
    }
    const value = options.skip ? "" : drafts[step] ?? values[step];
    return saveFields({ [step]: value, ...(step === "total" && asksGst && drafts.taxAmount !== undefined ? { taxAmount: drafts.taxAmount } : {}) });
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
    const needed: readonly FieldKey[] = foreignTotal === null ? ESSENTIAL_FIELDS : ["currencyReference", ...ESSENTIAL_FIELDS];
    const missing = needed.filter((field) => current(field) === "" || (field === "total" && !((penceOf(current(field)) ?? 0) > 0)));
    if (missing.length > 0) {
      setFlowError(fillText(capture.simple.missing, { fields: missing.map((field) => label(field).toLowerCase()).join(", ") }));
      setOpen(missing[0]);
      focusAfter.current = `[data-detail="${missing[0]}"] input`;
      return;
    }
    if (!split && !headingId) { setCodingError(capture.errors.category); setOpen("category"); focusAfter.current = "[data-block='category'] h2"; return; }
    const howPaid = paymentFrom(answer === "" ? "unpaid" : answer, accountId, paidOn, amount);
    if (howPaid === "choose" || howPaid === "invalid") { setPaymentError(copy.paymentInvalid); paymentBefore.current = payment; setOpen("payment"); focusAfter.current = "[data-block='payment'] h2"; return; }
    // What the owner approves is the record: the details an approval needs are marked checked, with anything typed and not saved.
    const fields: Partial<Record<FieldKey, string>> = { ...drafts, supplier: current("supplier"), invoiceDate: current("invoiceDate"), total: current("total"), currencyReference: current("currencyReference") || "GBP", ...(foreignTotal === null ? {} : { subtotal: current("subtotal"), taxAmount: current("taxAmount") }) };
    for (const [field, value] of Object.entries(fields) as [FieldKey, string][]) {
      const problem = problemWith(field, value);
      if (problem) { setFlowError(problemText(field, value)); return; }
    }
    setBusy("approve");
    // On the way to the next one the buttons stay busy: this paper takes no second answer.
    let left = false;
    try {
      await writes.current;
      const result = await approvePaper(
        { invoiceId, fields, currencyChosen: foreignTotal !== null || Boolean(drafts.currencyReference?.trim()), taxAmount: current("taxAmount"), kind, headingId: split ? null : headingId, storedLine: payload.coding[0], payment: howPaid, askBankLine },
        (saved) => applySaved(saved, Object.keys(fields) as FieldKey[]),
      );
      if ("code" in result) { if (result.code !== NOT_SAID) failApproval(result.code); return; }
      setInvoice(result.invoice);
      onApproved(result.invoice);
      left = await finish("approved", result.invoice, result.gstNotClaimed);
    } finally { if (!left) setBusy(null); }
  };

  const pendingNow = () => fetch(`/api/businesses/${businessId}/invoices/pending`, { cache: "no-store" }).then(async (response) => (response.ok ? await response.json() as PendingInvoices : null)).catch(() => null);
  /** Opens another one waiting, in its place among them. */
  const openNext = (next: PendingInvoices["invoices"][number], place: Omit<Run, "at">) => {
    storage.set("session", runKey, JSON.stringify({ at: next.id, ...place }));
    router.replace(`${hrefFor(`/business/${businessId}/invoices/${next.id}`)}${next.unread ? "&mode=manual" : ""}`);
  };
  /** As it was before the tap: approved again with no answer, what was paid would go in as not paid. */
  const keepPaymentAnswer = () => { if (answer !== "") storage.set("session", paymentKey, JSON.stringify(payment)); };

  /** The end of this paper: its answers kept in the browser go, and the next one waiting opens; with none left, it says so. True when it opens another. */
  const finish = async (how: "approved" | "discarded", saved: Invoice, gstNotClaimed = false): Promise<boolean> => {
    const supplier = current("supplier");
    const say = (message: string) => {
      if (how === "approved") approvedToast(message, [approvedPaper(saved, supplier)], () => { keepPaymentAnswer(); onUndone(invoiceId); });
      else toast.show({ message, action: { label: capture.pending.undo, run: () => void undoDiscard(saved.updatedAt) } });
    };
    const said = how === "approved" ? fillText(capture.pending.approvedToast, { supplier }) : capture.pending.discardedToast;
    for (const key of [paymentKey, stepsKey, draftKey, typedKey]) storage.set("session", key, null);
    pendingChanged();
    const waiting = await pendingNow();
    const others = waiting?.invoices.filter((other) => other.id !== invoiceId) ?? [];
    const skipped = run?.skipped ?? [];
    const next = others.find((other) => !skipped.includes(other.id));
    if (next) {
      const done = (run?.done ?? 0) + 1;
      say(gstNotClaimed ? `${said}. ${capture.simple.gstNotClaimed}` : said);
      openNext(next, { done, total: done + others.length, skipped });
      return true;
    }
    storage.set("session", runKey, null);
    say(said);
    setEnding(how);
    setGstNote(gstNotClaimed);
    setAllClear(waiting !== null);
    setLaterLeft(others.length);
    setElsewhere(await fetch(`/api/businesses/${businessId}/pending-count`, { cache: "no-store" }).then(async (response) => (response.ok ? (await response.json() as { total?: number }).total ?? 0 : 0)).catch(() => 0));
    focusAfter.current = "heading";
    setView("done");
    return false;
  };

  /** «Later»: neither approved nor discarded. What was written is saved, and the next one not left for later opens. */
  const skip = async () => {
    setBusy("later"); setFlowError(null);
    const typed = Object.entries(drafts) as [FieldKey, string][];
    const valid = typed.filter(([field, value]) => value.trim() !== "" && problemWith(field, value) === null);
    const wrong = typed.filter(([field, value]) => value.trim() !== "" && problemWith(field, value) !== null);
    const refused = valid.length > 0 && await saveFields(Object.fromEntries(valid) as Partial<Record<FieldKey, string>>) !== null;
    await writes.current;
    const kept = refused ? typed : wrong;
    storage.set("session", typedKey, kept.length > 0 ? JSON.stringify(Object.fromEntries(kept)) : null);
    const waiting = await pendingNow();
    const skipped = [...(run?.skipped ?? []), invoiceId];
    const next = waiting?.invoices.find((other) => !skipped.includes(other.id));
    if (next) { openNext(next, { done: run?.done ?? 0, total: (run?.done ?? 0) + waiting!.invoices.length, skipped }); return; }
    storage.set("session", runKey, null);
    router.push(reviewListHref);
  };

  const failApproval = (code: string) => {
    // Approved meanwhile in another window: this one shows it as it is now, with nothing left to change.
    if (code === "INVALID_INVOICE_STATE") { toast.show({ message: copy.approvedElsewhere }); pendingChanged(); onHeadingsChanged(); return; }
    const coding = codingMessageFor(code, copy) ?? gstMessageFor(code, gstCopy);
    const paymentMessage = paymentMessageFor(code, copy);
    // The server knows the paper is not in pounds and this screen did not when it opened: the currency is asked now.
    if (code === "CURRENCY_NOT_CHOSEN") { setFlowError(failureText(code)); setOpen("currencyReference"); setDrafts((all) => ({ ...all, currencyReference: "" })); focusAfter.current = "[data-detail='currencyReference'] input"; } else if (coding) { setCodingError(coding); focusAfter.current = "[data-block='category'] h2"; } else if (paymentMessage) { setPaymentError(paymentMessage); paymentBefore.current = payment; setOpen("payment"); focusAfter.current = "[data-block='payment'] h2"; } else setFlowError(failureText(code));
  };

  /** Thrown away with one tap, and brought back with another. */
  const discard = async () => {
    setBusy("discard"); setFlowError(null);
    try {
      const response = await fetch(`/api/invoices/${invoiceId}/discard`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (!response.ok) { setFlowError(failureText((await response.json() as { error?: { code?: string } }).error?.code ?? "")); setBusy(null); return; }
      const thrownAway = await response.json() as Invoice;
      onDiscarded();
      if (!await finish("discarded", thrownAway)) setBusy(null);
    } catch { setFlowError(copy.networkError); setBusy(null); }
  };
  const undoDiscard = async (seenAt: string | null) => {
    const response = await fetch(`/api/invoices/${invoiceId}/correct`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ seen: seenAt }) }).catch(() => null);
    if (!response?.ok) {
      toast.show({ message: capture.pending.undoFailed, tone: "info", action: { label: capture.pending.seeInvoice, run: () => router.push(`/business/${businessId}/invoices/${invoiceId}?locale=${locale}&view=form`) } });
      return;
    }
    keepPaymentAnswer();
    pendingChanged();
    router.refresh();
    onUndone(invoiceId);
    toast.show({ message: fillText(capture.pending.undone, { supplier: current("supplier") || capture.pending.unknown }) });
  };

  /** The new photo takes this one's place, and is followed where the papers are uploaded. */
  const takeAnother = async (file: File | undefined) => {
    if (!file) return;
    setBusy("discard");
    queueFor(businessId).add([file]);
    await fetch(`/api/invoices/${invoiceId}/discard`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => undefined);
    pendingChanged();
    router.push(hrefFor(`/business/${businessId}/upload`));
  };

  /** It is the bank's: filed as a statement, and its import opens. */
  const refileAsStatement = async () => {
    setBusy("statement"); setFlowError(null);
    try {
      const response = await fetch(`/api/documents/${invoice.documentId}/type`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "bank_statement" }) });
      if (!response.ok) { setFlowError(capture.upload.refileFailed); setBusy(null); return; }
      const { statementReadingId } = await response.json() as { statementReadingId: string | null };
      pendingChanged();
      router.push(statementHref(hrefFor(`/business/${businessId}/movements/import`), statementReadingId));
    } catch { setFlowError(copy.networkError); setBusy(null); }
  };

  // ---- Pieces shared by the review and the steps.
  const paperChoice = kind === "credit_note" ? "credit_note" : paper;
  const paperOptions = [{ value: "invoice", label: capture.papers.invoice }, { value: "receipt", label: capture.papers.receipt }, { value: "credit_note", label: copy.kindCreditNote }];
  const categoryControl = (labelledBy?: string, valueShown = false) => offered.length === 0 ? (
    <>
      {codingError ? <Notice tone="error">{codingError}</Notice> : null}
      <Notice tone="info" action={<UseStandardCategories businessId={businessId} locale={locale} onDone={onHeadingsChanged} />}>{messages[locale].standardCategories.hint}</Notice>
    </>
  ) : (
    <CategoryPicker
      name="capture-category" legend={labelledBy ? undefined : words("category").question} labelledBy={labelledBy} headings={offered} groupLabels={groupLabels}
      value={headingId} onChange={chooseHeading} suggestedId={payload.suggestedHeadingId} valueShown={valueShown} recentIds={recentIds} error={codingError} footer={addControl}
    />
  );

  const paymentControl = (labelledBy?: string) => (
    <div className={styles.controlStack}>
      <PaymentQuestion
        name="capture-payment" legend={labelledBy ? undefined : words("payment").question} labelledBy={labelledBy} value={payment} onChange={changePayment} accounts={accounts} canPayFromAccount={canPayFromAccount}
        offerUnpaid={paper !== "receipt"} proposal={paperPayment} paperDay={ISO_DAY.test(values.invoiceDate) ? values.invoiceDate : ""} foreign={currency !== "GBP"} error={paymentError} disabled={busy === "cash"}
        onOpenCash={canOpenCash ? () => void openCash() : undefined}
      />
      {canPayFromAccount && (paper !== "receipt" || accountsFor("account", paper, accounts).length > 0) ? null : hasOpenYear || !hasAnyYear
        ? <div><AddAccountButton businessId={businessId} hasYear={hasAnyYear} variant="secondary" label={capture.paid.addAccount} onDone={onHeadingsChanged} /></div>
        : <div><ButtonLink variant="quiet" href={hrefFor(`/business/${businessId}/settings/accounts`)}>{capture.paid.addAccount}</ButtonLink></div>}
    </div>
  );

  const addControl = (close: () => void) => adding ? (
    <div className={styles.controlStack}>
      <Field label={capture.simple.categoryName} error={addError}>
        {(control) => <TextInput {...control} value={newCategory} maxLength={100} autoFocus enterKeyHint="done" onChange={(event) => { setNewCategory(event.target.value); setAddError(null); }} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void addCategory(close); } }} />}
      </Field>
      <div className="lh-actions">
        <Button variant="primary" busy={busy === "add"} busyLabel={capture.common.saving} onClick={() => void addCategory(close)}>{capture.simple.add}</Button>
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
  /** Beside the title: its place among the ones waiting, and the way to leave this one for later. */
  const headerExtras = {
    status: run ? fillText(capture.review.place, { n: run.done + (run.skipped?.length ?? 0) + 1, total: run.total }) : undefined,
    actions: <Button variant="quiet" busy={busy === "later"} disabled={busy !== null} onClick={() => void skip()}>{capture.pending.later}</Button>,
  };
  const reviewListHref = `/business/${businessId}/invoices?locale=${locale}&status=needs_review`;
  const title = kind === "credit_note" ? capture.review.titleOther : paper === "receipt" ? capture.review.titleReceipt : capture.review.titleInvoice;
  const live = <p className="sr-only" role="status" aria-live="polite">{announce}</p>;
  const offlineNotice = offline ? <Notice tone="warning">{capture.errors.offline}</Notice> : null;

  // ---- Screens.
  if (view === "done") {
    const owed = ending === "approved" && invoice.paymentStatus === "unpaid" && kind !== "credit_note" && paper !== "receipt";
    const left = laterLeft > 0 ? fillText(laterLeft === 1 ? capture.pending.laterLeftOne : capture.pending.laterLeft, { n: laterLeft })
      : elsewhere > 0 ? `${capture.pending.allClearBody}. ${fillText(elsewhere === 1 ? capture.pending.elsewhereOne : capture.pending.elsewhere, { n: elsewhere })}` : allClear ? capture.pending.allClearBody : null;
    const itself = ending === "approved" ? (owed ? capture.check.approvedUnpaid : capture.check.approvedBody) : left ? null : capture.pending.discardedBody;
    const goOn = laterLeft > 0 ? reviewListHref : elsewhere > 0 ? hrefFor(`/business/${businessId}/inbox`) : null;
    return (
      <div className={styles.flow}>
        <div className={styles.done} data-testid="capture-done">
          <svg className={styles.doneIcon} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 21a9 9 0 100-18 9 9 0 000 18zM8 12.5l3 3 5-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <h1 className={styles.doneTitle} ref={viewHeading} tabIndex={-1}>{ending === "approved" ? capture.check.approvedTitle : capture.pending.discardedTitle}</h1>
          <p className={styles.line}>{[itself, left].filter(Boolean).join(". ")}.</p>
          {gstNote ? <p className={styles.line}>{capture.simple.gstNotClaimed}.</p> : null}
          <div className={styles.doneActions}>
            {goOn ? <ButtonLink variant="primary" href={goOn}>{capture.pending.seeElsewhere}</ButtonLink> : null}
            <ButtonLink variant={goOn ? "secondary" : "primary"} href={hrefFor(`/business/${businessId}/upload`)}>{capture.check.uploadAnother}</ButtonLink>
          </div>
          <div className={styles.doneLinks}>
            <ButtonLink variant="quiet" href={listHref}>{capture.check.seeList}</ButtonLink>
            {ending === "approved" ? <Button variant="quiet" onClick={onOpenForm}>{capture.check.seeDetails}</Button> : null}
          </div>
        </div>
      </div>
    );
  }

  /** The paper: on a phone it opens over the page; on a wide window, folded, with a small picture of it that says what is inside. */
  const seePaper = (compare: boolean): ReactNode => !wide ? <SeePaper src={paperUrl} mimeType={payload.document.originalMimeType} label={paperLabel} compare={compare} /> : (
    <details className={styles.paper}>
      <summary className={styles.paperSummary}>
        {payload.document.originalMimeType === "image/jpeg" || payload.document.originalMimeType === "image/png" ? <img className={styles.paperThumb} src={paperUrl} alt="" loading="lazy" /> : null}
        <span className={`${styles.paperName} ${compare ? styles.compare : ""}`}>{compare ? capture.review.compare : capture.review.showPaper}</span>
      </summary>
      <div className={styles.paperBody}>{viewer}</div>
    </details>
  );

  const stepScreen = (step: StepId, position: number, total: number) => {
    const isFieldStep = step !== "category" && step !== "payment";
    const text = words(step);
    const entry = entryFor(step);
    const optional = isFieldStep && !isRequired(step as FieldKey);
    return (
      <div className={`${styles.flow} ${styles.task}`}>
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
                  {step === "category" ? categoryControl(questionId) : paymentControl(questionId)}
                  {stepError ? <Notice tone="error">{stepError}</Notice> : null}
                </>
              )}
              {step === "total" && asksGst ? (
                <Field label={words("taxAmount").label} optional>
                  {(control) => <AmountInput id={control.id} aria-describedby={control["aria-describedby"]} value={drafts.taxAmount ?? values.taxAmount} onValueChange={(value) => { setDrafts((all) => ({ ...all, taxAmount: value })); setStepError(null); }} />}
                </Field>
              ) : null}
              {step === "category" || step === "payment" ? null : seePaper(false)}
              <WhereToFind text={text.where} zone={entry.zones} paper={paper} />
            </>
          )}
        </GuidedStep>
      </div>
    );
  };

  if (view === "manual" && steps.length > 0 && stepIndex < steps.length) return stepScreen(steps[stepIndex], stepIndex + 1, steps.length);

  if (!isInvoice) return (
    <div className={`lh-page ${styles.flow} ${styles.review} ${styles.task}`} data-wide>
      {live}
      <div className={styles.reviewHead}><PageHeader title={capture.review.titleOther} {...headerExtras} back={{ href: listHref, label: copy.backToList }} /></div>
      <div className={styles.reviewPaper}>
        {wide ? <section className={styles.paperOpen} aria-label={capture.review.documentTitle}>{viewer}</section> : seePaper(false)}
      </div>
      <section className={styles.reviewBody} aria-labelledby="not-invoice-title" data-testid="not-an-invoice">
        <h2 className={styles.blockTitle} id="not-invoice-title">{capture.pending.reasons.other}</h2>
        {flowError ? <Notice tone="error">{flowError}</Notice> : null}
        <Button fullWidth busy={busy === "statement"} disabled={busy !== null} onClick={() => void refileAsStatement()}>{capture.upload.isStatement}</Button>
        <Button fullWidth busy={busy === "discard"} disabled={busy !== null || !seen} onClick={() => void discard()}>{capture.simple.discard}</Button>
        <Button fullWidth disabled={busy !== null} onClick={() => { setFlowError(null); setIsInvoice(true); focusAfter.current = "[data-testid='simple-review'] button"; }}>{capture.pending.yesInvoice}</Button>
      </section>
    </div>
  );

  // The review: what was read, in as few lines as it takes.
  const chosen = known.find((heading) => heading.id === headingId);
  const paidAlready = paidAlreadyBy(paper, warnings);
  /** The reader could not prove it: it is looked at beside the paper. */
  const compare = warnings.some((warning) => warning.code === "paper_not_proven");
  const paymentOpen = open === "payment" || paidAlready;
  const kindDoubt = warnings.some((warning) => ["paper_credit_note", "paper_other", "paper_kind_unsure"].includes(warning.code));
  const kindChoice = <SegmentedChoice legend={capture.review.paperQuestion} name="capture-paper" value={paperChoice} options={paperOptions} onChange={(value) => void setPaperChoice(value)} />;
  const closeDetail = (field: FieldKey) => { focusAfter.current = `[data-detail="${field}"] button`; setOpen(null); setStepError(null); setDrafts((all) => { const next = { ...all }; delete next[field]; return next; }); };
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
        <span className={styles.factChange}>
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span className="sr-only">{capture.common.change}</span>
        </span>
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
    // Leaving the box says at once what is wrong with it; nothing typed is lost.
    const onLeave = (event: FocusEvent<HTMLFormElement>) => {
      // Safari does not say which button took the focus, and an error drawn now would move «Cancelar» away from the pointer.
      if (pressing.current) return;
      if (event.currentTarget.contains(event.relatedTarget) || !(drafts[field] ?? "").trim()) return;
      const problem = problemText(field, drafts[field]!);
      if (problem) { setOpen(field); setStepError(problem); }
    };
    const title = field === "currencyReference" && asked ? capture.currency.paidIn : asked && isEssential(field) && values[field].trim() === "" ? words(field).question : label(field);
    return (
      <form className={`${styles.controlStack} ${styles.question}`} key={field} data-detail={field} noValidate onSubmit={(event) => { event.preventDefault(); if (busy === null) void saveDetail(field); }} onBlur={onLeave}
        onPointerDown={() => { pressing.current = true; }} onPointerUp={() => { pressing.current = false; }} onPointerCancel={() => { pressing.current = false; }}>
        <Field label={title}
          hint={field === "total" && foreignTotal && asked ? fillText(capture.currency.paperSays, { amount: foreignTotal }) : asked ? warningText(field) : undefined} error={editing ? stepError : undefined}>
          {(control) => (
            <FieldInput
              paper={paper} field={field} value={drafts[field] ?? values[field]} values={{ ...values, ...drafts }} invoiceId={invoiceId} suppliers={suppliers} enterKeyHint="done" question={title} keptOnly={foreignTotal !== null}
              onChange={(value) => { setDrafts((all) => ({ ...all, [field]: value })); setOpen(field); setStepError(null); }}
              id={control.id} aria-describedby={control["aria-describedby"]} aria-invalid={control["aria-invalid"]}
            />
          )}
        </Field>
        {editing || values[field].trim() !== "" ? (
          <div className="lh-row-actions">
            <Button type="submit" variant="secondary" busy={busy === "field" && editing} busyLabel={capture.common.saving}>{editing ? capture.common.save : capture.common.looksRight}<span className="sr-only"> {label(field)}</span></Button>
            {editing && (!asked || options) ? <Button variant="quiet" onClick={() => closeDetail(field)}>{capture.common.cancel}</Button> : null}
          </div>
        ) : null}
      </form>
    );
  };

  const toChoose = EXTRA_FIELDS.filter((field) => optionsFor(field, choices)).length;
  const reasons = noteReasons(importantNotes(warnings)).filter((reason) => reason !== "other");
  const repeats = notes.length > 0 ? payload.repeats : null;
  // Said by the other one's own line, once it is here.
  const shown = repeats ? other : null;
  const otherNotes = shown ? notesFrom(warnings.filter((warning) => warning.code !== "paper_possible_duplicate")) : notes;
  const same = shown ? sameIn(shown.invoice, payload.invoice) : null;
  const noteTitle = reasons[0] === "duplicate" && same?.number ? capture.pending.sameNumber : reasons[0] === "duplicate" && same?.total && same.date ? capture.pending.sameTotalDate : reasons[0] ? capture.pending.reasons[reasons[0]] : undefined;
  const askPhoto = blurred && questions.length >= 2 && !repeats;
  const agreed = readersAgreed(invoice as unknown as Parameters<typeof readersAgreed>[0]) && questions.length === 0 && choices.length === 0;
  // Not known when the page opened: it is asked at once, and the reader's own choice, if it comes, is only marked in it.
  const categoryAsked = askedFirst.category && !chosenByOwner.current;
  const categoryOpen = !split && (open === "category" || categoryAsked || !chosen);
  const categoryBlock = categoryOpen || split ? (
    <section className={styles.factOpen} aria-labelledby="capture-bought-title" data-block="category" key="category">
      <h2 className={styles.blockTitle} id="capture-bought-title" tabIndex={-1}>{words("category").question}</h2>
      {split ? (
        <Notice tone="info" action={<Button variant="secondary" onClick={onOpenForm}>{capture.review.fullForm}</Button>}>{capture.bought.splitHint}</Notice>
      ) : (
        <>
          {chosen && open === "category" ? <p className={styles.line}>{fillText(capture.simple.categoryNow, { name: chosen.displayName })}</p> : null}
          {(categoryAsked && open !== "category") || linesText ? <p className={styles.muted} role="status">{categoryAsked && chosen && open !== "category" ? <>{capture.simple.chosenByReader} <strong data-testid="chosen-category">{chosen.displayName}</strong></> : choosing ? capture.simple.choosing : linesText || capture.bought.none}</p> : null}
          {categoryControl("capture-bought-title", open === "category" ? Boolean(chosen) : categoryAsked)}
          {chosen && open === "category" ? <div><Button variant="quiet" onClick={() => { setOpen(null); setAdding(false); focusAfter.current = "[data-detail='category'] button"; }}>{capture.common.cancel}</Button></div> : null}
        </>
      )}
    </section>
  ) : row("category", label("category"), chosen!.displayName, () => { setOpen("category"); focusAfter.current = "[data-block='category'] h2"; }, codingError ?? undefined, "chosen-category");
  // A credit note is not paid by the owner: unless its money already came back, there is nothing to say.
  const nothingToPay = kind === "credit_note" && (answer === "" || answer === "unpaid") && !paymentError;
  const paymentBlock = nothingToPay ? null : paymentOpen ? (
    <section className={styles.factOpen} aria-labelledby="capture-paid-title" data-block="payment" key="payment">
      <h2 className={styles.blockTitle} id="capture-paid-title" tabIndex={-1}>{words("payment").question}</h2>
      {paidAlready && answer === "" ? <p className={styles.muted}>{capture.simple.paymentSkip}</p> : null}
      {paymentControl("capture-paid-title")}
      {paidAlready ? null : <div><Button variant="quiet" onClick={() => { setPayment(paymentBefore.current); closePayment(); }}>{capture.common.cancel}</Button></div>}
    </section>
  ) : row("payment", label("payment"), answer === "own" ? capture.paid.receiptOwn : accounts.find((account) => account.id === accountId)?.name ?? copy.notPaidYet, () => {
    paymentBefore.current = payment;
    // Marked in the question as its line says it.
    if (answer === "" && paper !== "receipt") setPayment({ ...payment, answer: "unpaid" });
    setOpen("payment");
    focusAfter.current = "[data-block='payment'] h2";
  });
  const approveButton = <Button key="approve" variant={repeats || askPhoto ? "secondary" : "primary"} fullWidth busy={busy === "approve"} busyLabel={capture.common.saving} disabled={!seen || (busy !== null && busy !== "approve")} onClick={() => void approve()}>{repeats ? capture.pending.isAnother : capture.check.approve}</Button>;
  const discardButton = <Button key="discard" variant={repeats ? "primary" : "secondary"} fullWidth busy={busy === "discard"} busyLabel={capture.common.saving} disabled={(!seen && Boolean(repeats)) || (busy !== null && busy !== "discard")} onClick={() => void discard()}>{capture.simple.discard}</Button>;
  return (
    <div className={`lh-page ${styles.flow} ${styles.review} ${styles.task}`} data-wide>
      {live}
      <div className={styles.reviewHead}><PageHeader title={title} {...headerExtras} back={{ href: listHref, label: copy.backToList }} /></div>
      <div className={styles.reviewPaper}>
        {wide ? <section className={styles.paperOpen} aria-label={capture.review.documentTitle}>{viewer}</section> : seePaper(compare)}
      </div>
      <div className={styles.reviewBody} data-testid="simple-review">
        {bankLineDialog}
        {offlineNotice}
        {flowError ? <Notice tone="error">{flowError}</Notice> : null}
        {askPhoto ? (
          <Notice tone="warning" title={capture.pending.blurred} action={<Button variant="primary" busy={busy === "discard"} disabled={busy !== null} onClick={() => camera.current?.click()}>{capture.upload.takeAnother}</Button>}>
            <p className={styles.line}>{capture.pending.blurredHint}</p>
            <input ref={camera} hidden type="file" accept="image/*" capture="environment" aria-label={capture.upload.takeAnother} onChange={(event) => void takeAnother(event.currentTarget.files?.[0])} />
          </Notice>
        ) : null}
        {notes.length > 0 ? (
          <Notice tone="warning" title={noteTitle} action={shown ? <ButtonLink href={`${shown.documentDownloadUrl}${shown.documentDownloadUrl.includes("?") ? "&" : "?"}inline=1`} external>{capture.pending.seeItsPaper}</ButtonLink> : repeats ? <ButtonLink href={hrefFor(`/business/${businessId}/invoices/${repeats}`)}>{capture.pending.seeOther}</ButtonLink> : undefined}>
            {shown ? <p className={styles.line}><OtherInvoice other={shown} mine={payload.invoice} locale={locale} href={`/business/${businessId}/invoices/${shown.invoice.id}?locale=${locale}`} /></p> : null}
            {otherNotes.length > 0 ? <details className={styles.why}>
              <summary>{otherNotes.length > 1 ? fillText(capture.pending.moreNotes, { n: otherNotes.length - 1 }) : capture.pending.why}</summary>
              {otherNotes.map((note) => <p className={styles.line} key={note}>{note}.</p>)}
            </details> : null}
          </Notice>
        ) : agreed ? (
          <p className={styles.agreed} data-testid="readers-agreed">
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12.5l4 4 10-10" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
            {capture.pending.agreed}
          </p>
        ) : null}
        {compare && wide ? <p className={`${styles.line} ${styles.compare}`}>{capture.review.compare}</p> : null}
        {kindDoubt ? kindChoice : null}
        <div className={styles.facts}>
          {askedFirst.fields.map(detail)}
          {askedFirst.category || split ? categoryBlock : null}
          {ESSENTIAL_FIELDS.filter((field) => !askedFirst.fields.includes(field)).map(detail)}
          {askedFirst.category || split ? null : categoryBlock}
          {paymentBlock}
        </div>

        <StickyActions>
          {/* One that may be repeated is thrown away unless the owner says it is another. */}
          <div className={`${styles.decide} ${repeats ? styles.decideRepeated : ""}`}>
            {repeats ? [discardButton, approveButton] : [approveButton, discardButton]}
          </div>
        </StickyActions>

        <details className={styles.otherCases} open={EXTRA_FIELDS.includes(open as FieldKey) || undefined}>
          <summary>{capture.simple.more}{toChoose > 0 ? <span className={styles.toChoose}>{fillText(capture.choice.toChoose, { n: toChoose })}</span> : null}</summary>
          <div className={`${styles.otherCasesBody} ${styles.controlStack}`}>
            {kindDoubt ? null : kindChoice}
            <div className={styles.facts}>{EXTRA_FIELDS.filter((field) => !askedFirst.fields.includes(field)).map(detail)}</div>
            <div><Button variant="quiet" onClick={onOpenForm}>{capture.review.fullForm}</Button></div>
          </div>
        </details>
      </div>
    </div>
  );
}

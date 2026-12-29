"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { messages } from "@/i18n/config";
import type { AccountHeading } from "@/modules/accounting/heading-service";
import { formatPence } from "@/modules/accounting/money";
import type { PaymentLineChoice } from "@/modules/invoices/invoice-service";
import { dueText } from "@/ui/due-text";
import { formatDate, formatMoney } from "@/ui/format";
import { Badge, Button, ErrorState, LoadingState, Notice, PageHeader, focusFirstInvalid, todayIso, useConfirm, useToast } from "@/ui/primitives";
import { useIsWide } from "../../_money/useIsWide";
import { pendingChanged } from "@/ui/shell/pending-count";
import { useUrlLocale } from "@/ui/useUrlLocale";

import moneyStyles from "../../_money/money.module.css";
import { UseStandardCategories } from "@/ui/standard-categories/UseStandardCategories";

import { inYourFavour, lacksPayment } from "../_components/invoice-text";
import { NO_PAYMENT, PaymentQuestion, type PaymentDraft } from "../_components/PaymentQuestion";
import { useBankLine } from "../_components/useBankLine";
import { approvedPaper, useApprovedToast } from "../_components/useApprovedToast";
import { CaptureFlow, type FlowView } from "./CaptureFlow";
import { answerFromStored, isPaperParam, mustChooseCurrency, paperWarnings, paperWarningTexts, paymentFrom, type InvoicePaper } from "./capture-shared";
import { CodingBlock } from "./CodingBlock";
import { DocumentPreview } from "./DocumentPreview";
import { InvoiceSummary } from "./InvoiceSummary";
import { ReviewFields } from "./ReviewFields";
import { SeePaper } from "./SeePaper";
import styles from "./review.module.css";
import {
  codingMessageFor, fill, gstExtras, gstMessageFor, ISO_DAY, invoiceDescription, messageForError, MIN_APPROVAL_CONFIDENCE, paymentMessageFor, penceOf, REQUIRED_FIELDS,
  type ApprovalReason, type CodingLine, type FieldKey, type Invoice, type Kind, type MoneyAccount, type Payment, type ReviewPayload,
} from "./review-shared";

type BusyAction = "save" | "payment" | "void" | "correct" | null;
/** Why an approved invoice cannot be taken back to correct it, as the server says it. */
type CorrectionRefusal = "CORRECTION_BANK" | "CORRECTION_CLOSED" | "CORRECTION_FILED";
type ApiError = { error?: { code?: string }; lines?: PaymentLineChoice[] };

const DEFAULT_LINES: CodingLine[] = [{ headingId: "", amount: "" }];
// An answer that says the viewer may look but not change: the page turns read-only instead of failing.
const FORBIDDEN_CODES = ["BUSINESS_ACCESS_DENIED", "INSUFFICIENT_CAPABILITY"];

export function ReviewClient({ businessId, invoiceId, canEdit }: { businessId: string; invoiceId: string; canEdit: boolean }) {
  const { locale, hrefFor } = useUrlLocale();
  const toast = useToast();
  const approvedToast = useApprovedToast(businessId, locale);
  const confirm = useConfirm();
  const [askBankLine, bankLineDialog] = useBankLine(locale);
  const copy = messages[locale].invoices;
  const gstCopy = messages[locale].purchases.gst;
  const groupLabels = messages[locale].workbookSettings.groups;

  const [payload, setPayload] = useState<ReviewPayload | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [headings, setHeadings] = useState<AccountHeading[]>([]);
  const [lines, setLines] = useState<CodingLine[]>(DEFAULT_LINES);
  const [split, setSplit] = useState(false);
  const [suggested, setSuggested] = useState(false);
  const [kind, setKind] = useState<Kind>("invoice");
  // What the page looked like after the load and after every successful save; "dirty" is a difference from it.
  const [snapshot, setSnapshot] = useState("");
  const [codingError, setCodingError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The server refused to approve without knowing which currency the paper goes in. */
  const currencyAsked = useRef(false);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [invalidTick, setInvalidTick] = useState(0);
  // The initial load keeps the error code, so its message follows a later language change.
  const [loadErrorCode, setLoadErrorCode] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState<BusyAction>(null);
  const [forbidden, setForbidden] = useState(false);
  const [accounts, setAccounts] = useState<MoneyAccount[]>([]);
  const [hasOpenYear, setHasOpenYear] = useState(false);
  const [hasAnyYear, setHasAnyYear] = useState(true);
  // null: the payment step is closed; "approve" asks it before approving, "change" after approval.
  const [paymentStep, setPaymentStep] = useState<"approve" | "change" | null>(null);
  const [payment, setPayment] = useState<PaymentDraft>(NO_PAYMENT);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [reasons, setReasons] = useState<ApprovalReason[]>([]);
  const [reasonsVersion, setReasonsVersion] = useState(0);
  const [refusal, setRefusal] = useState<CorrectionRefusal | null>(null);

  // LH-082: an invoice to review opens on the simple screen (CaptureFlow) on any width; "?view=form" is this full form,
  // which an approved one always shows. "?mode=manual" asks one question per screen.
  const wide = useIsWide();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const viewParam = searchParams?.get("view") ?? null;
  const modeParam = searchParams?.get("mode") ?? null;
  const paperParam = searchParams?.get("paper") ?? null;
  const [storedPaper, setStoredPaper] = useState<InvoicePaper | null>(null);
  const [flowApproved, setFlowApproved] = useState(false);
  const [flowDiscarded, setFlowDiscarded] = useState(false);
  useEffect(() => {
    try { const stored = window.localStorage.getItem(`lh-paper:${invoiceId}`); if (isPaperParam(stored)) setStoredPaper(stored); } catch { /* private mode */ }
  }, [invoiceId]);
  const formRef = useRef<HTMLFormElement>(null);
  /** Everything beside the paper: the payment is out of the form. */
  const columnRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const focusAfterRender = useRef<string | null>(null);
  const readOnly = !canEdit || forbidden;
  /** The invoice on screen now: the toast of one approved before may still be there. */
  const onScreen = useRef<string | null>(invoiceId);
  useEffect(() => { onScreen.current = invoiceId; return () => { onScreen.current = null; }; }, [invoiceId]);

  useEffect(() => {
    // A superseded load (strict-mode remount, new params, a retry) must not overwrite what the user has started editing.
    let active = true;
    void Promise.all([
      fetch(`/api/invoices/${invoiceId}/review`),
      fetch(`/api/businesses/${businessId}/headings`),
      fetch(`/api/businesses/${businessId}/money-accounts`),
      fetch(`/api/businesses/${businessId}/financial-years`),
    ]).then(async ([response, headingsResponse, accountsResponse, yearsResponse]) => {
      const next = await response.json() as ReviewPayload;
      if (!active) return;
      if (!response.ok) { setLoadErrorCode(next.error?.code ?? "REVIEW_FAILED"); return; }
      if (!headingsResponse.ok) { setLoadErrorCode("REVIEW_FAILED"); return; }
      const loadedHeadings = await headingsResponse.json() as AccountHeading[];
      if (!active) return;
      // Without accounts or an open year the business account option is offered disabled; the other two still work.
      const loadedAccounts = accountsResponse.ok ? await accountsResponse.json() as MoneyAccount[] : [];
      const loadedYears = yearsResponse.ok ? await yearsResponse.json() as { status: string }[] : [];
      if (!active) return;
      const loadedValues = Object.fromEntries((["supplier", "invoiceNumber", "invoiceDate", "dueDate", "subtotal", "taxAmount", "total", "currencyReference", "notes"] as const).map((field) => [field, next.invoice[field] ?? ""]));
      // Not in pounds: the currency is the owner's to choose, so none is there until then.
      if (next.invoice.reviewState !== "approved" && mustChooseCurrency(next.warnings, next.invoice.confidenceData?.currencyReference)) loadedValues.currencyReference = "";
      const loadedKind = next.kind ?? "invoice";
      let loadedLines = DEFAULT_LINES;
      let loadedSplit = false;
      let loadedSuggested = false;
      if (next.coding.length > 0) {
        loadedLines = next.coding;
        loadedSplit = next.coding.length > 1;
      } else if (next.suggestedHeadingId) {
        loadedLines = [{ headingId: next.suggestedHeadingId, amount: "" }];
        loadedSuggested = true;
      }
      setAccounts(loadedAccounts);
      setHasOpenYear(loadedYears.some((year) => year.status === "open"));
      setHasAnyYear(!yearsResponse.ok || loadedYears.length > 0);
      setHeadings(loadedHeadings);
      setPayload(next);
      setKind(loadedKind);
      setValues(loadedValues);
      setLines(loadedLines);
      setSplit(loadedSplit);
      setSuggested(loadedSuggested);
      setSnapshot(JSON.stringify({ values: loadedValues, kind: loadedKind, lines: loadedLines, split: loadedSplit }));
    }).catch(() => { if (active) setLoadErrorCode("NETWORK_ERROR"); });
    return () => { active = false; };
  }, [invoiceId, businessId, reloadKey]);

  // What still blocks approval; re-read after every save. A failed read just shows no list: approving still checks it.
  const invoiceLoaded = payload !== null;
  useEffect(() => {
    if (!invoiceLoaded) return;
    let active = true;
    void fetch(`/api/invoices/${invoiceId}/lines`).then(async (response) => {
      if (!response.ok) return;
      const result = await response.json() as { reasons?: ApprovalReason[] };
      if (active) setReasons(result.reasons ?? []);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [invoiceId, reasonsVersion, invoiceLoaded]);

  const current = JSON.stringify({ values, kind, lines, split });
  const dirty = snapshot !== "" && current !== snapshot;
  const approved = payload?.invoice.reviewState === "approved";
  const voided = Boolean(payload?.invoice.voidedAt);
  const discarded = voided && !approved;
  /** Nobody writes on it as it is: a few lines tell what it says. */
  const settled = approved || voided;
  const locked = settled || readOnly;
  const flowWanted = modeParam === "manual" || viewParam !== "form";
  const flowActive = Boolean(payload) && !readOnly && ((!voided && (!approved || flowApproved)) || flowDiscarded) && flowWanted;
  // Leaving the guided review for the full form reads the invoice again, so the form shows what the flow saved.
  const wasFlow = useRef(false);
  const flowSaved = useRef(false);
  useEffect(() => {
    if (wasFlow.current && !flowActive && flowSaved.current) { flowSaved.current = false; setReloadKey((key) => key + 1); }
    wasFlow.current = flowActive;
  }, [flowActive]);
  const urlWith = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams?.toString() ?? "");
    for (const [key, value] of Object.entries(changes)) { if (value === null) next.delete(key); else next.set(key, value); }
    return `${pathname}?${next.toString()}`;
  };

  // Leaving the page with changes that were never saved asks first.
  useEffect(() => {
    if (!dirty || locked) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, locked]);

  // Focus moves are asked for before a state change and carried out once the new screen is on the page.
  useEffect(() => {
    const key = focusAfterRender.current;
    if (!key) return;
    // The page itself, once it has been read again.
    if (key === "title") {
      const title = payload ? document.querySelector<HTMLElement>("#main h1, h1") : null;
      if (title) { focusAfterRender.current = null; title.tabIndex = -1; title.focus(); }
      return;
    }
    focusAfterRender.current = null;
    const target = key === "heading" ? document.getElementById("payment-title") : key === "question" ? document.getElementById("payment-question") : columnRef.current?.querySelector<HTMLElement>(`[data-focus-key="${key}"]`);
    target?.focus();
    if (key === "question") target?.scrollIntoView({ block: "nearest" });
  });
  useEffect(() => { if (invalidTick > 0 && formRef.current) focusFirstInvalid(formRef.current); }, [invalidTick]);
  useEffect(() => { if (error) errorRef.current?.scrollIntoView({ block: "nearest" }); }, [error]);
  useEffect(() => { if (codingError) document.getElementById("coding-error")?.scrollIntoView({ block: "nearest" }); }, [codingError]);

  const totalPence = penceOf(values.total);
  const leftPence = totalPence === null ? null : lines.reduce((left, line) => left - (penceOf(line.amount) ?? 0), totalPence);

  // One line carries the whole total implicitly; split lines must leave nothing to assign.
  // undefined keeps the stored coding (a single category with no usable total yet); null stops the save.
  const codingPayload = (): CodingLine[] | null | undefined => {
    if (!split) {
      const headingId = lines[0]?.headingId ?? "";
      if (!headingId) return [];
      return totalPence !== null && totalPence > 0 ? [{ headingId, amount: formatPence(totalPence), ...gstExtras(lines[0]) }] : undefined;
    }
    if (lines.some((line) => !line.headingId || penceOf(line.amount) === null)) { setCodingError(copy.codingInvalid); return null; }
    if (leftPence !== 0) { setCodingError(copy.codingLeftError); return null; }
    return lines.map((line) => ({ headingId: line.headingId, amount: formatPence(penceOf(line.amount)!), ...gstExtras(line) }));
  };

  const showFailure = (code: string | undefined) => {
    if (code && FORBIDDEN_CODES.includes(code)) setForbidden(true);
    const codingMessage = codingMessageFor(code, copy);
    const paymentMessage = paymentMessageFor(code, copy);
    const gstMessage = gstMessageFor(code, gstCopy);
    if (code === "CURRENCY_NOT_CHOSEN") {
      currencyAsked.current = true;
      setFieldErrors({ currencyReference: messageForError(code, copy) });
      setValues((all) => ({ ...all, currencyReference: "" }));
      setPaymentStep(null);
      requestAnimationFrame(() => document.querySelector<HTMLElement>("[aria-invalid='true']")?.focus());
    } else if (codingMessage) setCodingError(codingMessage);
    else if (gstMessage) setCodingError(gstMessage);
    else if (paymentMessage && paymentStep !== null) setPaymentError(paymentMessage);
    else setError(paymentMessage ?? messageForError(code, copy));
  };

  /** Saves the fields and the category. Returns the saved invoice, or null when nothing was saved (the error is on screen). */
  const save = async (options: { quiet?: boolean; approving?: boolean } = {}): Promise<Invoice | null> => {
    setError(null); setCodingError(null); setFieldErrors({});
    const coding = codingPayload();
    if (coding === null) return null;
    const sent = current;
    const currencyChosen = (values.currencyReference ?? "").trim() !== "" && (currencyAsked.current || mustChooseCurrency(payload?.warnings, payload?.invoice.confidenceData?.currencyReference));
    setBusy("save");
    try {
      const response = await fetch(`/api/invoices/${invoiceId}/review`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...values, kind, ...(options.approving ? { approving: true } : {}), ...(coding === undefined ? {} : { coding }), ...(currencyChosen ? { currencyChosen } : {}) }) });
      const result = await response.json() as Invoice & ApiError;
      if (!response.ok) { showFailure(result.error?.code); return null; }
      setPayload((previous) => previous && { ...previous, invoice: result });
      if (coding !== undefined) setSuggested(false);
      setSnapshot(sent);
      setReasonsVersion((version) => version + 1);
      if (!options.quiet) toast.show({ message: copy.saved });
      return result;
    } catch { setError(messageForError("NETWORK_ERROR", copy)); return null; } finally { setBusy(null); }
  };

  const activeAccounts = accounts.filter((account) => account.isActive);
  const canPayFromAccount = activeAccounts.length > 0 && hasOpenYear;

  const paymentStatus = payload?.invoice.paymentStatus ?? null;
  /** A receipt approved without saying how it was paid. */
  const paymentMissing = payload ? lacksPayment(payload.invoice as unknown as Parameters<typeof lacksPayment>[0]) : false;
  const notInPounds = (values.currencyReference ?? "").trim().toUpperCase() !== "GBP";
  const paperDay = ISO_DAY.test(values.invoiceDate ?? "") ? values.invoiceDate : "";
  /** One owed is paid now; a receipt, or a paper being approved, was paid on its own date. */
  const paymentProposal = (step: "approve" | "change") => ({
    paidOn: step === "change" && paymentStatus === "unpaid" && !paymentMissing ? todayIso() : paperDay,
    amount: !notInPounds && totalPence !== null && totalPence > 0 ? formatPence(totalPence) : "",
  });

  /** Opens the payment question with the stored payment, or with the only account there is. */
  const openPayment = (step: "approve" | "change") => {
    const invoice = payload?.invoice;
    const only = step === "change" && paymentStatus === "unpaid" && canPayFromAccount && activeAccounts.length === 1 ? activeAccounts[0] : null;
    if (step === "change" && (paymentStatus === "paid" || paymentStatus === "paid_privately")) {
      setPayment({ answer: answerFromStored(paymentStatus, accounts.find((account) => account.id === invoice?.paidAccountId)), accountId: invoice?.paidAccountId ?? "", paidOn: invoice?.paidOn ?? "", amount: invoice?.amountDebited ?? "" });
    } else setPayment(only ? { answer: only.kind === "cash" ? "cash" : "account", accountId: only.id, ...paymentProposal(step) } : NO_PAYMENT);
    setPaymentError(null); setError(null); setCodingError(null);
    focusAfterRender.current = "question";
    setPaymentStep(step);
  };

  const requiredLowConfidence = REQUIRED_FIELDS.some((field) => (payload?.invoice.confidenceData?.[field] ?? 1) < MIN_APPROVAL_CONFIDENCE);
  // The approve request only approves what is stored, so anything unsaved (or an unsaved suggestion) is saved first.
  // A required field still marked low confidence is saved too: pressing Approve is the owner's check.
  const needsSaveBeforeApprove = dirty || suggested || requiredLowConfidence;

  const startApprove = async () => {
    if (needsSaveBeforeApprove && !await save({ quiet: true, approving: true })) return;
    openPayment("approve");
  };

  /** The fields the server refused at approval, each with the words for why. */
  const approvalFieldErrors = (invoice: Invoice): Partial<Record<FieldKey, string>> => {
    const found: Partial<Record<FieldKey, string>> = {};
    for (const field of REQUIRED_FIELDS) {
      if ((values[field] ?? "").trim() === "") found[field] = copy.fillBeforeApproving;
      else if ((invoice.confidenceData?.[field] ?? 0) < MIN_APPROVAL_CONFIDENCE) found[field] = copy.checkThenSave;
    }
    return found;
  };

  const paymentPayload = (): Payment | null => {
    const answer = paymentFrom(payment.answer, payment.accountId, payment.paidOn, payment.amount);
    if (typeof answer !== "string") return answer;
    setPaymentError(answer === "choose" ? copy.paymentRequired : copy.paymentInvalid);
    return null;
  };

  /** What of the bank pays it now: said to be paid, it may have been matched with a movement, and then it is not changed but taken off. */
  const paymentNow = async (): Promise<ReviewPayload["payment"]> => {
    try { const response = await fetch(`/api/invoices/${invoiceId}/review`); return response.ok ? (await response.json() as ReviewPayload).payment : undefined; } catch { return undefined; }
  };

  const submitPayment = async () => {
    if (!payload || paymentStep === null) return;
    setError(null); setCodingError(null); setPaymentError(null);
    const answered = paymentPayload();
    if (answered === null) return;
    const approving = paymentStep === "approve";
    let stored = payload.invoice;
    if (approving && needsSaveBeforeApprove) {
      const saved = await save({ quiet: true, approving: true });
      if (!saved) return;
      stored = saved;
    }
    setBusy("payment");
    try {
      const send = (answer: Payment) => approving
        ? fetch(`/api/invoices/${invoiceId}/review`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "approve", payment: answer }) })
        : fetch(`/api/invoices/${invoiceId}/payment`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(answer) });
      let response = await send(answered);
      let result = await response.json() as Invoice & ApiError;
      if (!response.ok && result.lines) {
        const bankLine = await askBankLine(result.lines, answered, !approving);
        if (bankLine === null) return;
        response = await send({ ...answered, bankLine } as Payment);
        result = await response.json() as Invoice & ApiError;
      }
      if (!response.ok) {
        if (result.error?.code === "INVOICE_INVALID_FOR_APPROVAL") {
          // Mark each field that is missing or unchecked and close the step: the owner fixes them, then approves again.
          setFieldErrors(approvalFieldErrors(stored));
          setPaymentStep(null);
          setError(copy.approvalRequired);
          setInvalidTick((tick) => tick + 1);
        } else showFailure(result.error?.code);
        return;
      }
      const paidNow = await paymentNow();
      setPayload((previous) => previous && { ...previous, invoice: result, ...(paidNow ? { payment: paidNow } : {}) });
      if (approving) approvedToast(copy.approved, [approvedPaper(result, result.supplier ?? copy.rowTitleUnknown)], () => backInReview(result.id)); else toast.show({ message: result.paymentStatus === "unpaid" ? copy.savedUnpaid : copy.paymentSaved });
      focusAfterRender.current = approving ? "heading" : "change";
      setPaymentStep(null);
    } catch { setError(messageForError("NETWORK_ERROR", copy)); } finally { setBusy(null); }
  };

  /** Its approval was undone: read again as it is now, or opened when another one is on screen. Nothing when the owner has left the review. */
  const backInReview = (id: string) => {
    if (onScreen.current === null) return;
    if (onScreen.current !== id) { router.push(hrefFor(`/business/${businessId}/invoices/${id}`)); return; }
    readAgain();
  };
  const readAgain = () => {
    focusAfterRender.current = "title";
    setFlowApproved(false); setFlowDiscarded(false); setPayload(null); setPaymentStep(null); setRefusal(null); setReloadKey((key) => key + 1);
  };

  /** What happens to its payment, said before it does: a bank line goes back to «Por revisar», and one typed by hand stays in Movements and counts on its own. */
  const forPayment = (bank: string, typed: string, typedPence = payload?.payment?.typedPence ?? 0) =>
    typedPence === 0 ? bank : typedPence >= bankLinesPence ? typed : `${bank} ${copy.typedStays}`;

  /** «Not paid», when a bank line paid it: the invoice waits for its payment again. The server asks about one typed by hand, which will count beside it: the person has just been told so and gone on. */
  const takeBankPaymentOff = async (typedPence?: number) => {
    if (!await confirm({ title: copy.bankPaymentOffTitle, body: forPayment(copy.bankPaymentOffBody, copy.bankPaymentOffTyped, typedPence), confirmLabel: copy.bankPaymentOff, cancelLabel: copy.cancel })) return;
    setBusy("payment"); setError(null); setPaymentError(null);
    try {
      const told = typedPence ?? payload?.payment?.typedPence ?? 0;
      const answer: Payment = { status: "unpaid", ...(told > 0 ? { bankLine: "none" } : {}) };
      const response = await fetch(`/api/invoices/${invoiceId}/payment`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(answer) });
      const result = await response.json() as Invoice & ApiError;
      // Paid by hand since this page was read: nobody was told yet that it stays.
      if (!response.ok && result.lines) { setBusy(null); await takeBankPaymentOff(bankLinesPence); return; }
      if (!response.ok) { showFailure(result.error?.code); return; }
      setPayload((previous) => previous && { ...previous, invoice: result, payment: { bankLinesPence: 0 } });
      toast.show({ message: forPayment(copy.bankPaymentOffDone, copy.bankPaymentOffTypedDone, told) });
      focusAfterRender.current = "change";
    } catch { setError(messageForError("NETWORK_ERROR", copy)); } finally { setBusy(null); }
  };

  const cancelPayment = () => {
    focusAfterRender.current = paymentStep === "approve" ? "approve" : "change";
    setPaymentStep(null);
    setPaymentError(null);
  };

  const voidInvoice = async () => {
    const confirmed = await confirm({ title: copy.voidTitle, body: bankLinesPence > 0 ? forPayment(copy.voidBodyBank, copy.voidBodyTyped) : copy.voidBody, confirmLabel: copy.voidInvoice, cancelLabel: copy.cancel, tone: "danger" });
    if (!confirmed) return;
    setBusy("void"); setError(null); setPaymentError(null);
    try {
      const response = await fetch(`/api/invoices/${invoiceId}/void`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const result = await response.json() as Invoice & ApiError;
      if (!response.ok) { showFailure(result.error?.code); return; }
      setPayload((previous) => previous && { ...previous, invoice: result });
      toast.show({ message: copy.voided });
      focusAfterRender.current = "title";
    } catch { setError(messageForError("NETWORK_ERROR", copy)); } finally { setBusy(null); }
  };

  /** «Corregir», or «Revisar de nuevo» for one voided or discarded: the same invoice goes back to review and opens there. */
  const correct = async (releaseBank = false) => {
    if (!payload) return;
    const asset = lines.some((line) => line.isAsset);
    if (!voided && !releaseBank && !await confirm({ title: copy.correctTitle, body: [bankLinesPence > 0 ? forPayment(copy.correctBodyBank, copy.correctBodyTyped) : copy.correctBody, ...(asset ? [copy.correctAsset] : [])].join(" "), confirmLabel: copy.correct, cancelLabel: copy.cancel, tone: "default" })) return;
    setBusy("correct"); setError(null); setRefusal(null);
    try {
      const response = await fetch(`/api/invoices/${invoiceId}/correct`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ seen: payload.invoice.updatedAt, ...(releaseBank ? { releaseBank: true } : {}) }) });
      if (!response.ok) {
        const code = (await response.json() as ApiError).error?.code;
        if (code === "CORRECTION_BANK" || code === "CORRECTION_CLOSED" || code === "CORRECTION_FILED") setRefusal(code); else showFailure(code);
        return;
      }
      // An answer left on this phone from before is not how it was paid in the end, which is what the server proposes.
      try { window.sessionStorage.removeItem(`lh-capture-payment:${invoiceId}`); } catch { /* private mode: nothing kept */ }
      pendingChanged();
      router.replace(urlWith({ view: null, mode: null }));
      readAgain();
    } catch { setError(messageForError("NETWORK_ERROR", copy)); } finally { setBusy(null); }
  };

  const changeLine = (index: number, change: Partial<CodingLine>) => {
    setLines((previous) => previous.map((line, at) => at === index ? { ...line, ...change } : line));
    if (change.headingId !== undefined) setSuggested(false);
  };
  const startSplit = () => { setSplit(true); setLines((previous) => [{ headingId: previous[0]?.headingId ?? "", amount: "", ...(previous[0]?.gstTreatment ? { gstTreatment: previous[0].gstTreatment } : {}) }, { headingId: "", amount: "" }]); };
  const removeLine = (index: number) => {
    const next = lines.filter((_, at) => at !== index);
    setLines(next);
    if (next.length === 1) setSplit(false);
  };
  const changeValue = (field: FieldKey, value: string) => {
    setValues((previous) => ({ ...previous, [field]: value }));
    setFieldErrors((previous) => (field in previous ? { ...previous, [field]: undefined } : previous));
  };

  const invoice = payload?.invoice;
  const paidAccount = accounts.find((account) => account.id === invoice?.paidAccountId);
  const paidPence = penceOf(invoice?.amountDebited);
  const bankLinesPence = payload?.payment?.bankLinesPence ?? 0;
  /** In how many payments. */
  const bankLines = (payload?.payment as { bankLines?: number } | undefined)?.bankLines ?? 0;
  const paymentSummary = paymentStatus === "paid"
    ? fill(bankLines > 1 ? copy.paymentPaidParts : copy.paymentPaidSummary, { count: bankLines, account: paidAccount?.name ?? "-", date: invoice?.paidOn ? formatDate(invoice.paidOn, locale) : "-", amount: paidPence === null ? "-" : formatMoney(paidPence) })
    : bankLinesPence > 0 ? fill(copy.paymentPartSummary, { paid: formatMoney(bankLinesPence) })
    : invoice && inYourFavour(invoice) ? copy.stateInYourFavour : paymentMissing ? copy.statePaymentMissing : paymentStatus === "unpaid" ? copy.paymentUnpaidSummary : paymentStatus === "paid_privately" ? copy.paymentPrivateSummary : copy.paymentNoneSummary;
  const due = paymentStatus === "unpaid" && !paymentMissing && invoice && !inYourFavour(invoice) && ISO_DAY.test(invoice.dueDate ?? "") ? dueText(invoice.dueDate!, todayIso(), locale) : null;

  const title = invoice?.supplier || copy.reviewTitleUnknown;
  const stateBadge = voided ? <Badge tone="neutral">{discarded ? copy.badgeDiscarded : copy.badgeVoided}</Badge> : approved ? copy.inBooks : <Badge tone="warning">{copy.badgeNeedsReview}</Badge>;
  const anyBusy = busy !== null;
  // LH-082 (AUT-4): entered by the reader by itself, as the invoices list says.
  const autoApproved = approved && invoice?.approvedBy === "reader";
  const readAsReceipt = (invoice as unknown as { readerPaper?: { kind?: string } } | undefined)?.readerPaper?.kind === "receipt";
  const chosenPaper = kind === "credit_note" ? "credit_note" : isPaperParam(paperParam) ? paperParam : storedPaper ?? "invoice";

  if (flowActive && payload) {
    return (
      <CaptureFlow
        key={invoiceId}
        businessId={businessId} invoiceId={invoiceId} payload={payload} headings={headings} accounts={accounts} hasOpenYear={hasOpenYear} hasAnyYear={hasAnyYear} locale={locale} hrefFor={hrefFor}
        initialPaper={readAsReceipt ? "receipt" : isPaperParam(paperParam) ? paperParam : storedPaper ?? "invoice"} wide={wide} onHeadingsChanged={() => setReloadKey((key) => key + 1)}
        initialView={(modeParam === "manual" ? "manual" : "review") satisfies FlowView}
        onInvoice={(next) => { flowSaved.current = true; setPayload((previous) => previous && { ...previous, invoice: next }); }}
        onApproved={(next) => { setFlowApproved(true); setPayload((previous) => previous && { ...previous, invoice: next }); }}
        onDiscarded={() => setFlowDiscarded(true)} onUndone={backInReview}
        onOpenForm={() => { setFlowApproved(false); router.replace(urlWith({ view: "form", mode: null })); }}
      />
    );
  }

  const guidedLink = !readOnly && !locked && payload ? (
    <Button variant="quiet" onClick={() => router.replace(urlWith({ view: null, mode: null }))}>{messages[locale].capture.review.guided}</Button>
  ) : null;

  const paymentQuestion = paymentStep === null ? null : (
    <div className={moneyStyles.stack} id="payment-step">
      <h3 className={`${moneyStyles.subTitle} ${styles.question}`} id="payment-question" tabIndex={-1}>{copy.paymentQuestion}</h3>
      {!canPayFromAccount ? <p className={moneyStyles.muted}>{copy.noAccountsHint} <Link href={hrefFor(`/business/${businessId}/settings/accounts`)}>{copy.accountsSettingsLink}</Link></p> : null}
      <PaymentQuestion
        name="payment-choice" labelledBy="payment-question" value={payment} onChange={(next) => { setPayment(next); setPaymentError(null); }} accounts={accounts} canPayFromAccount={canPayFromAccount}
        offerUnpaid={paymentStep === "approve" ? chosenPaper !== "receipt" : paymentStatus !== "unpaid"} proposal={paymentProposal(paymentStep)} paperDay={paperDay} foreign={notInPounds} error={paymentError} disabled={busy === "payment"}
      />
      <div className="lh-actions">
        <Button variant="primary" busy={busy === "payment"} onClick={() => void submitPayment()}>{paymentStep === "approve" ? copy.confirmApprove : copy.savePayment}</Button>
        <Button variant="secondary" disabled={busy === "payment"} onClick={cancelPayment}>{copy.cancel}</Button>
      </div>
    </div>
  );
  const paidAlready = paymentStatus !== "unpaid" && paymentStatus !== null;
  const kindName = chosenPaper === "credit_note" ? copy.kindCreditNote : chosenPaper === "receipt" ? messages[locale].capture.papers.receipt : copy.kindInvoice;
  const paperUrl = payload ? `${payload.documentDownloadUrl}${payload.documentDownloadUrl.includes("?") ? "&" : "?"}inline=1` : "";
  const seePaper = payload && !wide ? (
    <SeePaper src={paperUrl} mimeType={payload.document.originalMimeType} label={fill(copy.originalAlt, { name: payload.document.originalFileName })} downloadUrl={payload.documentDownloadUrl} />
  ) : null;
  // LH-082: what the reader noted about the paper as a whole (its lines, or the document), as on the phone.
  const readerNotes = payload && !settled && paperWarnings(payload.warnings ?? [], chosenPaper).length > 0 ? (
    <Notice tone="warning">{paperWarningTexts(payload.warnings ?? [], messages[locale].capture.warnings, chosenPaper).join(". ")}</Notice>
  ) : null;
  const errorNotice = error ? <div ref={errorRef}><Notice tone="error">{error}</Notice></div> : null;

  return (
    <div className="lh-page" data-wide>
      {bankLineDialog}
      <PageHeader
        title={title} description={invoice ? [kindName, invoiceDescription(invoice, locale)].filter(Boolean).join(" · ") : undefined} back={{ href: hrefFor(`/business/${businessId}/invoices`), label: copy.backToList }}
        status={invoice ? <span data-testid="review-state">{stateBadge}{autoApproved ? <> <span data-testid="review-auto-approved"><Badge tone="neutral">{messages[locale].capture.list.autoApproved}</Badge></span></> : null}</span> : undefined}
      />
      {readOnly ? <Notice tone="info">{copy.readOnly}</Notice> : null}
      {guidedLink ? <div>{guidedLink}</div> : null}
      {loadErrorCode ? (
        <ErrorState
          title={copy.loadErrorTitle}
          body={messageForError(loadErrorCode, copy)}
          retry={{ label: copy.retry, onClick: () => { setLoadErrorCode(null); setReloadKey((key) => key + 1); } }}
        />
      ) : !payload ? (
        <LoadingState label={copy.loadingReview} />
      ) : (
        <div className={moneyStyles.reviewGrid}>
          {wide ? <DocumentPreview copy={copy} fileName={payload.document.originalFileName} mimeType={payload.document.originalMimeType} downloadUrl={payload.documentDownloadUrl} /> : null}
          <div className={styles.column} ref={columnRef}>
            {voided ? (
              <Notice tone="warning" action={readOnly ? undefined : <Button variant="primary" busy={busy === "correct"} disabled={anyBusy} onClick={() => void correct()}>{copy.reviewAgain}</Button>}>{discarded ? copy.discardedBanner : copy.voidedBanner}</Notice>
            ) : null}
            {approved && !voided ? (
              <section className={`lh-card ${moneyStyles.stack}`} aria-labelledby="payment-title">
                <h2 className={moneyStyles.sectionTitle} id="payment-title" tabIndex={-1}>{copy.paymentTitle}</h2>
                <p className={moneyStyles.line}><span data-testid="payment-summary">{paymentSummary}</span>{due ? <> · <span className={due.late ? "lh-late" : undefined}>{due.text}</span></> : null}</p>
                {!readOnly && paymentStep === null ? (
                  <div>
                    {bankLinesPence > 0 ? (
                      <Button variant="secondary" data-focus-key="change" disabled={anyBusy} onClick={() => void takeBankPaymentOff()}>{copy.bankPaymentOff}</Button>
                    ) : (
                      <Button variant={paidAlready ? "quiet" : "primary"} data-focus-key="change" disabled={anyBusy} onClick={() => openPayment("change")}>
                        {paymentMissing ? copy.sayPayment : paymentStatus === "unpaid" ? copy.markAsPaid : copy.changePayment}
                      </Button>
                    )}
                  </div>
                ) : null}
                {paymentStep === "change" ? paymentQuestion : null}
              </section>
            ) : null}
            {locked ? (
              <>
                {seePaper}
                <section className={`lh-card ${moneyStyles.stack}`} aria-labelledby="fields-title">
                  <h2 className={moneyStyles.sectionTitle} id="fields-title">{copy.summaryTitle}</h2>
                  {readerNotes}
                  <InvoiceSummary copy={copy} locale={locale} invoice={payload.invoice} kind={kind} coding={lines.filter((line) => line.headingId !== "")} categoryName={(id) => headings.find((heading) => heading.id === id)?.displayName ?? "-"} />
                </section>
                {refusal ? (
                  <Notice tone="warning" action={refusal === "CORRECTION_BANK" ? <Button disabled={anyBusy} onClick={() => void correct(true)}>{forPayment(copy.correctRelease, copy.correctReleaseTyped)}</Button> : undefined}>
                    {refusal === "CORRECTION_BANK" ? forPayment(copy.correctBank, copy.correctTyped) : refusal === "CORRECTION_FILED" ? copy.correctFiled : copy.correctClosed}
                  </Notice>
                ) : null}
                {errorNotice}
                {approved && !voided && !readOnly && paymentStep === null ? (
                  <div className="lh-row-actions">
                    <Button variant="quiet" busy={busy === "correct"} disabled={anyBusy} onClick={() => void correct()}>{copy.correct}</Button>
                    <Button variant="quiet" busy={busy === "void"} disabled={anyBusy} onClick={() => void voidInvoice()}>{copy.voidInvoice}</Button>
                  </div>
                ) : null}
              </>
            ) : (
              <>
                {seePaper}
                <section className="lh-card" aria-labelledby="fields-title">
                  <form ref={formRef} className={moneyStyles.stack} noValidate onSubmit={(event) => event.preventDefault()}>
                    <h2 className={moneyStyles.sectionTitle} id="fields-title">{copy.extractedFields}</h2>
                    {readerNotes}
                    <ReviewFields
                      copy={copy} kind={kind} onKind={setKind} values={values} onValue={changeValue} confidence={payload.invoice.confidenceData} warnings={payload.warnings ?? []}
                      fieldErrors={fieldErrors} disabled={locked} suppliersHref={hrefFor(`/business/${businessId}/contacts`)}
                    />
                    <CodingBlock
                      copy={copy} gstCopy={gstCopy} groupLabels={groupLabels} headings={headings} lines={lines} split={split} suggested={suggested} disabled={locked}
                      codingError={codingError} leftText={leftPence === null ? "-" : formatPence(leftPence)} setupHref={hrefFor(`/business/${businessId}/settings/workbook`)}
                      standardCategories={<UseStandardCategories businessId={businessId} locale={locale} onDone={() => setReloadKey((key) => key + 1)} />} standardCategoriesHint={messages[locale].standardCategories.hint}
                      onChangeLine={changeLine} onStartSplit={startSplit} onRemoveLine={removeLine} onAddLine={() => setLines((previous) => [...previous, { headingId: "", amount: "" }])}
                    />
                    {paymentStep === "approve" ? paymentQuestion : null}
                    {reasons.length > 0 ? (
                      <Notice tone="warning" title={gstCopy.reasonsTitle}>
                        <ul className={styles.reasonList}>{reasons.map((reason) => <li key={reason}>{gstCopy.reasons[reason] ?? reason}</li>)}</ul>
                      </Notice>
                    ) : null}
                    {errorNotice}
                    {dirty ? <p className={moneyStyles.muted}>{copy.unsavedHint}</p> : null}
                    <div className="lh-actions">
                      <Button variant="secondary" busy={busy === "save"} busyLabel={copy.saving} disabled={anyBusy} onClick={() => void save()}>{copy.save}</Button>
                      <Button variant={paymentStep === null ? "primary" : "secondary"} data-focus-key="approve" disabled={anyBusy || paymentStep !== null} onClick={() => void startApprove()}>{copy.approve}</Button>
                    </div>
                  </form>
                </section>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

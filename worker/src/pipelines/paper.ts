import { z } from "zod";
import {
  PAPER_KINDS,
  PAPER_PAYMENTS,
  type InvoicePaper,
  type PaperKind,
  type PaperPayment,
} from "../contract.ts";
import { fitImage } from "../documents/image.ts";
import type { LlmClient } from "../types.ts";
import { detectDecimalMark, parseAmount, type DecimalMark } from "./evidence.ts";

// What kind of paper an invoice_read document is and what it shows about its
// payment. The app may enter a reading by itself, and a credit note or a paid
// receipt entered as an unpaid invoice is wrong with every digit right. So
// nothing here guesses: two looks have to say the same, or it is "unsure".

/** The last two keys of a reading's answer: after the values, so they do not change how those are read. */
export const paperAnswer = {
  paperKind: z.enum(PAPER_KINDS),
  payment: z.enum(PAPER_PAYMENTS),
};
/** Read back: a missing or unknown answer is "unsure", never a failed reading. */
export const paperAnswerRead = {
  paperKind: paperAnswer.paperKind.catch("unsure"),
  payment: paperAnswer.payment.catch("unsure"),
};
export const PAPER_INSTRUCTION =
  "Last, classify the paper. paperKind: invoice (a supplier asks for payment of goods or services), receipt (a till or card receipt, proof of a sale), credit_note (a credit note or refund), other (delivery note, quote, estimate, order, pro forma, statement of account), or unsure. payment: paid only when the paper itself shows it was paid in full (a PAID stamp, a card slip, cash and change, nothing left to pay); unpaid only when it asks for payment (amount due, due date, bank details) and shows no payment made; otherwise unsure.";

export const UNSURE: InvoicePaper = { kind: "unsure", payment: "unsure" };
export const paperOf = (answer: { paperKind: PaperKind; payment: PaperPayment }): InvoicePaper => ({
  kind: answer.paperKind,
  payment: answer.payment,
});

/** Two looks at the same paper: only what both say stands. */
export function agreedPaper(a: InvoicePaper, b: InvoicePaper | null | undefined): InvoicePaper {
  return {
    kind: b && a.kind === b.kind ? a.kind : "unsure",
    payment: b && a.payment === b.payment ? a.payment : "unsure",
  };
}

const LOOK_JSON = z.toJSONSchema(z.strictObject(paperAnswer), { target: "draft-7" });
const LOOK_READ = z.object(paperAnswerRead);
/**
 * One look at the picture of a page with a text layer, asking only what paper it
 * is. A PAID stamp is often a drawing the text layer does not have.
 */
export async function lookAtPaper(
  llm: LlmClient,
  image: Uint8Array,
  system: string,
  signal?: AbortSignal,
): Promise<InvoicePaper> {
  const answer = await llm.completeJson({
    system: system + " " + PAPER_INSTRUCTION,
    user: "Paper image 1",
    images: [await fitImage(image, 1000)],
    parse: LOOK_READ,
    schema: LOOK_JSON,
    maxTokens: 60,
    thinking: "off",
    signal,
  });
  return paperOf(answer);
}

/** The parts of one document: parts that cannot tell are left out, parts that contradict each other are "unsure". */
export function joinedPaper(parts: InvoicePaper[]): InvoicePaper {
  const one = <T extends string>(values: T[]) => {
    const said = new Set(values.filter((v) => v !== "unsure"));
    return said.size === 1 ? [...said][0] : ("unsure" as const);
  };
  return { kind: one(parts.map((p) => p.kind)), payment: one(parts.map((p) => p.payment)) };
}

const TITLES: [Exclude<PaperKind, "unsure">, string][] = [
  ["credit_note", "(?:(?:tax|vat|gst|sales) )?credit (?:note|memo|memorandum)|refund(?: note| receipt)?|nota de (?:cr[eé]dito|abono)|factura rectificativa|abono|avoir|(?:facture|note) d['’]avoir|note de cr[eé]dit|fatura de cr[eé]dito"],
  [
    "other",
    "(?:delivery|despatch|dispatch|goods received|collection) (?:note|docket|advice)|packing (?:slip|list|note)|quot(?:e|ation)|estimate|pro[- ]?forma(?: invoice)?|(?:purchase |sales |work )?order(?: confirmation| acknowledgement)?|statement(?: of account)?|account statement|remittance(?: advice)?|customer statement|albar[aá]n|presupuesto|factura proforma|pedido|extracto de cuenta|bon de (?:livraison|commande)|relev[eé](?: de compte)?|devis|guia de (?:remessa|transporte)|or[cç]amento|extrato(?: de conta)?|(?:(?:payment|final|friendly|overdue|first|second|account) )*reminder(?: notice| letter)?|(?:final|overdue|payment) (?:notice|demand)|demand for payment|(?:lettre de )?rappel|recordatorio de pago|aviso de pagamento",
  ],
  ["receipt", "(?:(?:sales|till|cash|card|payment|official|customer) )?receipt|sales slip|recibo|ticket(?: de caisse)?|re[cç]u|factura simplificada|fatura simplificada"],
  ["invoice", "(?:(?:tax|vat|gst|sales|commercial|copy) )*invoice(?: \\(?copy\\)?)?|factura|facture|fatura|(?:your )?(?:(?:electricity|gas|water|energy|fuel|telephone|phone|mobile|broadband|internet|utility) )?bill"],
];
/** Other languages of the island's suppliers for "paid", and never for how or when to pay. */
const PAID_ABROAD = [
  // "Facture acquittée", "Réglée le 5/9 par carte", "Payé", "Règlement reçu"; not "doit être réglée", nor the English "payee".
  String.raw`(?<!être )(?<!\p{L})(?:acquitt[ée]e?|sold[ée]e|payée?)(?!\p{L})|(?<!être )(?<!\p{L})r[ée]gl[ée]e? (?:le|par|en|ce)(?!\p{L})`,
  String.raw`(?<!\p{L})(?:r[eè]glement|paiement|virement|ch[eè]que) re[cç]us?(?!\p{L})`,
  // "Pago por transferência em 14/09", "Pagamento recebido", "Pago recibido", "Abonado"; not "Pago por transferencia", which is how to.
  String.raw`(?<!ser |de )(?<!\p{L})pag[oa] (?:por|com|em|en|el|no dia)(?!\p{L})[^;]{0,40}?\d{1,2}[/.-]\d{1,2}|(?<!\p{L})(?:pagamento|pago|transfer[eê]ncia|transferencia|cobro) (?:recebid|recibid|efetuad|efectuad|realizad)[oa]`,
  String.raw`(?<!\p{L})(?:pagad|cobrad|abonad|liquidad|quitad)[oa](?!\p{L})`,
].join("|");
// A title printed on its own ("CREDIT NOTE") says what the paper is; with a number
// ("Invoice INV-7") it may only name another paper, so it counts when there is no other.
const BARE = TITLES.map(([kind, t]) => [kind, new RegExp(`^(?:${t})$`, "i")] as const);
const NUMBERED = TITLES.map(
  ([kind, t]) => [kind, new RegExp(`^(?:${t})(?: (?:number|num|no|n[ºo°]|ref|reference|#))?[.:]*(?: [#a-z0-9/._-]*\\d[a-z0-9/._-]*)?$`, "i")] as const,
);

const DUE = /^(?:balance|amount|total|payment|sum|now)?\s*(?:still )?(?:due|outstanding|owing|to pay|payable|pendiente)(?: now)?(?: (?:gbp|£))?$/i;
const PAID_TITLE = /^(?:(?:paid|payment received)(?: in full| with thanks| by \w+(?: card)?)?(?: (?:on )?[\d][\d/. -]*(?:\w{3,9} \d{2,4})?)?|pagad[oa]|cobrado)$/i;
/** What a till or a card terminal prints. */
const SLIP =
  /\b(?:change (?:due|given)|cash tendered|auth(?:orisation)? code|card payment(?!s)|paid by (?:card|cash|visa|mastercard|debit|credit)|(?:visa|mastercard|maestro|amex|debit|contactless)\b.*(?:\*{2,}|x{4,}) ?\d{4}|tarjeta\b.*\*{2,} ?\d{4})/i;
const ASKS =
  /\b(?:(?:payment|amount|balance|total) (?:is )?(?:due|terms)|due date|payment within|(?:strictly )?net \d+ days|terms\b.*\b\d+ days|\d+ days net|please pay|pay by|bank transfer|sort code|iban|bacs)\b/i;
/** "Paid" in a sentence about the future or a condition says nothing about this paper. */
const PAID_BOILERPLATE =
  /\b(?:until|unless|if|when|once|not|to be|must be|should be|be|is|are|been) (?:fully |not )?paid\b|\bpaid (?:for|within|before|after|late)\b|\bpaid (?:in|out)\b(?! full)/gi;
/** Any trace of a payment made, or one that will be taken: enough to not say "unpaid", not enough to say "paid". */
const TRACE =
  /\b(?:paid|deposit|part payment|payments? (?:received|made|to date|taken)|received with thanks|payment method|ending (?:in )?\d{4}|direct debit|credit note|on account|domiciliad[oa]|payments?\W{1,3}(?:with )?(?:many )?thank(?:s| you)|pd|in credit)\b/i;
const TRACE_ABROAD = new RegExp(PAID_ABROAD, "iu");
const PAID_NOTHING = /^(?:amount |total |less )?(?:paid|payments?|deposit)(?: (?:received|made|paid|to date))?$/i;

/** An amount of nothing. */
const ZERO = String.raw`(?:gbp |£ ?|\| ?|: ?)*(?:0+(?:[.,]0+)?(?![.,]?\d)|nil\b|zero\b)`;
/** Usual wording about paying, or about refunds in general, that says nothing of this paper. Taken out before looking. */
const NOT_THIS_PAPER = [
  // Conditions and the future: "until paid in full", "if payment is not received", "to be paid by", "must be settled".
  /\b(?:until|unless|if|when|once|before|not|never|cannot)(?: [a-z'’-]+){0,6}? (?:paid|received|made|taken|settled|refunded|credited)\b(?! with (?:many )?thanks)(?: in full)?/g,
  /\b(?:must|should|shall|will|to)(?: not)? be(?: [a-z'’-]+){0,2}? (?:paid|received|made|taken|settled|refunded|credited)\b(?: in full)?/g,
  /\b(?:paid|settled|payments? (?:received|made)) (?:within|before|after|late|later)\b/g,
  /\b(?:carriage|postage|post|freight|delivery|duty|pre)[ -]paid\b|\bpaid[ -]up\b/g,
  /\bthank(?:s| you) for (?:your )?prompt payment\b/g,
  // Nothing paid yet, and the empty box of a remittance slip.
  new RegExp(String.raw`\b(?:paid|payments?|deposit)(?: (?:received|made|paid|to date))? ?${ZERO}`, "g"),
  /\b(?:amount|date) paid ?[:|]? ?(?:£ ?)?[_.…]{2,}/g,
  /\b(?:refund|returns?) policy\b|\bnon[ -]refund\w*/g,
  /\b(?:no|any|request|claim|obtain|require|offer)(?: an?| the)? (?:refund|credit note)s?\b/g,
  /\b(?:refund|credit note)s? (?:are|will|can|may|must|cannot|within|only|requests?|terms)\b/g,
];
/** Words that say this paper was paid, in whole or in part, or will be collected without the owner. */
const PAID_WORDS = new RegExp(
  [
    String.raw`\bpa[il1!]d\b`,
    String.raw`\breceived,? with (?:many )?thanks\b`,
    String.raw`\bpayments? (?:has been |have been |was |is |already |fully )*(?:received|made|taken|to date|completed?|successful|confirmed|processed)\b`,
    String.raw`\breceived (?:your |full |in full )*payment\b`,
    String.raw`\bthank(?:s| you) for (?:your |the )?(?:recent |full )?payment\b`,
    String.raw`\b(?:part[ -]payment|payment on account|settled|settlement received)\b`,
    String.raw`\b(?:less|minus) deposit\b|\bdeposit (?:received|taken)\b`,
    String.raw`\bnothing (?:further |more |left )?(?:due|to pay|owed|owing)\b|\bno (?:further )?payment (?:is )?(?:due|required|needed|necessary)\b`,
    String.raw`(?<!previous |opening |prior )\bbalance(?: (?:now|still|left|remaining|outstanding|due|owing|payable|to pay))* ?${ZERO}`,
    String.raw`\b(?:amount|total)(?: (?:now|still|left|remaining|outstanding|due|owing|payable|to pay))+ ?${ZERO}`,
    String.raw`\b(?:collected|taken|debited|claimed)\b.{0,40}\bdirect debit\b|\bdirect debit (?:on|will|collection)\b`,
    String.raw`\bpayment method[ :|]*(?:credit |debit )?(?:card|visa|mastercard|maestro|amex|cash|paypal|apple pay|google pay)\b`,
    String.raw`\bending (?:in )?\d{4}\b`,
    // "Payment - thank you" on an account, "Pd chq 1234" by hand, and a bill whose account has money left.
    String.raw`\bpayments?\W{1,3}(?:with )?(?:many )?thank(?:s| you)\b|\bpd\b(?!-?\d)|\b(?:account|balance)\b[^;]{0,40}\bin credit\b`,
    PAID_ABROAD,
  ].join("|"),
  "u",
);
const CREDIT_WORDS = /\bcredit (?:note|memo|memorandum)s?\b|\brefund(?:ed|s)?\b|\bcredited to\b|\bnota de (?:cr[eé]dito|abono)\b|\bfactura rectificativa\b|\b(?:facture|note) d['’]avoir\b|\bnote de cr[eé]dit\b|(?:^|[;|] ?)avoir(?= *(?:n[°ºo.]|[;|]|$))/;

/**
 * What the words printed on the paper forbid saying, whatever both readings of
 * the picture answered: they called "unpaid" a photo with a small "Received
 * with thanks" (measured), and the other model had copied those words. Unlike
 * `paperInText`, which only answers when the labels are clear, a doubt is enough.
 */
export function paperVeto(rows: string[], mark: DecimalMark = ".", total: string | null = null): { paid: boolean; credit: boolean } {
  const whole: string[] = [];
  for (const row of rows) {
    const now = row.replace(/\\[a-z]+|[{}\\]|^#+ |\*\*(?=[^\s*])|(?<=[^\s*])\*\*/g, " ").trim();
    if (!now) continue;
    // Only a sentence cut by the edge of the page goes on in the next row: a heading or a stamp starts afresh.
    if (/[a-z,]$/.test(whole.at(-1) ?? "") && /^[a-z]/.test(now)) whole.push(whole.pop() + " " + now);
    else whole.push(now);
  }
  const text = whole.map((row) => row.replace(/ {3,}/g, " | ").replace(/\s+/g, " ")).join(" ; ").toLowerCase();
  const words = NOT_THIS_PAPER.reduce((left, usual) => left.replace(usual, " ; "), text);
  const { settled, partDue } = paymentLabels(printedRows(whole.join("\n")), mark, total);
  const credit = CREDIT_WORDS.test(words);
  return { credit, paid: credit || settled || partDue || PAID_WORDS.test(words) };
}
/** A reading's paper without what the printed words forbid. */
export function vetoed(paper: InvoicePaper, veto: { paid: boolean; credit: boolean }): InvoicePaper {
  return {
    kind: veto.credit && paper.kind === "invoice" ? "unsure" : paper.kind,
    payment: veto.paid && paper.payment === "unpaid" ? "unsure" : paper.payment,
  };
}

/**
 * What a photo's second reading copied about payment, judged here and not by
 * the model: asked for a verdict, both readings called part-paid and paid
 * invoices "unpaid" alike (measured), but the figures and words are there to
 * copy. True when any of it speaks of a payment, or the amount due is not the total.
 */
export function paymentCopied(copied: {
  amountPaid?: string | null;
  amountDue?: string | null;
  paymentNote?: string | null;
  total?: string | null;
}): boolean {
  const mark = detectDecimalMark(copied.amountPaid, copied.amountDue, copied.total);
  const [paid, due, total] = [copied.amountPaid, copied.amountDue, copied.total].map((v) => (v?.trim() ? parseAmount(v, mark) : null));
  if (copied.amountPaid?.trim() && paid !== 0n) return true;
  if (copied.amountDue?.trim() && (due === null || due !== total)) return true;
  const note = copied.paymentNote ?? "";
  return SLIP.test(note) || TRACE.test(note.replace(PAID_BOILERPLATE, " ")) || TRACE_ABROAD.test(note);
}

/** Rows are lines; cells are three spaces apart. */
const printedRows = (text: string) =>
  text.split("\n").map((row) => row.split(/ {3,}/).map((c) => c.trim().replace(/\s+/g, " ").replace(/\s*[:.]$/, "")).filter(Boolean));
/** What the printed labels and their amounts say about payment. */
function paymentLabels(rows: string[][], mark: DecimalMark, total: string | null) {
  const value = (c: string) => (/\d/.test(c) ? parseAmount(c, mark) : null);
  // "Balance due   60.00": the label with the amount printed on its row.
  const due: bigint[] = [];
  let zeroBalance = false;
  const nothingPaid = new Set<string[]>();
  for (const row of rows)
    row.forEach((cell, i) => {
      const joined = /^(.*?[a-z£:]) ?((?:[£$€] ?)?-?[\d.,']+)$/i.exec(cell);
      const [label, own] = joined && value(joined[2]) !== null ? [joined[1].replace(/[\s:]+$/, ""), value(joined[2])] : [cell, null];
      const amount = own ?? row.slice(i + 1).map(value).find((v) => v !== null) ?? null;
      if (/^balance$/i.test(label) && amount === 0n) zeroBalance = true;
      if (PAID_NOTHING.test(label) && amount === 0n) nothingPaid.add(row);
      if (!DUE.test(label)) return;
      if (amount !== null) due.push(amount);
    });
  const nothingLeft = (due.length > 0 && due.every((v) => v === 0n)) || (!due.length && zeroBalance);
  const somethingLeft = due.some((v) => v !== 0n);
  const settled = nothingLeft || rows.flat().some((c) => PAID_TITLE.test(c)) || rows.some((r) => SLIP.test(r.join(" ")));
  const whole = total === null ? null : parseAmount(total, mark);
  const partDue = whole !== null && due.some((v) => v !== 0n && v !== whole);
  return { settled, somethingLeft, partDue, nothingPaid };
}

/**
 * What the text layer itself shows, by its printed labels. Rows are lines; cells are three spaces apart. An amount
 * due that is not the invoice's `total` means something was already paid or taken off: "unsure".
 */
export function paperInText(text: string, mark: DecimalMark = ".", total: string | null = null): InvoicePaper {
  const rows = printedRows(text);
  const cells = rows.flat();
  const kinds = (patterns: typeof BARE) =>
    new Set(patterns.filter(([, re]) => cells.some((c) => re.test(c))).map(([kind]) => kind));
  const bare = kinds(BARE);
  const titles = bare.size ? bare : kinds(NUMBERED);
  // A credit note named anywhere as a label makes an "invoice" title doubtful.
  const numbered = kinds(NUMBERED);
  const kind: PaperKind =
    titles.size !== 1 || (numbered.has("credit_note") && !titles.has("credit_note")) ? "unsure" : [...titles][0];

  const { settled, somethingLeft, partDue, nothingPaid } = paymentLabels(rows, mark, total);
  const partly = partDue || rows.some((r) => !nothingPaid.has(r) && (TRACE.test(r.join(" ").replace(PAID_BOILERPLATE, " ")) || TRACE_ABROAD.test(r.join(" "))));
  const payment: PaperPayment = settled
    ? somethingLeft
      ? "unsure"
      : "paid"
    : partly
      ? "unsure"
      : somethingLeft || rows.some((r) => ASKS.test(r.join(" ")))
        ? "unpaid"
        : "unsure";
  return { kind, payment };
}

import { describe, expect, it } from "vitest";

import { amountOf, byNeed, errorText, groupOf, stateOf, summaryOf, titleOf } from "@/app/(app)/business/[businessId]/upload/paper-text";
import type { Paper } from "@/app/(app)/business/[businessId]/upload/paper-queue";
import { messages } from "@/i18n/config";
import type { PendingInvoice } from "@/modules/invoices/pending-invoices";

// Invented supplier and amounts.
const es = messages.es;
const pending: PendingInvoice = {
  id: "i1", updatedAt: "2026-08-01T10:00:00.000Z", documentId: "d1", supplier: "Papelería Ejemplo", invoiceDate: "2026-03-14", total: "84.00", taxAmount: "4.00", currencyReference: "GBP", kind: "invoice",
  unread: false, started: false, isReceipt: false, agreed: false, coding: [], headingId: "h1", categoryName: "Papelería", warnings: [], choices: [],
};
const view = { state: "ready" as const, readerOnline: true, invoiceId: "i1", failure: null, canRetry: false, basicReader: false, expiresAt: null, ahead: null, autoApproved: false };
const paper = (key: string, change: Partial<Paper> = {}): Paper => ({ key, name: `${key}.jpg`, documentId: key, step: "reading", reading: { ...view, state: "queued", ahead: 0 }, ...change });
const read = (key: string, change: Partial<PendingInvoice> = {}) => paper(key, { reading: view, invoice: { id: "i1", supplier: "Papelería Ejemplo", total: "84.00", currencyReference: "GBP", pending: { ...pending, ...change } } });
const filed = (key: string) => paper(key, { reading: { ...view, autoApproved: true }, invoice: { id: "i1", supplier: "Papelería Ejemplo", total: "84.00", currencyReference: "GBP", pending: null } });
const unread = (key: string) => paper(key, { reading: { ...view, state: "failed", invoiceId: null, failure: "unreadable", canRetry: true } });
const say = (value: Paper) => stateOf(value, es, "es").text;

describe("a paper on one line", () => {
  it("is its file while it is read and its supplier and total after", () => {
    expect(titleOf(paper("a"), es)).toBe("a.jpg");
    expect([titleOf(read("a"), es), amountOf(read("a"))]).toEqual(["Papelería Ejemplo", "£84.00"]);
  });

  it("says the same reason as the list of invoices to review", () => {
    expect(say(read("a"))).toBe("14 mar 2026 · Papelería");
    expect(stateOf(read("a", { headingId: null, categoryName: null }), es, "es")).toEqual({ text: "Listo para revisar", after: "14 mar 2026" });
    expect(say(read("a", { total: null }))).toBe(es.capture.pending.missing.total);
    expect(say(read("a", { warnings: [{ field: "document", code: "paper_not_proven" }] }))).toBe(es.capture.pending.reasons.compare);
  });

  it("says why it is stuck in plain words, never a code", () => {
    expect(say(unread("a"))).toBe("No se distingue el texto");
    expect(say(paper("a", { reading: { ...view, state: "failed", failure: "brand_new" as never } }))).toBe("No se pudo leer");
    expect(say(paper("a", { reading: { ...view, state: "queued", readerOnline: false } }))).toBe("En espera de lectura");
    expect(errorText({ code: "DOCUMENT_TOO_LARGE" }, 10 * 1024 * 1024 + 1, es.documents, "es")).toBe("Pesa 10,1 MB y el máximo son 10 MB.");
    expect(errorText({ code: "DOCUMENT_TOO_MANY_PAGES", pages: 31, maxPages: 20 }, 1, es.documents, "es")).toBe("Este PDF tiene 31 páginas y el máximo son 20. Sube solo las de la factura.");
    expect(errorText({ code: "SOMETHING_NEW" }, 1, es.documents, "es")).toBe(es.documents.unknownError);
  });
});

describe("the sentence over the list", () => {
  const text = (papers: Paper[], hold: Parameters<typeof summaryOf>[1] = null) => summaryOf(papers, hold, es.capture.queue).text;
  it("counts what is left while it goes, and what is left to do at the end", () => {
    expect(text([paper("a", { step: "sending", documentId: undefined }), paper("b"), read("c")])).toBe("Subiendo 3 de 3. No cierres esta pestaña todavía.");
    expect(text([paper("a"), paper("b"), read("c"), read("d")])).toBe("Leyendo 3 de 4 · 2 por revisar");
    expect(text([read("a"), filed("b"), filed("c"), unread("d")])).toBe("1 con problemas · 1 por revisar · 2 guardadas");
  });

  it("with the reader off, says what can be dealt with now instead of a count that will not move", () => {
    const off = paper("a", { reading: { ...view, state: "queued", readerOnline: false } });
    expect(text([off])).toBe(es.capture.queue.readerOff);
    expect(text([off, read("b"), unread("c")])).toMatch(/^1 con problemas · 1 por revisar · /);
  });

  it("a CSV of the bank waits to be imported: it is no problem", () => {
    const csv = paper("a", { step: "statement", documentId: undefined, reading: undefined, statement: null, csv: true });
    expect(text([csv])).toBe("1 por revisar");
    expect(text([csv, unread("b")])).toBe("1 con problemas · 1 por revisar");
  });

  it("does not change with each question to the server, only when something ends", () => {
    const at = (ahead: number) => [paper("a", { reading: { ...view, state: "queued", ahead } }), read("b")];
    expect(text(at(4))).toBe(text(at(2)));
  });

  it("says that it waits by itself", () => {
    const waiting = [paper("a", { step: "waiting", documentId: undefined })];
    expect(text(waiting, { reason: "offline", until: 0 })).toBe("Sin conexión. Seguiremos solos cuando vuelva.");
    expect(text(waiting, { reason: "limit", until: 0 })).toBe("Muchas subidas seguidas. Seguimos solos en un momento.");
  });

  it("puts first what needs the owner and keeps the order of the rest", () => {
    const papers = [filed("a"), read("b"), unread("c"), read("d")];
    expect(papers.map(groupOf)).toEqual(["done", "review", "help", "review"]);
    expect(byNeed(papers)).toEqual(["c", "b", "d", "a"]);
  });
});

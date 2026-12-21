import { describe, expect, it } from "vitest";

import { readingMessage, readingStage, type ReadingCopy } from "@/app/(app)/business/[businessId]/movements/import/reading-message";
import en from "@/i18n/messages/en.json";
import es from "@/i18n/messages/es.json";
import type { StatementReadingView } from "@/modules/bank/statement-pdf";

// LH-082: the sentence «Importar extracto» shows while a statement waits for, or is in, the local reader.
const copy: ReadingCopy = { reading: "TODAY", queued: "QUEUED", readingPage: "PAGE {page} OF {pages}", readerOffline: "OFF" };
type View = Pick<StatementReadingView, "status" | "failure" | "progress">;
const view = (progress: View["progress"]): View => ({ status: "reading", failure: null, progress });

describe("readingMessage", () => {
  it("without the queue, the text is today's", () => {
    expect(readingMessage(view(null), copy)).toBe("TODAY");
  });

  it("queued with the reader on", () => {
    expect(readingMessage(view({ state: "queued", page: null, pages: null, readerOnline: true }), copy)).toBe("QUEUED");
  });

  it("queued with the reader off", () => {
    expect(readingStage(view({ state: "queued", page: null, pages: null, readerOnline: false }))).toBe("readerOffline");
    expect(readingMessage(view({ state: "queued", page: null, pages: null, readerOnline: false }), copy)).toBe("OFF");
  });

  it("reading page 3 of 12", () => {
    const text = readingMessage(view({ state: "reading", page: 3, pages: 12, readerOnline: true }), copy);
    expect(text).toContain("3");
    expect(text).toContain("12");
    expect(readingMessage(view({ state: "reading", page: 3, pages: 12, readerOnline: true }), { ...copy, readingPage: en.statementPdf.readingPage })).toBe("Reading the statement: page 3 of 12.");
    expect(readingMessage(view({ state: "reading", page: 3, pages: 12, readerOnline: true }), { ...copy, readingPage: es.statementPdf.readingPage })).toBe("Leyendo el extracto: página 3 de 12.");
  });

  it("reading without a page yet falls back to today's text", () => {
    expect(readingMessage(view({ state: "reading", page: null, pages: null, readerOnline: true }), copy)).toBe("TODAY");
  });

  it("a reader that never came back has its own failure text", () => {
    expect(en.statementPdf.failures.reader_offline).toMatch(/24 hours/);
    expect(es.statementPdf.failures.reader_offline).toMatch(/24 horas/);
  });

  it("a statement that cannot be made out says what to bring instead", () => {
    expect(en.statementPdf.failures.unreadable).toMatch(/PDF from the bank or a sharper photo/);
    expect(es.statementPdf.failures.unreadable).toMatch(/PDF del banco o una foto más nítida/);
  });

  it("both languages have the new keys, with the same placeholders", () => {
    for (const messages of [en, es]) {
      const pdf = messages.statementPdf;
      for (const key of ["queued", "readingPage", "readerOffline", "readerOffNow", "canLeave", "warningsTitle", "warningPage"] as const) expect(pdf[key], key).toEqual(expect.any(String));
      expect(pdf.readingPage).toContain("{page}");
      expect(pdf.readingPage).toContain("{pages}");
      for (const code of ["not_in_document", "balance_mismatch", "readers_disagree"] as const) expect(pdf.warnings[code], code).toEqual(expect.any(String));
      for (const source of ["table", "local", "external"] as const) expect(messages.review.proposalSource[source], source).toEqual(expect.any(String));
      expect(messages.review.externalPending).toEqual(expect.any(String));
      expect(messages.review.askAgain).toEqual(expect.any(String));
    }
    expect(Object.keys(es.readerSettings).sort()).toEqual(Object.keys(en.readerSettings).sort());
  });
});

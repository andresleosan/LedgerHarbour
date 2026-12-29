import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { messages } from "@/i18n/config";
import type { Paper, PaperQueue } from "@/app/(app)/business/[businessId]/upload/paper-queue";

vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/business/b1/invoices", useSearchParams: () => new URLSearchParams("locale=en") }));
const { ToastProvider } = await import("@/ui/primitives");
const { PaperRow } = await import("@/app/(app)/business/[businessId]/upload/PaperRow");

const reading = { state: "failed", readerOnline: true, invoiceId: null, failure: "unreadable", canRetry: true, basicReader: true, expiresAt: null, ahead: null, autoApproved: false } as const;
const paper: Paper = { key: "k", name: "light.pdf", step: "reading", documentId: "d1", reading };
const draw = (canEdit?: boolean) => renderToStaticMarkup(<PaperRow businessId="b1" paper={paper} queue={{} as PaperQueue} canEdit={canEdit} />);

describe("a paper nobody could read, in the list of invoices", () => {
  it("offers its ways out to who keeps the books", () => {
    expect(draw()).toContain("Try again");
    expect(draw()).toContain("Fill in by hand");
  });

  it("says how it stands and offers nothing the server would refuse to who only consults", () => {
    expect(draw(false)).toContain("light.pdf");
    expect(draw(false)).not.toContain("Try again");
    expect(draw(false)).not.toContain("Fill in by hand");
  });
});

it("a CSV of the bank says what it is and leads to the import", () => {
  const html = renderToStaticMarkup(<PaperRow businessId="b1" paper={{ key: "k", name: "bank.csv", step: "statement", statement: null, csv: true }} queue={{} as PaperQueue} />);
  expect(html).toContain(messages.en.capture.queue.csvFound);
  expect(html).toMatch(new RegExp(`<button[^>]*>(?:<[^>]*>)*${messages.en.capture.queue.importStatement}`));
});

describe("a paper read and with nothing to look at", () => {
  const pending = { id: "i1", updatedAt: "2026-08-01T10:00:00.000Z", documentId: "d1", supplier: "Example Stationery", invoiceDate: "2026-03-14", total: "84.00", taxAmount: "4.00", currencyReference: "GBP", kind: "invoice", unread: false, started: false, isReceipt: false, agreed: false, coding: [], headingId: "h1", categoryName: "Stationery", warnings: [], choices: [] };
  const row = (change: object, canEdit = true) => {
    const read = { key: "k", name: "a.jpg", step: "reading", documentId: "d1", reading: { ...reading, state: "ready", invoiceId: "i1", failure: null, canRetry: false }, invoice: { id: "i1", supplier: "Example Stationery", total: "84.00", currencyReference: "GBP", pending: { ...pending, ...change } } } as unknown as Paper;
    return renderToStaticMarkup(<ToastProvider><PaperRow businessId="b1" paper={read} queue={{} as PaperQueue} canEdit={canEdit} /></ToastProvider>);
  };

  it("can be approved from its row, unless something is missing or doubtful, or the person only consults", () => {
    const approve = /<button[^>]*>(?:<[^>]*>)*Approve/;
    expect(row({})).toMatch(approve);
    expect(row({ total: null })).not.toMatch(approve);
    expect(row({ headingId: null })).not.toMatch(approve);
    expect(row({ warnings: [{ field: "document", code: "paper_not_proven" }] })).not.toMatch(approve);
    expect(row({}, false)).not.toMatch(approve);
  });
});

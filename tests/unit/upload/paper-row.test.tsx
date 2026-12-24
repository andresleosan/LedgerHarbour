import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { Paper, PaperQueue } from "@/app/(app)/business/[businessId]/upload/paper-queue";

vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/business/b1/invoices", useSearchParams: () => new URLSearchParams("locale=en") }));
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

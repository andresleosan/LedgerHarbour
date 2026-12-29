import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams("locale=en") }));
const { NO_PAYMENT, PaymentQuestion } = await import("@/app/(app)/business/[businessId]/invoices/_components/PaymentQuestion");
type Props = Parameters<typeof PaymentQuestion>[0];

const bank = { id: "a1", name: "Main bank", kind: "bank", isActive: true } as Props["accounts"][number];
const till = { ...bank, id: "a2", name: "Till", kind: "cash" } as Props["accounts"][number];
const draw = (change: Partial<Props> = {}) => renderToStaticMarkup(
  <PaymentQuestion name="p" legend="How was it paid?" value={NO_PAYMENT} onChange={() => {}} accounts={[bank]} canPayFromAccount offerUnpaid proposal={{ paidOn: "2026-03-14", amount: "84.00" }} paperDay="2026-03-14" foreign={false} {...change} />,
);
const options = (html: string) => [...html.matchAll(/type="radio"[^>]*value="([^"]*)"|value="([^"]*)"[^>]*type="radio"/g)].map((match) => match[1] ?? match[2]);

describe("«How was it paid?»", () => {
  it("offers each account in use, not yet, and the owner's own money, with nothing chosen", () => {
    expect(options(draw())).toEqual(["account:a1", "unpaid", "own"]);
    expect(options(draw({ accounts: [bank, till, { ...bank, id: "a3", isActive: false }] }))).toEqual(["account:a1", "account:a2", "unpaid", "own"]);
    expect(draw()).not.toContain("checked");
  });

  it("offers no account that could not take the payment, and does not offer «not yet» for a receipt", () => {
    expect(options(draw({ canPayFromAccount: false }))).toEqual(["unpaid", "own"]);
    expect(options(draw({ offerUnpaid: false }))).toEqual(["account:a1", "own"]);
    expect(options(draw({ accounts: [], offerUnpaid: false, onOpenCash: () => {} }))).toEqual(["cash:new", "own"]);
  });

  it("asks the day and the amount only of what was paid, and says what it proposes", () => {
    expect(draw({ value: { ...NO_PAYMENT, answer: "unpaid" } })).not.toContain("<details");
    const paid = draw({ value: { answer: "account", accountId: "a1", paidOn: "2026-03-14", amount: "84.00" } });
    expect(paid).toMatch(/£84\.00/);
    expect(paid).toContain("14 Mar 2026");
    expect(paid).not.toMatch(/<details[^>]* open/);
    expect(draw({ value: { answer: "account", accountId: "a1", paidOn: "", amount: "84.00" } })).toMatch(/<details[^>]* open/);
  });
});

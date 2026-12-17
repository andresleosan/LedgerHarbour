import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { messages } from "@/i18n/config";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));

const { CodingBlock } = await import("@/app/(app)/business/[businessId]/invoices/[invoiceId]/CodingBlock");

const noop = () => undefined;
const render = (disabled: boolean) => renderToStaticMarkup(
  <CodingBlock
    copy={messages.en.invoices} gstCopy={messages.en.purchases.gst} groupLabels={{ income: "Income", cost_of_sales: "Cost of sales", expenses: "Expenses", assets: "Assets", liabilities: "Liabilities", equity: "Equity" }}
    headings={[]} lines={[{ headingId: "", amount: "" }]} split={false} suggested={false} disabled={disabled} codingError={null} leftText="-" setupHref="/settings/workbook"
    standardCategories={<button type="button">Use the standard categories</button>} standardCategoriesHint="No categories yet."
    onChangeLine={noop} onStartSplit={noop} onRemoveLine={noop} onAddLine={noop}
  />,
);

describe("invoice coding block without categories", () => {
  it("offers the standard categories to a member who can code the invoice", () => {
    expect(render(false)).toContain("Use the standard categories");
  });

  it("does not offer them when the invoice cannot be changed (read-only member, approved or voided)", () => {
    expect(render(true)).not.toContain("Use the standard categories");
  });
});

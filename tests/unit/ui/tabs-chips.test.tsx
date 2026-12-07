import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Chips } from "@/ui/primitives/Chips";
import { Tabs } from "@/ui/primitives/Tabs";

describe("Tabs", () => {
  it("is a tablist with one selected tab and a roving tabindex", () => {
    const html = renderToStaticMarkup(<Tabs label="Sales" tabs={[{ id: "invoices", label: "Invoices" }, { id: "takings", label: "Takings" }]} value="takings" onChange={() => {}} />);
    expect(html).toContain('role="tablist" aria-label="Sales"');
    expect(html.match(/role="tab"/g)).toHaveLength(2);
    expect(html).toContain('aria-selected="true"');
    expect(html.match(/aria-selected="false"/g)).toHaveLength(1);
    expect(html).toMatch(/id="tab-takings"[^>]*tabindex="0"/);
    expect(html).toMatch(/id="tab-invoices"[^>]*tabindex="-1"/);
  });
});

describe("Chips", () => {
  it("is a labelled group of toggle buttons with the chosen one pressed", () => {
    const html = renderToStaticMarkup(<Chips label="Filter" options={[{ value: "all", label: "All" }, { value: "paid", label: "Paid" }]} value="paid" onChange={() => {}} />);
    expect(html).toContain("<legend>Filter</legend>");
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html.match(/aria-pressed="false"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-pressed="true">Paid</);
  });
});

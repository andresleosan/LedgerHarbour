import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PageHeader, pageTitle } from "@/ui/primitives/PageHeader";

describe("PageHeader", () => {
  it("renders the only h1, the description, a back link named after its target page and the actions", () => {
    const html = renderToStaticMarkup(<PageHeader title="Supplier invoices" description="Everything you were billed." back={{ href: "/business/b1/invoices", label: "Documents" }} actions={<button type="button">Add</button>} />);
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain("Supplier invoices");
    expect(html).toContain("Everything you were billed.");
    expect(html).toMatch(/<a class="lh-back" href="\/business\/b1\/invoices">‹ Documents<\/a>/);
    expect(html).toContain(">Add</button>");
  });

  it("has no back link on a top-level page", () => {
    expect(renderToStaticMarkup(<PageHeader title="Home" />)).not.toContain("lh-back");
  });

  it("builds the browser title", () => {
    expect(pageTitle("Movements")).toBe("Movements · LedgerHarbour");
  });
});

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Row, Rows, type RowProps } from "@/ui/primitives/Row";

const draw = (props: Omit<RowProps, "title">) => renderToStaticMarkup(<Rows label="Things"><Row title="Example Cafe" {...props} /></Rows>);

describe("Row", () => {
  it("is one link to its page, or one button that opens something, with an arrow", () => {
    const link = draw({ href: "/x", detail: "Due 5 Jan", amount: "£3.00" });
    expect(link).toMatch(/<a class="lh-row-title" href="\/x">Example Cafe<\/a>/);
    expect(link).toContain("lh-row-end");
    expect(link).not.toContain("<button");
    const button = draw({ onSelect: () => {} });
    expect(button).toMatch(/<button type="button" class="lh-row-title">Example Cafe<\/button>/);
    expect(button).toContain("lh-row-end");
  });

  it("opens what is inside only when asked, and says which panel it opens", () => {
    const closed = draw({ children: <p>Inside</p> });
    expect(closed).toContain('aria-expanded="false"');
    expect(closed).not.toContain("Inside");
    const open = draw({ children: <p>Inside</p>, open: true });
    expect(open).toContain('aria-expanded="true"');
    expect(open).toContain("<p>Inside</p>");
    expect(/aria-controls="([^"]+)"/.exec(open)![1]).toBe(/lh-row-panel" id="([^"]+)"/.exec(open)![1]);
  });

  it("draws no arrow beside an action, and nothing to press when it leads nowhere", () => {
    const acted = draw({ href: "/x", action: <button type="button">Pay</button> });
    expect(acted).toContain("Pay");
    expect(acted).not.toContain("<svg");
    const plain = draw({ below: "Why" });
    expect(plain).not.toMatch(/<a |<button|<svg/);
    expect(plain).toContain('<div class="lh-row-below">Why</div>');
  });
});

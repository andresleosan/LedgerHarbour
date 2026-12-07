import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));

const { AmountInput } = await import("@/ui/primitives/AmountInput");

describe("AmountInput", () => {
  it("is a text box with the decimal keypad, prefixed by a pound sign, holding only the magnitude", () => {
    const html = renderToStaticMarkup(<AmountInput value="-250.00" onValueChange={() => {}} id="amt" />);
    expect(html).toContain('type="text"');
    expect(html).toContain('inputMode="decimal"');
    expect(html).toContain('autoComplete="off"');
    expect(html).toContain("£");
    expect(html).toContain('value="250.00"');
    expect(html).not.toContain("radio");
  });

  it("offers the two sign options as words when signed, and selects the negative one for a negative value", () => {
    const html = renderToStaticMarkup(<AmountInput signed signLabels={{ positive: "In credit", negative: "Overdrawn" }} value="-40.00" onValueChange={() => {}} />);
    expect(html).toContain("In credit");
    expect(html).toContain("Overdrawn");
    expect(html.match(/type="radio"/g)).toHaveLength(2);
    expect(html).toMatch(/checked="" value="negative"/);
    expect(html).toContain('value="40.00"');
  });

  it("requires signLabels when signed", () => {
    expect(() => renderToStaticMarkup(<AmountInput signed value="" onValueChange={() => {}} />)).toThrow(/signLabels/);
  });

  it("passes aria attributes to the box", () => {
    const html = renderToStaticMarkup(<AmountInput value="" onValueChange={() => {}} aria-describedby="hint" aria-invalid />);
    expect(html).toContain('aria-describedby="hint"');
    expect(html).toContain('aria-invalid="true"');
  });
});

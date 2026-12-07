import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));

const { Field } = await import("@/ui/primitives/Field");
const { TextInput } = await import("@/ui/primitives/TextInput");
const { Select } = await import("@/ui/primitives/Select");
const { Textarea } = await import("@/ui/primitives/Textarea");

describe("Field", () => {
  it("wires a real label, the hint and no error", () => {
    const html = renderToStaticMarkup(<Field label="Business name" hint="As on your tax return">{(control) => <TextInput {...control} />}</Field>);
    expect(html).toMatch(/<label class="lh-field-label" for="([^"]+)">Business name<\/label>/);
    const id = html.match(/for="([^"]+)"/)![1];
    expect(html).toContain(`id="${id}"`);
    expect(html).toContain("As on your tax return");
    expect(html).toContain("lh-field-hint");
    expect(html).not.toContain("lh-field-error");
    expect(html).not.toContain("aria-invalid");
    expect(html).toContain(`aria-describedby="${id}-hint"`);
  });

  it("puts the error right after the control, as an alert, and marks the control invalid", () => {
    const html = renderToStaticMarkup(<Field label="Name" hint="Hint" error="Enter a name.">{(control) => <TextInput {...control} />}</Field>);
    const id = html.match(/for="([^"]+)"/)![1];
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain(`aria-describedby="${id}-hint ${id}-error"`);
    expect(html).toMatch(/<input[^>]*class="lh-input"[^>]*\/><p class="lh-field-error" id="[^"]+" role="alert"><svg/);
    expect(html).toContain("Enter a name.");
    expect(html.indexOf("lh-field-hint")).toBeLessThan(html.indexOf("<input"));
  });

  it("appends the optional marker in the page language", () => {
    expect(renderToStaticMarkup(<Field label="Note" optional>{(control) => <Textarea {...control} />}</Field>)).toContain("Note (optional)");
  });

  it("renders select and textarea with the shared input class", () => {
    expect(renderToStaticMarkup(<Select><option>One</option></Select>)).toContain('class="lh-input"');
    expect(renderToStaticMarkup(<Textarea />)).toContain('class="lh-input"');
  });
});

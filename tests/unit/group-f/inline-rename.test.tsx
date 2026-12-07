import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));

const { InlineRename } = await import("../../../src/app/(app)/business/[businessId]/settings/_lib/InlineRename");

const base = { label: "New name for Barclays", initial: "Barclays", maxLength: 100, busy: false, error: null, saveLabel: "Save", cancelLabel: "Cancel", triggerId: "rename-1", onSave: () => {}, onCancel: () => {} };

describe("InlineRename", () => {
  it("renders a form with a label tied to the input and both buttons", () => {
    const html = renderToStaticMarkup(createElement(InlineRename, base));
    expect(html).toContain("<form");
    const input = html.match(/<input[^>]*>/)?.[0] ?? "";
    const id = input.match(/id="([^"]+)"/)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`for="${id}"`);
    expect(html).toContain("New name for Barclays");
    expect(html).toContain('value="Barclays"');
    expect(html).toContain('maxLength="100"');
    expect(html).toContain(">Save<");
    expect(html).toContain(">Cancel<");
  });

  it("shows the error and marks the input invalid", () => {
    const html = renderToStaticMarkup(createElement(InlineRename, { ...base, error: "Another active account already has this name." }));
    expect(html).toContain("Another active account already has this name.");
    expect(html).toContain('aria-invalid="true"');
  });

  it("marks Save busy while saving", () => {
    expect(renderToStaticMarkup(createElement(InlineRename, { ...base, busy: true }))).toContain('aria-busy="true"');
  });
});

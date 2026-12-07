import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));

const { ConfirmDialog, ConfirmProvider, useConfirm } = await import("@/ui/primitives/ConfirmDialog");

const base = { open: true, title: "Remove Ana from this business?", confirmLabel: "Remove", cancelLabel: "Cancel", onConfirm: () => {}, onCancel: () => {} };

describe("ConfirmDialog", () => {
  it("is a dialog named by its title with both buttons", () => {
    const html = renderToStaticMarkup(<ConfirmDialog {...base} body="Ana loses access at once." />);
    expect(html).toContain("<dialog");
    const labelledBy = html.match(/aria-labelledby="([^"]+)"/)![1];
    expect(html).toContain(`id="${labelledBy}">Remove Ana from this business?</h2>`);
    expect(html).toContain(">Cancel</button>");
    expect(html).toContain(">Remove</button>");
    expect(html).toContain("Ana loses access at once.");
    expect(html).toContain("lh-button-danger");
  });

  it("uses the primary button for a default tone", () => {
    expect(renderToStaticMarkup(<ConfirmDialog {...base} tone="default" />)).toContain("lh-button-primary");
  });

  it("shows a server error inside the dialog", () => {
    const html = renderToStaticMarkup(<ConfirmDialog {...base} error="The business could not be deleted." />);
    expect(html).toContain("The business could not be deleted.");
    expect(html).toContain('role="alert"');
  });

  it("disables Confirm until the phrase is typed", () => {
    const html = renderToStaticMarkup(<ConfirmDialog {...base} confirmPhrase="DELETE" />);
    expect(html).toContain("Type DELETE to confirm");
    expect(html).toMatch(/<button[^>]*data-confirm-ok=""[^>]*disabled|<button[^>]*disabled=""[^>]*data-confirm-ok=""/);
  });
});

describe("useConfirm", () => {
  it("needs a provider", () => {
    function Probe() { useConfirm(); return null; }
    expect(() => renderToStaticMarkup(<Probe />)).toThrow(/ConfirmProvider/);
    expect(renderToStaticMarkup(<ConfirmProvider><Probe /></ConfirmProvider>)).toBe("");
  });
});

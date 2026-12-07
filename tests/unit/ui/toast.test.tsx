import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));

const { ToastProvider, useToast } = await import("@/ui/primitives/Toast");

describe("ToastProvider", () => {
  it("always has the live region in the DOM and gives it no role", () => {
    const html = renderToStaticMarkup(<ToastProvider><p>child</p></ToastProvider>);
    expect(html).toContain('<div class="lh-toast-region" aria-live="polite">');
    expect(html).not.toContain("role=");
    expect(html).toContain("<p>child</p>");
  });

  it("makes useToast available to descendants and throws without a provider", () => {
    function Probe() { useToast(); return <span>ok</span>; }
    expect(renderToStaticMarkup(<ToastProvider><Probe /></ToastProvider>)).toContain("ok");
    expect(() => renderToStaticMarkup(<Probe />)).toThrow(/ToastProvider/);
  });
});

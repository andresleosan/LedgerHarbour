import { expect, type Locator, type Page } from "@playwright/test";

/**
 * The single definition of the UI gate. Every group runs `runUiGates` on its own pages before it reports done,
 * and the final gate runs it on every route. It measures; `runUiGates` then asserts.
 */

export interface GateOptions {
  /** Language the page must declare (html lang). Default "en". */
  locale?: "en" | "es";
  /** Limits the target, input and text checks to the elements inside this selector (the shell chrome, the ui-kit). */
  scope?: string;
  /** Page-level checks: one main, one h1, a title that is not the default, no raw keys. Off for the shell chrome. */
  wholePage?: boolean;
}

export interface GateReport {
  overflow: { scrollWidth: number; width: number };
  smallTargets: Array<{ el: string; text: string; w: number; h: number }>;
  smallInputs: Array<{ el: string; font: number }>;
  smallText: Array<{ text: string; px: number }>;
  mains: number;
  h1s: number;
  lang: string;
  title: string;
  rawText: string[];
}

/** The Next.js dev indicator is a round dev-only button that sits on top of the phone bar. */
export async function hideDevIndicator(page: Page): Promise<void> {
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
}

export const RAW_TEXT = /\b(needs_review|suspense_nil|user-\d+|business-\d+|bank:[0-9a-f-]{8,})\b|\d{4}-\d{2}-\d{2}T\d{2}:/;

export async function collectGates(page: Page, width: number, scope?: string): Promise<GateReport> {
  return page.evaluate(({ width: viewportWidth, scope: root, rawSource }) => {
    const rootElement: ParentNode = (root ? document.querySelector(root) : null) ?? document.body;
    const visible = (el: Element) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
    // A hidden input, or a file input drawn invisible (opacity 0, 1 px, clipped) behind a styled button, is not a target.
    const visuallyHidden = (el: Element) => {
      if (el.hasAttribute("hidden") && el.tagName === "INPUT") return true;
      if (el.tagName !== "INPUT" || (el as HTMLInputElement).type !== "file") return false;
      const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
      return Number(s.opacity) === 0 || r.width <= 2 || r.height <= 2 || (s.clip !== "auto" && s.clip !== "") || s.clipPath !== "none";
    };
    const describe = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${typeof (el as HTMLElement).className === "string" && (el as HTMLElement).className ? `.${(el as HTMLElement).className.trim().split(/\s+/).slice(0, 2).join(".")}` : ""}`;
    const textOf = (el: Element) => ((el as HTMLElement).innerText || el.getAttribute("aria-label") || (el as HTMLInputElement).value || "").replace(/\s+/g, " ").trim().slice(0, 60);

    const interactive = [...rootElement.querySelectorAll("a[href], button, select, textarea, input:not([type=hidden]), [role=button], [role=tab], [role=link], summary")].filter((el) => visible(el) && !visuallyHidden(el));
    const small = interactive.filter((el) => {
      const r = el.getBoundingClientRect();
      if (r.width >= 43.5 && r.height >= 43.5) return false;
      // An inline link inside running text is exempt from the 44 px target rule.
      if (el.tagName === "A" && getComputedStyle(el).display === "inline" && el.closest("p, li, dd")) return false;
      // A bare checkbox or radio whose label is large enough is judged by its label.
      const label = (el as HTMLInputElement).labels?.[0];
      if (label) { const lr = label.getBoundingClientRect(); if (lr.width >= 43.5 && lr.height >= 43.5) return false; }
      return true;
    });
    const textInputs = [...rootElement.querySelectorAll("input, select, textarea")].filter((el) => visible(el) && !visuallyHidden(el) && !["checkbox", "radio", "file", "hidden", "submit", "button", "range", "color"].includes((el as HTMLInputElement).type));
    const smallInputs = textInputs.filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16);

    const smallText: Array<{ text: string; px: number }> = [];
    const rawText: string[] = [];
    const raw = new RegExp(rawSource);
    const walker = document.createTreeWalker(rootElement as Node, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = (node.textContent ?? "").trim();
      const parent = node.parentElement;
      if (!text || !parent || !visible(parent) || ["SCRIPT", "STYLE", "NOSCRIPT"].includes(parent.tagName)) continue;
      const px = parseFloat(getComputedStyle(parent).fontSize);
      if (px < 12) smallText.push({ text: text.slice(0, 40), px: Math.round(px * 10) / 10 });
    }
    // Raw keys are judged on what is shown: innerText leaves out hidden elements.
    for (const line of ((rootElement as HTMLElement).innerText ?? "").split("\n")) {
      if (raw.test(line)) rawText.push(line.trim().slice(0, 80));
    }
    return {
      overflow: { scrollWidth: document.documentElement.scrollWidth, width: viewportWidth },
      smallTargets: small.slice(0, 20).map((el) => { const r = el.getBoundingClientRect(); return { el: describe(el), text: textOf(el), w: Math.round(r.width), h: Math.round(r.height) }; }),
      smallInputs: smallInputs.slice(0, 10).map((el) => ({ el: describe(el), font: parseFloat(getComputedStyle(el).fontSize) })),
      smallText: smallText.slice(0, 10),
      mains: document.querySelectorAll("main").length,
      h1s: document.querySelectorAll("h1").length,
      lang: document.documentElement.lang,
      title: document.title,
      rawText: rawText.slice(0, 10),
    };
  }, { width, scope, rawSource: RAW_TEXT.source });
}

/**
 * Asserts the gate of the plan (11.1 and 11.2). The width is the configured one, not window.innerWidth:
 * a mobile page that overflows is shrunk to fit by Chromium, so innerWidth grows with it.
 * The 44 px target rule applies under 900 px; inputs, text, overflow and language apply everywhere.
 */
export async function runUiGates(page: Page, width: number, options: GateOptions = {}): Promise<GateReport> {
  const { locale = "en", scope, wholePage = false } = options;
  await hideDevIndicator(page);
  // The page's own title is set by its header after hydration: wait for it before the measure that judges it.
  if (wholePage) await expect(page, "the page sets its own document title").not.toHaveTitle("LedgerHarbour");
  const report = await collectGates(page, width, scope);
  expect(report.overflow.scrollWidth, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(width);
  expect(report.lang, "html lang").toBe(locale);
  if (width < 900) expect(report.smallTargets, "interactive elements under 44 by 44 px").toEqual([]);
  // On a wide screen the page's own content keeps the 44 px target too; only the sidebar rows may be 40 px.
  else if (!scope && await page.locator("#main").count() > 0) {
    expect((await collectGates(page, width, "#main")).smallTargets, "interactive elements under 44 by 44 px inside #main").toEqual([]);
  }
  expect(report.smallInputs, "text inputs under 16 px").toEqual([]);
  expect(report.smallText, "text under 12 px").toEqual([]);
  if (wholePage) {
    expect(report.mains, "main elements").toBe(1);
    expect(report.h1s, "h1 elements").toBe(1);
    expect(report.title, "document title").not.toBe("LedgerHarbour");
    expect(report.rawText, "raw keys, ids or ISO timestamps on screen").toEqual([]);
  }
  return report;
}

/** A toast is announced in the live region, which has no role (an unscoped getByRole("status") must stay unambiguous). */
export async function expectToast(page: Page, text: string | RegExp): Promise<void> {
  await expect(page.locator(".lh-toast-region .lh-toast").filter({ hasText: text }).first()).toBeVisible();
}

/** Waits until React has hydrated the element: a click or a key press that lands before that does nothing. */
export async function hydrated(locator: Locator): Promise<Locator> {
  await locator.evaluate((element) => new Promise<void>((resolve) => {
    const check = () => (Object.keys(element).some((key) => key.startsWith("__reactProps")) ? resolve() : setTimeout(check, 50));
    check();
  }));
  return locator;
}

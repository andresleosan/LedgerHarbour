import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));

const { Button, ButtonLink } = await import("@/ui/primitives/Button");

const render = renderToStaticMarkup;

describe("Button", () => {
  it.each(["primary", "secondary", "danger", "quiet"] as const)("renders the %s variant as a type=button button", (variant) => {
    const html = render(<Button variant={variant}>Label</Button>);
    expect(html).toContain(`class="lh-button lh-button-${variant}"`);
    expect(html).toContain('type="button"');
    expect(html).toContain(">Label</button>");
  });

  it("defaults to secondary", () => {
    expect(render(<Button>x</Button>)).toContain("lh-button-secondary");
  });

  it("is disabled and aria-busy while busy, showing the busy label", () => {
    const html = render(<Button busy busyLabel="Saving…">Save</Button>);
    expect(html).toContain("disabled");
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain(">Saving…</button>");
  });

  it("keeps the label while busy when there is no busy label", () => {
    expect(render(<Button busy>Save</Button>)).toContain(">Save</button>");
  });

  it("refuses an icon-only button without an aria-label", () => {
    expect(() => render(<Button iconOnly />)).toThrow(/aria-label/);
    expect(render(<Button iconOnly aria-label="Add" />)).toContain('aria-label="Add"');
  });
});

describe("ButtonLink", () => {
  it("renders a page link as an anchor with the button classes", () => {
    const html = render(<ButtonLink href="/portfolio" variant="primary">Go</ButtonLink>);
    expect(html).toContain('class="lh-button lh-button-primary"');
    expect(html).toContain('href="/portfolio"');
  });

  it("renders a plain anchor that carries download, target and rel for a file", () => {
    const html = render(<ButtonLink href="/api/businesses/b1/export.xlsx" download>Download</ButtonLink>);
    expect(html).toContain('href="/api/businesses/b1/export.xlsx"');
    expect(html).toContain("download");
    expect(html).toContain("lh-button lh-button-secondary");
  });

  it("renders a plain anchor for any /api/ route even without download", () => {
    expect(render(<ButtonLink href="/api/x/pack">Open</ButtonLink>)).toContain('<a class="lh-button lh-button-secondary" href="/api/x/pack"');
  });

  it("opens an external address in a new tab safely", () => {
    const html = render(<ButtonLink href="https://www.gov.je/" target="_blank">gov.je</ButtonLink>);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("passes aria-label through on both kinds of link", () => {
    expect(render(<ButtonLink href="/portfolio" aria-label="Open Seaview Hotel">Open</ButtonLink>)).toContain('aria-label="Open Seaview Hotel"');
    expect(render(<ButtonLink href="/api/x/pack" aria-label="Download the pack">Download</ButtonLink>)).toContain('aria-label="Download the pack"');
  });

  it("marks an external link: new tab, noopener, and a hint for screen readers", () => {
    const html = render(<ButtonLink href="https://www.gov.je/" external>Revenue Jersey</ButtonLink>);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('<span class="sr-only"> (opens in a new tab)</span>');
    expect(html).toContain("<a ");
  });

  it("keeps a named download file name", () => {
    expect(render(<ButtonLink href="/files/a" download="a.pdf">x</ButtonLink>)).toContain('download="a.pdf"');
  });
});

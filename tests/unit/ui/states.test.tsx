import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { EmptyState, ErrorState, LoadingState } from "@/ui/primitives/States";

describe("states", () => {
  it("an empty state says what is missing, why and the one action", () => {
    const html = renderToStaticMarkup(<EmptyState title="No invoices yet" body="Upload one to get started." action={<button type="button">Upload</button>} />);
    expect(html).toContain("No invoices yet");
    expect(html).toContain("Upload one to get started.");
    expect(html).toContain(">Upload</button>");
    expect(html).not.toContain("No data");
  });

  it("a loading state is a polite status that names what loads", () => {
    const html = renderToStaticMarkup(<LoadingState label="Loading your invoices…" rows={2} />);
    expect(html).toContain('role="status"');
    expect(html).toContain("Loading your invoices…");
    expect(html.match(/lh-skeleton-row/g)).toHaveLength(2);
  });

  it("an error state is an alert with a retry button", () => {
    const html = renderToStaticMarkup(<ErrorState title="Could not load" body="Your saved data is safe." retry={{ label: "Try again", onClick: () => {} }} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("<h2");
    expect(html).toContain(">Try again</button>");
    expect(renderToStaticMarkup(<ErrorState headingLevel={1} title="t" body="b" />)).toContain("<h1");
  });
});

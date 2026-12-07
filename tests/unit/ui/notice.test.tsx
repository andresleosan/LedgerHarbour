import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Notice } from "@/ui/primitives/Notice";

describe("Notice", () => {
  it("is an alert for an error and a status for the others, with a full border class and no stripe", () => {
    const error = renderToStaticMarkup(<Notice tone="error" title="Not saved">Try again</Notice>);
    expect(error).toContain('role="alert"');
    expect(error).toContain("lh-notice-error");
    expect(error).toContain("Not saved");
    for (const tone of ["success", "warning", "info"] as const) {
      expect(renderToStaticMarkup(<Notice tone={tone}>Text</Notice>)).toContain('role="status"');
    }
    expect(error).not.toContain("border-left");
  });

  it("renders its action", () => {
    expect(renderToStaticMarkup(<Notice tone="info" action={<button type="button">Do it</button>}>x</Notice>)).toContain(">Do it</button>");
  });
});

import { describe, expect, it } from "vitest";

import { messages } from "../../../src/i18n/config";
import { createFilingInboxSource, registration } from "../../../src/modules/filings/registration";
import { buildPack } from "../../../src/modules/filings/pack";
import { fakeBuilt, filingHarness, MODES } from "../../helpers/synthetic/filings";

describe("filings registration", () => {
  it("offers one navigation entry with a label in both languages and nothing else", () => {
    expect(registration.navItems).toHaveLength(1);
    const [item] = registration.navItems;
    expect(item.href).toBe("/filings");
    expect(messages.en.filings.nav.filings).toBeTruthy();
    expect(messages.es.filings.nav.filings).toBeTruthy();
    expect(registration.closeChecks).toEqual([]);
  });

  it("walks no owner text with the accountant's words", () => {
    const words = /debit|credit|journal|nominal/i;
    for (const locale of ["en", "es"] as const) expect(JSON.stringify(messages[locale].filings)).not.toMatch(words);
  });

  it("asks the owner to check a draft pack", async () => {
    const [, create] = MODES[0];
    const mode = await create();
    const h = await filingHarness("S2", mode);
    await buildPack(h.businessId, "gst_return", "2026-Q4", h.ownerId, { ...h.deps, builders: { gst_return: { build: async () => fakeBuilt([["box8", 100]]) } } });
    const items = await createFilingInboxSource(() => h.deps).list(h.businessId, h.ownerId);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "filing_draft", urgency: 2 });
    // The period in words, in both languages, never its key.
    expect(items[0].title).toBe("Check and approve: GST return, Oct to Dec 2026");
    expect(items[0].es.title).toMatch(/oct.*dic.*2026/);
    expect(items[0].title + items[0].es.title).not.toContain("2026-Q4");
  });

  it("loads through the registry first and reads its inbox from the runtime context", async () => {
    const { registry } = await import("../../../src/modules/registry");
    expect(registry.navItems.some((item) => item.key === "filings")).toBe(true);
    await import("../../../src/app/api/businesses/[businessId]/filings/route");
    const { registration: loaded } = await import("../../../src/modules/filings/registration");
    await expect(loaded.inboxSources[0].list("no-such-business" as never, "nobody" as never)).resolves.toEqual([]);
  });
});

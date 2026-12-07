import { describe, expect, it } from "vitest";

import { classifyQuestion, STOP_TOPICS, whereTheAppStops } from "../../../src/modules/experience/boundaries";
import type { BusinessId } from "../../../src/modules/tenancy/types";

const business = "business-stop" as BusinessId;
const RECOMMENDS = /\b(you should|we recommend|i recommend|better to|best to|choose|take a dividend|pay yourself)\b/i;

describe("where the app stops (EXP-6)", () => {
  it("offers the handoff archive of the current year when there is one", async () => {
    const stop = await whereTheAppStops(business, "taxable_item", "2026-12-07", "en", "year-1");
    expect(stop.handoffHref).toBe(`/api/businesses/${business}/filings/handoff?yearId=year-1`);
  });

  it("recognises the questions it must not answer", () => {
    expect(classifyQuestion("How should I split my salary and dividends?")).toBe("pay_and_dividends");
    expect(classifyQuestion("Is this one-off gift taxable?")).toBe("taxable_item");
    expect(classifyQuestion("What was this payment to the garage for?")).toBeNull();
  });

  it("answers with the official guidance link and the handoff pack, and recommends nothing", async () => {
    for (const locale of ["en", "es"] as const) {
      for (const topic of STOP_TOPICS) {
        const stop = await whereTheAppStops(business, topic, "2026-12-07", locale);
        expect(stop.guidanceUrl).toMatch(/^https:\/\/www\.gov\.je\//);
        expect(stop.handoffHref).toBe(`/business/${business}/filings`);
        expect(stop.title).not.toBe("");
        expect(`${stop.title} ${stop.body}`).not.toMatch(RECOMMENDS);
        expect(`${stop.title} ${stop.body}`).not.toMatch(/^stops\./);
      }
    }
  });
});

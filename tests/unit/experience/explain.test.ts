import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { messages } from "../../../src/i18n/config";
import { ExperienceError } from "../../../src/modules/experience/errors";
import { explain, FIGURE_KEYS, FIGURES } from "../../../src/modules/experience/explain";
import { RULES_SEED, setRuleSource } from "../../../src/modules/rules";

const BANNED = /debit|credit|journal|nominal/i;

describe("explain(figureKey) (EXP-3)", () => {
  afterEach(() => setRuleSource(null));

  it("covers every figure the GST, year-end and payroll screens show", () => {
    const shown = [
      ...Object.keys(messages.en.gst.boxes.labels).map((box) => `gst.box.${box}`),
      "gst.settlement",
      // The tax bridge of the year-end screen, then its stock, asset and unpaid figures.
      ...(["profit", "addBack", "allowances", "losses", "taxable"] as const).map((line) => `yearend.${line.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`),
      "yearend.stock_closing", "yearend.cost_of_goods_sold", "yearend.asset_book_value", "yearend.unpaid_owed", "yearend.unpaid_owed_to_you",
      // The pay run columns of the payroll screen.
      ...(["gross", "tax", "contributions", "employer", "net"] as const).map((column) => `payroll.${column}`),
    ];
    expect(shown).toHaveLength(24);
    for (const key of shown) expect(FIGURE_KEYS, key).toContain(key);
    expect([...FIGURE_KEYS].sort()).toEqual([...shown].sort());
    // The screens' own labels exist for the columns and lines named above.
    expect(Object.keys(messages.en.gst.boxes.labels)).toHaveLength(8);
    for (const line of ["profit", "addBack", "allowances", "losses", "taxable"]) expect(messages.en.yearend.bridge).toHaveProperty(line);
    for (const column of ["gross", "tax", "contributions", "employer", "net"]) expect(messages.en.payroll.runs).toHaveProperty(column);
  });

  it("gives each figure one sentence in both languages and the official page of its rule row", async () => {
    for (const locale of ["en", "es"] as const) {
      for (const figure of FIGURES) {
        const view = await explain(figure.key, "2026-12-07", locale);
        expect(view.sentence, `${locale} ${figure.key}`).not.toMatch(/^explain\./);
        expect(view.sentence.split(/(?<=[.!?])\s+/).length, `${locale} ${figure.key} is one sentence`).toBe(1);
        expect(view.sentence).not.toMatch(BANNED);
        expect(view.sentence).not.toMatch(/\{\w+\}/);
        expect(view.sourceUrl).toMatch(/^https:\/\//);
        expect(view.rules[0].sourceUrl).toBe(view.sourceUrl);
        expect(view.rules.every((rule) => rule.readOn !== "" && rule.value !== "")).toBe(true);
      }
    }
  });

  it("reads the rate and the page from the register at the time, not from a constant", async () => {
    const seed = RULES_SEED.filter((rule) => rule.name === "gst.standard_rate");
    expect((await explain("gst.box.6", "2026-12-07", "en")).sentence).toBe("Box 6 is the GST on your sales, at the standard rate of 5%.");
    setRuleSource({ rows: (name) => (name === "gst.standard_rate" ? [{ ...seed[0], value: "7/100", sourceUrl: "https://example.test/new-rate" }] : RULES_SEED.filter((rule) => rule.name === name)) });
    const changed = await explain("gst.box.6", "2026-12-07", "en");
    expect(changed.sentence).toBe("Box 6 is the GST on your sales, at the standard rate of 7%.");
    expect(changed.sourceUrl).toBe("https://example.test/new-rate");
    expect((await explain("payroll.contributions", "2026-12-07", "es")).sentence).toBe("La seguridad social del empleado es el 6% del pago hasta el límite estándar del mes.");
  });

  it("refuses a figure it does not know", async () => {
    await expect(explain("gst.box.9", "2026-12-07", "en")).rejects.toBeInstanceOf(ExperienceError);
  });
});

describe("the explain links on the three screens", () => {
  // A screen's page may hand over to a client file beside it, so the source is every file in the screen's folder.
  const pageSource = (screen: string) => {
    const directory = join(process.cwd(), "src/app/(app)/business/[businessId]", screen);
    return readdirSync(directory).filter((name) => /\.tsx$/.test(name)).map((name) => readFileSync(join(directory, name), "utf8")).join("\n");
  };

  it("sit beside every figure the screens show", () => {
    const wired = new Set<string>();
    for (const [screen, area] of [["gst", "gst"], ["year-end", "yearend"], ["payroll", "payroll"]] as const) {
      const source = pageSource(screen);
      // The GST screen links the amount itself (FigureLink) to the same page.
      expect(source, screen).toMatch(/<(ExplainLink|FigureLink)\b/);
      for (const figure of FIGURES.filter((candidate) => candidate.area === area)) {
        const literal = source.includes(`"${figure.key}"`);
        // The GST table builds its box keys from the box number.
        const built = figure.key.startsWith("gst.box.") && source.includes("figureKey={`gst.box.${number}`}");
        expect(literal || built, figure.key).toBe(true);
        wired.add(figure.key);
      }
    }
    expect([...wired].sort()).toEqual([...FIGURE_KEYS].sort());
  });
});

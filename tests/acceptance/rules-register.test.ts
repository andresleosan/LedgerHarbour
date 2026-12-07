import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

import { RULES_SEED } from "../../src/modules/rules";

/** NFR-5: each rule that ships carries its source link and the date it was read; CTL-5: modules read rules by name from the register. */
const ROOT = join(__dirname, "..", "..");
const walk = (directory: string): string[] => readdirSync(directory).flatMap((entry) => {
  const path = join(directory, entry);
  return statSync(path).isDirectory() ? walk(path) : [path];
});

/** Read under a `RuleMissingError` guard on purpose: the register has no row, and the screen says the figure is not included. */
const OPTIONAL_RULES = new Set(["tax.personal_standard_rate"]);

describe("rule register", () => {
  it("gives every row a name, a value, a start date, an official https source and the date it was read", () => {
    expect(RULES_SEED.length).toBeGreaterThan(40);
    for (const rule of RULES_SEED) {
      expect(rule.name, "name").toMatch(/^[a-z0-9_]+\.[a-z0-9_]+$/);
      expect(rule.value.length, `${rule.name} value`).toBeGreaterThan(0);
      expect(rule.validFrom, `${rule.name} validFrom`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(rule.sourceUrl, `${rule.name} sourceUrl`).toMatch(/^https:\/\/(www\.gov\.je|www\.jerseyfsc\.org|\S+\.je)\/\S+$/);
      expect(rule.readOn, `${rule.name} readOn`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isNaN(Date.parse(rule.readOn)), `${rule.name} readOn is a date`).toBe(false);
    }
  });

  it("has no two rows of one name starting on the same day", () => {
    const seen = new Set<string>();
    for (const rule of RULES_SEED) {
      const key = `${rule.name}@${rule.validFrom}`;
      expect(seen.has(key), key).toBe(false);
      seen.add(key);
    }
  });

  it("keeps the optional rule absent, so the guarded branch it exists for is the one that runs", () => {
    for (const name of OPTIONAL_RULES) expect(RULES_SEED.some((rule) => rule.name === name), name).toBe(false);
  });

  it("has a row for every rule name a module reads with a literal name", () => {
    const names = new Set(RULES_SEED.map((rule) => rule.name));
    const missing: string[] = [];
    let reads = 0;
    for (const path of walk(join(ROOT, "src/modules")).filter((file) => /\.tsx?$/.test(file))) {
      for (const match of readFileSync(path, "utf8").matchAll(/\b(?:ruleAt|penceRuleAt|rateRuleAt)\(\s*["'`]([a-z0-9_.]+)["'`]/g)) {
        reads += 1;
        if (!names.has(match[1]) && !OPTIONAL_RULES.has(match[1])) missing.push(`${relative(ROOT, path)}: ${match[1]}`);
      }
    }
    expect(reads, "rule reads found").toBeGreaterThan(30);
    expect(missing).toEqual([]);
  });
});

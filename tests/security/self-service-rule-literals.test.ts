import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * NFR-5 and principle 5: a rate, threshold or limit is read with `ruleAt()`, never written into module code. The scan walks
 * the syntax tree of every module file outside `src/modules/rules/` (comments and tests are not code), and flags a numeric
 * literal equal to one of the rule values below, in pounds or in pence, a division of the two numbers of `5/105`, and a string
 * that spells a value out.
 */
const ROOT = join(__dirname, "..", "..");
/** A path from the repository root with "/" on every system, as ALLOWED and the rules folder are written. */
const rel = (path: string) => relative(ROOT, path).split(sep).join("/");
const RULE_VALUES = [6062, 27632, 6312, 28766, 13.59, 13.97, 22000, 300000, 1250000, 0.065, 0.125];
const near = (left: number, right: number) => Math.abs(left - right) < 1e-9;
/** A value as pounds, as pence, and (for pence stored as the rule) as pounds again. */
/** The GST rate is only caught as the fraction itself: as a whole number 5 or 500 it would flag every quantity. */
const EXACT_ONLY = [0.05];
const matches = (literal: number) => RULE_VALUES.some((value) => [value, value * 100, value / 100].some((form) => near(literal, form))) || EXACT_ONLY.some((value) => near(literal, value));

/**
 * A hit that is a coincidence, not a rule value: the file, the literal as written, and why. The matcher itself is not loosened.
 */
const ALLOWED: Array<{ file: string; literal: string; reason: string }> = [
  { file: "src/modules/pdf/render.ts", literal: "12.5", reason: "a type size in points" },
  { file: "src/modules/pdf/render.ts", literal: "220", reason: "a column width in points" },
];

function walk(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

export function scan(path: string): string[] {
  const text = readFileSync(path, "utf8");
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const allowed = (literal: string) => ALLOWED.some((entry) => entry.file === rel(path) && entry.literal === literal);
  const at = (node: ts.Node) => `${rel(path)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  const visit = (node: ts.Node) => {
    if (ts.isNumericLiteral(node) && matches(Number(node.text.replace(/_/g, ""))) && !allowed(node.getText())) found.push(`${at(node)} number ${node.getText()}`);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.SlashToken && ts.isNumericLiteral(node.left) && ts.isNumericLiteral(node.right) && Number(node.left.text) === 5 && Number(node.right.text) === 105) found.push(`${at(node)} fraction 5/105`);
    if (ts.isStringLiteralLike(node) && !ts.isImportDeclaration(node.parent) && !ts.isExportDeclaration(node.parent)) {
      const value = node.text;
      if (/\b5\s*\/\s*105\b/.test(value)) found.push(`${at(node)} text "${value.slice(0, 60)}"`);
      else if (/^[\s£]*[\d,]*\.?\d+%?[\s]*$/.test(value) && matches(Number(value.replace(/[£,%\s]/g, "")))) found.push(`${at(node)} text "${value}"`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe("rule values are data (NFR-5)", () => {
  const modules = walk(join(ROOT, "src/modules")).filter((path) => /\.(ts|tsx)$/.test(path) && !/\.(test|spec)\.tsx?$/.test(path) && !rel(path).startsWith("src/modules/rules/"));

  it("scans the module files", () => {
    expect(modules.length).toBeGreaterThan(250);
    expect(modules.some((path) => rel(path).startsWith("src/modules/rules/"))).toBe(false);
  });

  it("has no rule value written as a literal in a module outside src/modules/rules", () => {
    const found = modules.flatMap(scan);
    expect(found).toEqual([]);
  });

  it("would catch a literal: the matcher flags each listed value in pounds and in pence", () => {
    for (const value of RULE_VALUES) {
      expect(matches(value)).toBe(true);
      expect(matches(value * 100)).toBe(true);
    }
    expect(matches(1234)).toBe(false);
  });
});

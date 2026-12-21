import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * SEC-2: no table, column, form field or message key added by the self-service plan asks for or stores a login to a
 * government service. The scan covers every migration from 0013 on, the Drizzle schema, the eleven new message
 * namespaces (keys and values, both languages) and every file under src/app (route paths, route bodies, pages, forms).
 */
const ROOT = join(__dirname, "..", "..");
/** Paths with "/" on every system, so the patterns below read the same on Windows. */
const posix = (path: string) => path.split(sep).join("/");
const FORBIDDEN = /password|credential|onegov|government.?login/i;

function walk(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}
const files = (directory: string, filter: (path: string) => boolean) => walk(join(ROOT, directory)).filter((path) => filter(posix(path)));
const hits = (paths: string[]) => paths.flatMap((path) => {
  const rel = posix(relative(ROOT, path));
  const found: string[] = [];
  if (FORBIDDEN.test(rel)) found.push(`${rel} (file name)`);
  readFileSync(path, "utf8").split("\n").forEach((line, index) => { if (FORBIDDEN.test(line)) found.push(`${rel}:${index + 1}: ${line.trim().slice(0, 120)}`); });
  return found;
});

const NAMESPACES = ["bank", "experience", "filings", "gst", "ledger", "payroll", "profile", "purchases", "reports", "sales", "yearend"];

function flatten(value: unknown, prefix = ""): Array<[string, string]> {
  if (typeof value === "string") return [[prefix, value]];
  if (value && typeof value === "object") return Object.entries(value).flatMap(([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key));
  return [];
}

describe("self-service build never asks for or stores a government login (SEC-2)", () => {
  it("has the eleven new message namespaces in both languages, so the scan below covers them all", () => {
    for (const locale of ["en", "es"]) {
      const present = readdirSync(join(ROOT, "src/i18n/messages", locale)).filter((name) => name.endsWith(".json")).map((name) => name.replace(/\.json$/, ""));
      for (const namespace of NAMESPACES) expect(present, `${locale}/${namespace}.json`).toContain(namespace);
    }
  });

  it("finds no forbidden word in a migration from 0013 on or in the Drizzle schema files", () => {
    const migrations = files("src/db/migrations", (path) => /\/00(1[3-9]|[2-9]\d)_[^/]*\.sql$/.test(path) || /\/0[1-9]\d\d_[^/]*\.sql$/.test(path));
    expect(migrations.length, "migrations 0013 on").toBeGreaterThanOrEqual(11);
    expect(hits([...migrations, ...files("src/db/schema", (path) => path.endsWith(".ts"))])).toEqual([]);
  });

  it("finds no forbidden word in a message key or value of the eleven new namespaces, in English or Spanish", () => {
    const found: string[] = [];
    for (const locale of ["en", "es"]) {
      for (const namespace of NAMESPACES) {
        const content = JSON.parse(readFileSync(join(ROOT, "src/i18n/messages", locale, `${namespace}.json`), "utf8")) as unknown;
        for (const [key, text] of flatten(content, namespace)) if (FORBIDDEN.test(key) || FORBIDDEN.test(text)) found.push(`${locale}: ${key} = ${text.slice(0, 80)}`);
      }
    }
    expect(found).toEqual([]);
  });

  it("finds no forbidden word in any route path, route file, page or form under src/app", () => {
    const sources = files("src/app", (path) => /\.(ts|tsx|css)$/.test(path));
    expect(sources.length).toBeGreaterThan(100);
    expect(hits(sources)).toEqual([]);
  });
});

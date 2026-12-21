import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/** The text with "\n" line ends, also in a Windows checkout that turned them into "\r\n". */
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8").replace(/\r\n/g, "\n");

describe("terms of use and support boundary (SEC-6, SEC-7)", () => {
  const terms = read("docs/terms/terms-of-use.md");
  const boundary = read("docs/support-boundary.md");

  it("states the owner's responsibility for filings, that the app is software and not an accountancy or tax advice service, and the unsupported businesses", () => {
    expect(terms).toMatch(/You are responsible for your filings/);
    expect(terms).toMatch(/not an accountancy service/i);
    expect(terms).toMatch(/not an accountancy service, a bookkeeping service, a tax adviser/i);
    expect(terms).toMatch(/## 3\. No tax advice/);
    expect(terms).toMatch(/## 4\. Businesses that are not supported/);
    for (const unsupported of ["outside Jersey", "financial services", "utilities", "economic-substance", "partial exemption", "sterling"]) expect(terms).toContain(unsupported);
  });

  it("states what support staff may and may not do, including changing figures, choosing a tax treatment and filing", () => {
    expect(boundary).toMatch(/## Support staff may\n/);
    expect(boundary).toMatch(/## Support staff may not\n/);
    const may = boundary.split("## Support staff may not")[0];
    const mayNot = boundary.split("## Support staff may not")[1];
    expect(may).toMatch(/Explain how the app works/);
    expect(mayNot).toMatch(/Change a customer's figures/);
    expect(mayNot).toMatch(/Choose a tax treatment/);
    expect(mayNot).toMatch(/file a return/i);
    expect(mayNot).toMatch(/government login/);
  });

  it("is plain text with no accountant words", () => {
    expect(`${terms}\n${boundary}`).not.toMatch(/debit|credit|journal|nominal/i);
  });
});

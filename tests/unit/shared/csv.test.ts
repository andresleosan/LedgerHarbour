import { describe, expect, it } from "vitest";

import { toCsv } from "../../../src/modules/shared/csv";

describe("toCsv", () => {
  it("joins rows with CRLF and quotes cells that need it", () => {
    expect(toCsv([["Name", "Note"], ["Acme, Ltd", 'say "hi"'], ["Line\nbreak", "plain"]])).toBe('Name,Note\r\n"Acme, Ltd","say ""hi"""\r\n"Line\nbreak",plain\r\n');
  });

  it("is empty for no rows", () => {
    expect(toCsv([])).toBe("");
  });

  it("neutralises a cell that would run as a spreadsheet formula, but keeps negative numbers", () => {
    expect(toCsv([["=SUM(A1)", "+1", "@x", "-12.50", "-abc", "-2+cmd|'x'!A0"]])).toBe("'=SUM(A1),'+1,'@x,-12.50,'-abc,'-2+cmd|'x'!A0\r\n");
  });
});

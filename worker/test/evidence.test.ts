import { describe, expect, it } from "vitest";
import {
  amountInEvidence,
  canonicalAmount,
  currencyDenied,
  detectDecimalMark,
  dateForTheApp,
  dateInEvidence,
  identifierInEvidence,
  isoDate,
  normaliseIdentifier,
  pageEvidence,
  parseAmount,
  parseDate,
  sameValue,
} from "../src/pipelines/evidence.ts";
import {
  balanceBreaks,
  checkStatementPage,
  repairSignsFromBalances,
} from "../src/pipelines/balances.ts";

describe("amounts", () => {
  it.each([
    ["£1,250.00", 125000n],
    ["1250", 125000n],
    ["GBP 1 250.00", 125000n],
    ["1\u00a0250.00", 125000n],
    ["1'250.00", 125000n],
    ["NZ$5", 500n],
    ["-£3.5", -350n],
    ["£-3.50", -350n],
    ["(12.40)", -1240n],
    ["12.40 DR", -1240n],
    ["12.40-", -1240n],
    ["12.40 CR", 1240n],
    ["12.40 GBP", 1240n],
    ["\u221212.40", -1240n],
    ["12.500", 1250n],
  ])("%s is %d pence", (value, pence) => {
    expect(parseAmount(value)).toBe(pence);
  });
  it.each(["", "abc", ",300.00", ",", "1.005", "1,25.00", "12/12/2025", "1.2.3"])(
    "%s is not an amount",
    (value) => expect(parseAmount(value)).toBeNull(),
  );
  it("writes a plain signed amount", () => {
    expect(canonicalAmount("(£1,250.5)")).toBe("-1250.50");
    expect(canonicalAmount("0.07")).toBe("0.07");
    expect(canonicalAmount("x")).toBeNull();
  });
});

describe("dates", () => {
  it.each([
    "2025-12-12",
    "2025/12/12",
    "12/12/25",
    "12/12/2025",
    "12-12-2025",
    "12.12.2025",
    "12 Dec 2025",
    "12th December 2025",
    "12-Dec-25",
    "Dec 12, 2025",
    "December 12 2025",
  ])("%s is 2025-12-12", (value) => expect(parseDate(value)).toBe("2025-12-12"));
  it("reads the day first and rejects impossible days", () => {
    expect(parseDate("03/04/2026")).toBe("2026-04-03");
    expect(parseDate("31/02/2025")).toBeNull();
    expect(parseDate("29/02/2024")).toBe("2024-02-29");
    expect(parseDate("13/13/2025")).toBeNull();
    expect(parseDate("soon")).toBeNull();
  });
});

it.each([
  ["1er septembre 2026", "2026-09-01"], ["3 de septiembre de 2026", "2026-09-03"], ["12 dez 2026", "2026-12-12"], ["5 de março de 2026", "2026-03-05"], ["2 août 2026", "2026-08-02"],
  ["Friday 4 September 2026", "2026-09-04"], ["mardi 2 juin 2026", "2026-06-02"], ["14/09/2026 17:42", "2026-09-14"], ["4 Sep '26", "2026-09-04"],
  // What the app understands stays as printed.
  ["14/09/2026", "14/09/2026"], ["04/27/2026", null], ["30 days", null], ["3 out 12.50", null],
])("the app gets %s as %s", (printed, day) => {
  expect(dateForTheApp(printed)).toBe(day);
});

describe("evidence on the page", () => {
  it("never finds an amount inside a longer number", () => {
    const ev = pageEvidence("Total 11.00\nRate 1.005\nRef 21.004");
    expect(amountInEvidence(ev, "11.00")).toBe(true);
    expect(amountInEvidence(ev, "£11")).toBe(true);
    expect(amountInEvidence(ev, "-11.00")).toBe(true);
    expect(amountInEvidence(ev, "1.00")).toBe(false);
    expect(amountInEvidence(ev, "1.01")).toBe(false);
    expect(amountInEvidence(ev, "21.00")).toBe(false);
  });
  it("ignores bare integers unless they carry a currency or separators", () => {
    const ev = pageEvidence("Page 2 of 3\nQty 4\nFee £250\nRent 1,250\nNet GBP 75");
    expect(amountInEvidence(ev, "2.00")).toBe(false);
    expect(amountInEvidence(ev, "4.00")).toBe(false);
    expect(amountInEvidence(ev, "250.00")).toBe(true);
    expect(amountInEvidence(ev, "1250.00")).toBe(true);
    expect(amountInEvidence(ev, "75.00")).toBe(true);
  });
  it("joins space separated thousands and keeps the pieces", () => {
    const ev = pageEvidence("Total due 1 250.00");
    expect(amountInEvidence(ev, "£1,250.00")).toBe(true);
    expect(amountInEvidence(ev, "250.00")).toBe(true);
  });
  it("matches dates in any accepted form, never another year", () => {
    const ev = pageEvidence("Invoice date: 12/12/25   Due 9 January 2026");
    expect(dateInEvidence(ev, "2025-12-12")).toBe(true);
    expect(dateInEvidence(ev, "12 Dec 2025")).toBe(true);
    expect(dateInEvidence(ev, "2024-12-12")).toBe(false);
    expect(dateInEvidence(ev, "2026-01-09")).toBe(true);
    expect(dateInEvidence(ev, "2026-09-01")).toBe(false);
  });
  it("accepts a page date printed without a year", () => {
    const ev = pageEvidence("01 Mar   Coffee   3.50\n02 Mar 12.40\n05/03   Bus   2.00");
    expect(dateInEvidence(ev, "2026-03-01")).toBe(true);
    expect(dateInEvidence(ev, "2026-03-02")).toBe(true);
    expect(dateInEvidence(ev, "2026-03-05")).toBe(true);
    expect(dateInEvidence(ev, "2026-03-04")).toBe(false);
    expect(amountInEvidence(ev, "12.40")).toBe(true);
    expect(ev.dates.has("2012-03-02")).toBe(false);
  });
  it("matches identifiers without spaces or dashes, whole words only", () => {
    const ev = pageEvidence(
      "GST No: 123-456-789\nRef INV/2025/001\nInvoice No.4471\nAccount 12 34 56 7890",
    );
    expect(identifierInEvidence(ev, "123456789")).toBe(true);
    expect(identifierInEvidence(ev, "123 456 789")).toBe(true);
    expect(identifierInEvidence(ev, "12345678")).toBe(false);
    expect(identifierInEvidence(ev, "INV/2025/001")).toBe(true);
    expect(identifierInEvidence(ev, "inv/2025/001")).toBe(true);
    expect(identifierInEvidence(ev, "001")).toBe(false);
    expect(identifierInEvidence(ev, "4471")).toBe(true);
    expect(identifierInEvidence(ev, "#4471")).toBe(true);
    expect(identifierInEvidence(ev, "1234567890")).toBe(true);
    expect(identifierInEvidence(ev, "4567890")).toBe(false);
    expect(normaliseIdentifier(" ab\u2013 12 ")).toBe("AB12");
  });
  it("compares two readings once normalised", () => {
    expect(sameValue("amount", "£1,250.00", "1250")).toBe(true);
    expect(sameValue("amount", "12.40", "-12.40")).toBe(false);
    expect(sameValue("date", "12/12/25", "2025-12-12")).toBe(true);
    expect(sameValue("identifier", "AB-12", "ab 12")).toBe(true);
    expect(sameValue("text", "Acme  Ltd", "acme ltd")).toBe(true);
    expect(sameValue("amount", null, "")).toBe(true);
    expect(sameValue("amount", null, "1.00")).toBe(false);
  });
});

describe("statement pages", () => {
  const page = (lines: [string, string, string][], opening = "100.00", closing = "") => ({
    page: 1,
    openingBalance: opening,
    closingBalance: closing,
    lines: lines.map(([date, amount, balance]) => ({
      date,
      description: "x",
      amount,
      balance,
    })),
  });
  it("reports the line where the balance stops tying and the closing", () => {
    expect(
      balanceBreaks(
        page(
          [
            ["01/03/2026", "-10.00", "90.00"],
            ["02/03/2026", "-10.00", "81.00"],
            ["03/03/2026", "-1.00", "80.00"],
          ],
          "100.00",
          "80.00",
        ),
      ),
    ).toEqual([1]);
    expect(
      balanceBreaks(page([["01/03/2026", "-10.00", ""]], "100.00", "91.00")),
    ).toEqual([null]);
  });
  it("accepts a page printed newest first when it ties that way", () => {
    expect(
      balanceBreaks(
        page(
          [
            ["03/03/2026", "-5.00", "85.00"],
            ["02/03/2026", "-10.00", "90.00"],
          ],
          "100.00",
          "85.00",
        ),
      ),
    ).toEqual([]);
  });
  it("flags a row that is not on the page instead of rejecting it", () => {
    const text = [
      "Statement   Account 12345678",
      "Date   Details   Paid out   Paid in   Balance",
      "Brought forward   100.00",
      "01/03/2026   Train   20.00      80.00",
      "Carried forward   80.00",
    ].join("\n");
    const part = {
      bankName: "",
      accountNumber: "12345678",
      periodStart: "",
      periodEnd: "",
      openingBalance: "",
      closingBalance: "",
      pages: [
        page(
          [
            ["2026-03-01", "-20.00", "80.00"],
            ["2026-03-02", "-7.77", "72.23"],
          ],
          "100.00",
          "80.00",
        ),
      ],
    };
    expect(checkStatementPage(part, text)).toEqual({
      fromText: false,
      issues: [
        { line: 1, code: "not_in_document" },
        { line: null, code: "balance_mismatch" },
      ],
    });
  });
});

describe("decimal commas", () => {
  it.each([
    ["263,88 €", ",", 26388n],
    ["1.250,00", ",", 125000n],
    ["€ 1.250,00", ",", 125000n],
    ["1 250,00 EUR", ",", 125000n],
    ["-12,40", ",", -1240n],
    ["1.250", ",", 125000n],
    ["1,250", ",", 125n],
    ["1,250", ".", 125000n],
    ["1.250", ".", 125n],
    // The other mark only where it cannot be a thousands separator.
    ["263,88", ".", 26388n],
    ["263.88", ",", 26388n],
  ] as const)("%s with %s is %d pence", (value, mark, pence) => {
    expect(parseAmount(value, mark)).toBe(pence);
  });
  it("1,250 and 1.250 are never the same amount", () => {
    for (const mark of [".", ","] as const)
      expect(sameValue("amount", "1,250", "1.250", mark)).toBe(false);
    expect(sameValue("amount", "1.250,00", "1250,00", ",")).toBe(true);
    expect(sameValue("amount", "1,250.00", "1250.00", ".")).toBe(true);
  });
  it.each(["1.250,00,5", "12,345,67", "1.25.0,00"])("%s is not an amount with a comma", (value) =>
    expect(parseAmount(value, ",")).toBeNull(),
  );
  it("the document decides the mark", () => {
    expect(detectDecimalMark("Base 1.250,00 €\nIVA 262,50 €\nTotal 1.512,50 €")).toBe(",");
    expect(detectDecimalMark("Subtotal £1,250.00\nVAT 250.00\nPage 1 of 2")).toBe(".");
    expect(detectDecimalMark("Invoice 12/12/2025 page 3")).toBe(".");
    expect(detectDecimalMark(null, "263,88")).toBe(",");
  });
  it("finds comma amounts whole on a comma page, never as part of a longer number", () => {
    const ev = pageEvidence("Total 1.512,50 €\nIVA 262,50\nRef 11,00 y 1,005\nPágina 2");
    expect(ev.mark).toBe(",");
    expect(amountInEvidence(ev, "1.512,50")).toBe(true);
    expect(amountInEvidence(ev, "1512,50 €")).toBe(true);
    expect(amountInEvidence(ev, "262,50")).toBe(true);
    expect(amountInEvidence(ev, "11,00")).toBe(true);
    expect(amountInEvidence(ev, "1,00")).toBe(false);
    expect(amountInEvidence(ev, "2,00")).toBe(false);
    expect(amountInEvidence(ev, "512,50")).toBe(false);
  });
  it("an English page keeps its rules", () => {
    const ev = pageEvidence("Total £1,250.00\nShipping 11.00");
    expect(ev.mark).toBe(".");
    expect(amountInEvidence(ev, "1250.00")).toBe(true);
    expect(amountInEvidence(ev, "1.00")).toBe(false);
    expect(amountInEvidence(ev, "1.250,00")).toBe(false);
  });
});

describe("signs from balances", () => {
  const page = (amounts: string[], balances: string[], closing = "230.00") => ({
    page: 1,
    openingBalance: "200.00",
    closingBalance: closing,
    lines: amounts.map((amount, i) => ({ date: "01/03/2026", description: "x", amount, balance: balances[i] })),
  });
  it("changes only signs, and only when the whole page then ties", () => {
    const fixed = page(["-100.00", "70.00"], ["300.00", "230.00"]);
    expect(repairSignsFromBalances(fixed)).toBe(2);
    expect(fixed.lines.map((l) => l.amount)).toEqual(["100.00", "-70.00"]);
    // A balance that no sign explains, or a closing that does not tie: untouched.
    for (const bad of [
      page(["-100.00", "70.00"], ["300.00", "231.00"]),
      page(["-100.00", "70.00"], ["300.00", "230.00"], "999.00"),
      page(["-100.00", "70.00"], ["300.00", ""]),
    ]) {
      const before = bad.lines.map((l) => l.amount);
      expect(repairSignsFromBalances(bad)).toBe(0);
      expect(bad.lines.map((l) => l.amount)).toEqual(before);
    }
    const right = page(["100.00", "-70.00"], ["300.00", "230.00"]);
    expect(repairSignsFromBalances(right)).toBe(0);
  });
  it("without row balances changes one sign, only when no other sign would do", () => {
    const one = page(["-100.00", "-70.00"], ["", ""]);
    expect(repairSignsFromBalances(one)).toBe(1);
    expect(one.lines.map((l) => l.amount)).toEqual(["100.00", "-70.00"]);
    // Two rows of the same size: either could be the wrong one, so neither changes.
    const twin = page(["-15.00", "-15.00"], ["", ""], "200.00");
    expect(repairSignsFromBalances(twin)).toBe(0);
    expect(twin.lines.map((l) => l.amount)).toEqual(["-15.00", "-15.00"]);
    // Nothing explains the gap: untouched.
    expect(repairSignsFromBalances(page(["-100.00", "-70.00"], ["", ""], "999.00"))).toBe(0);
  });
});

describe("dates for the app", () => {
  it("writes every printed form as YYYY-MM-DD, a yearless one from the period end", () => {
    expect(isoDate("03 November 2026")).toBe("2026-11-03");
    expect(isoDate("03 Nov 26")).toBe("2026-11-03");
    expect(isoDate("01/03/2026")).toBe("2026-03-01");
    expect(isoDate("2026-03-01")).toBe("2026-03-01");
    expect(isoDate("03 November")).toBeNull();
    expect(isoDate("03 November", "2026-12-20")).toBe("2026-11-03");
    // A period that crosses the new year: the start falls in the year before.
    expect(isoDate("15 December", "2027-01-14")).toBe("2026-12-15");
    expect(isoDate("29 Feb", "2026-03-31")).toBe("2024-02-29");
    expect(isoDate("not a date", "2026-03-31")).toBeNull();
  });
});

describe("a day that runs on from an earlier page", () => {
  it("looks for the date of the first movements on the page that printed it", () => {
    const part = {
      bankName: "",
      accountNumber: "",
      periodStart: "",
      periodEnd: "",
      openingBalance: "64.50",
      closingBalance: "84.50",
      pages: [
        {
          page: 1,
          openingBalance: "64.50",
          closingBalance: "84.50",
          lines: [
            { date: "03 Mar 26", description: "KIOSK", amount: "10.00", balance: "74.50" },
            { date: "05 Mar 26", description: "SHOP", amount: "10.00", balance: "84.50" },
          ],
        },
      ],
    };
    const text = "BALANCE BROUGHT FORWARD 64.50\nKIOSK 10.00 74.50\n05 Mar 26 SHOP 10.00 84.50\nBALANCE CARRIED FORWARD 84.50";
    expect(checkStatementPage(structuredClone(part), text).issues).toEqual([{ line: 0, code: "not_in_document" }]);
    const earlier = "03 Mar 26 CAFE 4.50 60.00";
    expect(checkStatementPage(structuredClone(part), text, { carried: { lines: 1, text: earlier } }).issues).toEqual([]);
    // Only the lines that took it: a later line is looked for on its own page.
    const wrong = structuredClone(part);
    wrong.pages[0].lines[1].date = "03 Mar 26";
    expect(checkStatementPage(wrong, text, { carried: { lines: 1, text: earlier } }).issues).toEqual([{ line: 1, code: "not_in_document" }]);
  });
});

describe("another currency on a paper read as pounds", () => {
  it.each(["Total USD 77.00", "Total   $77.00", "77.00 $", "US$ 77", "€77,00", "77,00 EUR", "Total EUR", "Paid in US dollars", "80 euros", "Total: CAD", "CAD 77.00", "CHF 12.00", "Total   S77.00", "Total GBP 60.00 (USD 77.00)"])("%s denies it", (printed) => {
    expect(currencyDenied("GBP", printed)).toBe(true);
    expect(currencyDenied("£", printed)).toBe(true);
  });
  it.each(["Total GBP 77.00", "£77.00", "Euro cylinder lock   12.00", "CAD drawings, 2 h   77.00", "INV-S7700", "Europa House", "SUSDEN Ltd", "S77 6AB", "Trycatch Ltd"])("%s does not", (printed) => {
    expect(currencyDenied("GBP", printed)).toBe(false);
  });
  it("says nothing of a paper read as foreign, or with no currency: those wait anyway", () => {
    expect(currencyDenied("USD", "Total USD 77.00")).toBe(false);
    expect(currencyDenied(null, "Total USD 77.00")).toBe(false);
  });
});
it("a movement without its amount breaks the balances, it does not break the reading", () => {
  const line = (amount: string, balance: string) => ({ date: "01/08/2026", description: "TEST", amount, balance });
  expect(balanceBreaks({ page: 1, openingBalance: "100.00", closingBalance: "70.00", lines: [line("", "999.00"), line("-10.00", "90.00"), line("-20.00", "70.00")] })).toContain(1);
});

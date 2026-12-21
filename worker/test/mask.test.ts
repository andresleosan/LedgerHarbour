import { expect, it } from "vitest";
import { directionOf, maskDescription } from "../src/egress/mask.ts";

const decoyNames = ["Señuelo Bakery Ltd", "Zarzamora Pérez", "Quillfeather Holdings"];
const cases: [string, RegExp[]][] = [
  ["CARD PAYMENT TO TESCO STORES 3456 ON 12/03/2026 £45.67", [/45\.67/, /12\/03/, /3456/]],
  ["FPO OLWEN TREMAYNE REF 88812345 GB29NWBK60161331926819", [/OLWEN/, /TREMAYNE/, /GB29/, /8881/]],
  ["DD UTILITY CO 4532 0151 1283 0366 sort code 12-34-56", [/4532/, /0366/, /12-34-56/]],
  ["Pay info@decoy-mail.example tel +44 1534 123456 ACME", [/@/, /decoy-mail/, /1534/]],
  ["PAYPAL *XYZ123ABC 12MAR26 GBP 1,234.56", [/XYZ123/, /1,234/, /12MAR/]],
  ["Mrs Ottoline Varga rent", [/Ottoline/, /Varga/]],
  ["Señuelo Bakery Ltd monthly", [/Señuelo/i, /Bakery/i]],
  ["SENUELO BAKERY standing order", [/SENUELO/i, /BAKERY/i]],
  ["Invoice from Quillfeather Holdings 02 Mar", [/Quillfeather/i, /02/]],
  ["Zarzamora Perez transferencia a OTRO NOMBRE 30.00 EUR", [/Zarzamora/i, /30/, /OTRO NOMBRE/]],
  ["VISA ****1234 AMAZON MKTPLACE", [/1234/]],
  ["TFR 400000 12345678 savings", [/400000/, /12345678/]],
  ["acc no 87654321 ref ABC-99812", [/8765/, /99812/]],
  ["TRANSFER TO ALBERIC NOUWEN 250.00", [/ALBERIC/, /NOUWEN/, /250/]],
];

it("never lets amounts, accounts, cards, emails, phones or decoy names through", () => {
  for (const [text, forbidden] of cases) {
    const masked = maskDescription(text, { privateNames: decoyNames });
    if (masked === null) continue;
    expect(masked, text).not.toMatch(/\p{N}/u);
    for (const pattern of forbidden) expect(masked, text).not.toMatch(pattern);
    for (const name of decoyNames) expect(masked.toLowerCase()).not.toContain(name.toLowerCase());
  }
});

it("substitutes by type and keeps the merchant words that help classify", () => {
  expect(maskDescription("CARD PAYMENT TO TESCO STORES 3456 ON 12/03/2026 £45.67")).toBe(
    "CARD PAYMENT TO TESCO STORES [REF] ON [FECHA] [IMPORTE]",
  );
  expect(maskDescription("Pay info@x.example +44 1534 123456 ACME")).toBe(
    "Pay [EMAIL] [TEL] ACME",
  );
  expect(maskDescription("VISA ****1234 AMAZON MKTPLACE")).toBe("VISA [TARJETA] AMAZON MKTPLACE");
  expect(maskDescription("SO 12-34-56 GB29NWBK60161331926819 rent")).toContain("[CUENTA]");
  expect(maskDescription("Señuelo Bakery Ltd monthly", { privateNames: decoyNames })).toBe(
    "[PROVEEDOR] monthly",
  );
});

it("sends nothing when no useful text is left", () => {
  expect(maskDescription("123456 12/03/2026 £4.00")).toBeNull();
  expect(maskDescription("Señuelo Bakery Ltd", { privateNames: decoyNames })).toBeNull();
  expect(maskDescription("   ")).toBeNull();
  expect(maskDescription("AB 12")).toBeNull();
});

it("only the sign of the amount leaves", () => {
  expect(directionOf(-1)).toBe("out");
  expect(directionOf(2500)).toBe("in");
});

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
  expect(maskDescription("SO 12-34-56 GB29NWBK60161331926819 rent")).toBe("ORDEN PERMANENTE [PROVEEDOR] RENT");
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

it("masks a person's name after TO, FROM, A, DE or PAGO A, but keeps a merchant", () => {
  const people: [string, RegExp[]][] = [
    ["CARD PAYMENT TO JOHN SMITH", [/JOHN/, /SMITH/]],
    ["Payment from Olwen Tremayne thanks", [/Olwen/, /Tremayne/]],
    ["PAGO A MARIA LOPEZ GARCIA 30,00", [/MARIA/, /LOPEZ/, /GARCIA/]],
    ["RECIBO DE Ottoline Varga Pérez", [/Ottoline/, /Varga/, /Pérez/]],
    ["FASTER PAYMENT TO J SMITH ON 12/03", [/SMITH/]],
    // A name that only looks like a shop is still masked: in doubt, mask.
    ["TO ALBERIC NOUWEN FLOWERS monthly", [/ALBERIC/, /NOUWEN/]],
  ];
  for (const [text, forbidden] of people) {
    const masked = maskDescription(text);
    expect(masked, text).not.toBeNull();
    expect(masked, text).toContain("[PROVEEDOR]");
    for (const pattern of forbidden) expect(masked, text).not.toMatch(pattern);
  }
  expect(maskDescription("CARD PAYMENT TO TESCO STORES 3456")).toBe("CARD PAYMENT TO TESCO STORES [REF]");
  expect(maskDescription("PAGO A MERCADONA SA")).toBe("PAGO A MERCADONA SA");
  // A direct debit is a transfer row: only its kind leaves, even to a company.
  expect(maskDescription("DD TO GULLHAVEN GARAGE LTD")).toBe("DOMICILIACION [PROVEEDOR]");
  expect(maskDescription("TO JOHN SMITH LTD invoice")).toBe("TO JOHN SMITH LTD invoice");
  expect(maskDescription("COMPRA DE Material Oficina Talleres S.L.")).toBe(
    "COMPRA DE Material Oficina Talleres S.L.",
  );
  // A single word after the marker is not taken for a name.
  expect(maskDescription("PAYMENT TO AMAZON")).toBe("PAYMENT TO AMAZON");
});

// ------------------------------------------------------------------ A1 (security review)

/** Every word of a name must be gone, whatever the case. */
function expectNoName(masked: string | null, text: string, name: string) {
  if (masked === null) return;
  expect(masked, text).not.toMatch(/\p{N}/u);
  for (const word of name.split(/\s+/).filter((w) => w.length >= 2))
    expect(masked.toLowerCase(), `${text} → ${masked}`).not.toMatch(
      new RegExp(`(?<![\\p{L}])${word.toLowerCase()}(?![\\p{L}])`, "u"),
    );
}

it("masks names in the review's bank formats", () => {
  const cases: [string, string][] = [
    ["TO JOHN SMITH ONLINE", "JOHN SMITH"],
    ["FROM JOHN SMITH UK", "JOHN SMITH"],
    ["BACS JOHN SMITH", "JOHN SMITH"],
    ["DIRECT DEBIT JOHN SMITH", "JOHN SMITH"],
    ["STO JANE DOE RENT", "JANE DOE"],
    ["CHQ PAID IN SMITH", "SMITH"],
    ["J SMITH REF RENT FPI", "J SMITH"],
    ["JOHN SMITH 12345678 BGC", "JOHN SMITH"],
    ["Recibo de juan perez garcia", "juan perez garcia"],
    ["TFR MARIA JOSE GARCIA LOPEZ", "MARIA JOSE GARCIA LOPEZ"],
    ["PAYPAL *JOHNSMITH", "JOHNSMITH"],
    ["12 HIGH STREET ST HELIER", "HIGH STREET HELIER"],
  ];
  for (const [text, name] of cases) expectNoName(maskDescription(text), text, name);
  expect(maskDescription("STO JANE DOE RENT")).toBe("ORDEN PERMANENTE [PROVEEDOR] RENT");
  expect(maskDescription("BACS JOHN SMITH")).toBe("TRANSFERENCIA [PROVEEDOR]");
  expect(maskDescription("DIRECT DEBIT JOHN SMITH")).toBe("DOMICILIACION [PROVEEDOR]");
  expect(maskDescription("CHQ PAID IN SMITH")).toBe("CHEQUE [PROVEEDOR]");
  expect(maskDescription("J SMITH REF RENT FPI")).toBe("TRANSFERENCIA [PROVEEDOR] RENT");
  expect(maskDescription("Recibo de juan perez garcia")).toBe("DOMICILIACION [PROVEEDOR]");
  expect(maskDescription("PAYPAL *JOHNSMITH")).toBe("PAYPAL [PROVEEDOR]");
  // Only "TO" would be left: too little to be useful, so nothing leaves.
  expect(maskDescription("TO JOHN SMITH ONLINE")).toBeNull();
  expect(maskDescription("PAID TO JOHN SMITH ONLINE")).toBe("PAID TO [PROVEEDOR]");
  expect(maskDescription("FROM JOHN SMITH UK")).toBe("FROM [PROVEEDOR]");
  // Only an address: nothing useful is left, so nothing leaves.
  expect(maskDescription("12 HIGH STREET ST HELIER")).toBeNull();
});

it("masks addresses and postcodes", () => {
  expect(maskDescription("CARD PAYMENT CORNER CAFE 12 HIGH STREET ST HELIER JE2 3AB")).toBe(
    "CARD PAYMENT CORNER CAFE [DIRECCION]",
  );
  const spanish = maskDescription("COMPRA TARJETA FERRETERIA C/ Mayor 12, 2º B 28013 Villaquieta");
  expect(spanish).toContain("[DIRECCION]");
  expect(spanish).not.toMatch(/Mayor|Villaquieta/);
  expect(maskDescription("Pago tienda Avenida de los Olmos 7 Robledal")).not.toMatch(/Olmos|Robledal/);
  expect(maskDescription("DELIVERY SW1A 1AA SHOP")).toBe("DELIVERY [DIRECCION] SHOP");
});

it("lets only safe words out of a transfer row, in English and Spanish", () => {
  // Invented descriptions: [text, the private part that must not leave].
  const transfers: [string, string][] = [
    ["FASTER PAYMENT RECEIVED FROM ALDOUS QUIMBY REF INVOICE", "ALDOUS QUIMBY"],
    ["FPO ODALYS VENTRESCA", "ODALYS VENTRESCA"],
    ["BGC PERPETUA OAKHEART WAGES", "PERPETUA OAKHEART"],
    ["Bank Giro Credit Fenwick Thistlewood", "Fenwick Thistlewood"],
    ["STANDING ORDER TO ISOLDE MARCHBANKS SAVINGS", "ISOLDE MARCHBANKS"],
    ["DDR Ignatius Pemberley insurance", "Ignatius Pemberley"],
    ["DD Hortensia Blackwood Gym", "Hortensia Blackwood Gym"],
    ["CHEQUE PAID IN 000123 CORNELIUS VANE", "CORNELIUS VANE"],
    ["SALARY ROSALIND TWEEDY MARCH", "ROSALIND TWEEDY"],
    ["wages for tobias wren", "tobias wren"],
    ["Transfer to Philippa Gorse for the boat", "Philippa Gorse boat"],
    ["Mobile transfer Ezekiel Brandt dinner", "Ezekiel Brandt dinner"],
    ["Transferencia a Leocadia Fuensanta Ortigosa Valdés alquiler", "Leocadia Fuensanta Ortigosa Valdés"],
    ["TRANSFERENCIA DE CRISPULO MENDAZA", "CRISPULO MENDAZA"],
    ["Bizum a Remedios Ochandiano cena", "Remedios Ochandiano cena"],
    ["BIZUM DE PRUDENCIO ARRIZABALAGA", "PRUDENCIO ARRIZABALAGA"],
    ["Adeudo recibo Eleuterio Zancajo comunidad", "Eleuterio Zancajo"],
    ["NOMINA ENERO FILOMENA QUINTANAR", "FILOMENA QUINTANAR"],
    ["Traspaso Casimira Ondarreta", "Casimira Ondarreta"],
    ["TRF Hermógenes Íñiguez", "Hermógenes Íñiguez"],
    ["ORDEN PERMANENTE A FAVOR DE ROSENDO ALBACETE", "ROSENDO"],
    ["paypal *ottilieferrand", "ottilieferrand"],
    ["SIGISMUND HALE 40-12-99 12345678 CR", "SIGISMUND HALE"],
    ["MORWENNA KESTLE REF LOAN BP", "MORWENNA KESTLE"],
  ];
  for (const [text, name] of transfers) {
    const masked = maskDescription(text);
    expect(masked, text).not.toBeNull();
    expect(masked!, text).toMatch(
      /^(?:TRANSFERENCIA|DOMICILIACION|ORDEN PERMANENTE|CHEQUE|NOMINA|BIZUM|PAYPAL) \[PROVEEDOR\]/,
    );
    expectNoName(masked, text, name);
  }
  expect(maskDescription("Transferencia a Leocadia Fuensanta Ortigosa Valdés alquiler")).toBe(
    "TRANSFERENCIA [PROVEEDOR] ALQUILER",
  );
});

it("keeps the merchant of a card payment and masks people in the rest", () => {
  const keep: [string, string][] = [
    ["CARD PAYMENT TO GULLHAVEN STORES ON 03 MAR", "CARD PAYMENT TO GULLHAVEN STORES ON [FECHA]"],
    ["VISA PURCHASE NORTHWIND MKTPLACE", "VISA PURCHASE NORTHWIND MKTPLACE"],
    ["COMPRA TARJETA PANADERIA LA ESPIGA", "COMPRA TARJETA PANADERIA LA ESPIGA"],
    ["CONTACTLESS HARBOUR CAFE 12/03", "CONTACTLESS HARBOUR CAFE [FECHA]"],
    ["Pago de luz", "Pago de luz"],
  ];
  for (const [text, expected] of keep) expect(maskDescription(text), text).toBe(expected);
  const people: [string, string][] = [
    ["CARD PAYMENT TO ambrose fetterly", "ambrose fetterly"],
    ["payment to Seraphina de la Cuesta Ibarra", "Seraphina Cuesta Ibarra"],
    ["Pago a ezequiel montoro villalba 30,00", "ezequiel montoro villalba"],
    ["Reembolso para Gumersinda Tellechea", "Gumersinda Tellechea"],
    ["Sra. Clotilde Arambarri cuota", "Clotilde Arambarri"],
    ["Fee Dr Barnaby Quist consultation", "Barnaby Quist consultation"],
  ];
  for (const [text, name] of people) {
    const masked = maskDescription(text);
    expect(masked, text).toContain("[PROVEEDOR]");
    expectNoName(masked, text, name);
  }
});

it("masks private names glued together or in any case", () => {
  const names = ["Wilhelmina Corrigan"];
  expect(maskDescription("ONLINE SHOP WILHELMINACORRIGAN", { privateNames: names })).toBe(
    "ONLINE SHOP [PROVEEDOR]",
  );
  expect(maskDescription("refund wilhelmina corrigan", { privateNames: names })).toBe(
    "refund [PROVEEDOR]",
  );
});

// More invented papers, drawn in other ways than hard.ts so that a rule cannot fit only the files it was made with: other
// suppliers, columns, languages and photos. Those called "new-…" may be looked at while the reader is changed; those called
// "blind-…" are only measured, and the "late-…" ones were made when the rules were already written, to look for what they let in. Every name, number and amount is made up.
import { existsSync } from "node:fs";
import type { InvoicePaper, InvoiceReading } from "../contract.ts";
import { formatPence, prng, put } from "./generate.ts";
import { BANK_FOOT, five, gbp, linesOf, paidStamp, right, sheet, sum, UNPAID, type Doc, type Item, type Paper } from "./hard.ts";
import type { PhotoEffect } from "./photo.ts";

type Fields = InvoiceReading["fields"];
const NO_FIELDS: Fields = { supplier: null, invoiceNumber: null, invoiceDate: null, dueDate: null, subtotal: null, taxAmount: null, total: null, currencyReference: null };
const OTHER: InvoicePaper = { kind: "other", payment: "unsure" };
/** It asks for the money of an invoice sent before; like any paper that is not an invoice, it is delivered without a due date. */
const CLAIM: InvoicePaper = { kind: "other", payment: "unpaid" };
const RECEIPT: InvoicePaper = { kind: "receipt", payment: "paid" };
const CREDIT: InvoicePaper = { kind: "credit_note", payment: "unsure" };
const money = formatPence;
const euros = (pence: number) => money(pence).replace(/,/g, "_").replace(".", ",").replace(/_/g, ".") + " €";
const item = (text: string, quantity: number | null, net: number, gst?: number | null): Item => ({ text, quantity, net, ...(gst === undefined ? {} : { gst }) });
const totals = (net: number, gst: number) => ({ subtotal: money(net), taxAmount: money(gst), total: money(net + gst), currencyReference: "GBP" });

// ----------------------------------------------------------------- layouts

interface Grid {
  supplier: string;
  address: string;
  title: string;
  /** Headings with their value printed below, side by side. */
  heads: [string, string][];
  customer: string;
  /** Column headings: description, quantity, unit price, amount. */
  columns: [string, string, string, string];
  items: Item[];
  /** No prices are printed. */
  bare?: boolean;
  show?: (pence: number) => string;
  totals: [string, string][];
  foot: string[];
  from?: number;
  extra?: (doc: Doc) => void;
}
/** Serif, the supplier on the right, the paper's data in a table with its headings on top, and the totals on the left. */
function grid(g: Grid) {
  const show = g.show ?? money;
  return (doc: Doc) => {
    doc.font("Times-Bold").fontSize(20);
    put(doc, g.title, 48, 44);
    doc.fontSize(13);
    right(doc, g.supplier, 547, 44);
    doc.font("Times-Roman").fontSize(10);
    right(doc, g.address, 547, 62);
    put(doc, g.customer, 48, 92);
    const width = 499 / g.heads.length;
    doc.rect(48, 116, 499, 36).stroke();
    g.heads.forEach(([head, value], i) => {
      put(doc, head, 54 + i * width, 121);
      put(doc, value, 54 + i * width, 137);
    });
    let y = 172;
    const [description, quantity, unit, amount] = g.columns;
    doc.font("Times-Bold");
    right(doc, quantity, 90, y);
    put(doc, description, 110, y);
    if (!g.bare) {
      right(doc, unit, 440, y);
      right(doc, amount, 547, y);
    }
    doc.font("Times-Roman");
    const step = g.items.length > 25 ? 15 : 19;
    for (const i of g.items) {
      y += step;
      if (i.quantity !== null) right(doc, String(i.quantity), 90, y);
      put(doc, i.text, 110, y);
      if (g.bare) continue;
      right(doc, show(Math.round(i.net / (i.quantity ?? 1))), 440, y);
      right(doc, show(i.net), 547, y);
    }
    y += 32;
    for (const [label, value] of g.totals) {
      put(doc, label, 48, y);
      right(doc, value, 300, y);
      y += 17;
    }
    doc.fontSize(9);
    for (const row of g.foot) put(doc, row, 48, (y += 14));
    g.extra?.(doc);
  };
}

/** Plain rows of text at their place: the letter of a one-man business. */
const letter = (rows: [string, number, number, ("r" | "")?][], size = 11, font = "Helvetica") => (doc: Doc) => {
  doc.font(font).fontSize(size);
  for (const [text, x, y, side] of rows) (side === "r" ? right : put)(doc, text, x, y);
};

interface Till {
  head: string[];
  meta: [string, string][];
  items: { text: string; pence: number; note?: string }[];
  foot: ([string, string] | string)[];
  show?: (pence: number) => string;
}
const TILL_WIDTH = 230;
const tillHeight = (t: Till) => 60 + t.head.length * 12 + t.meta.length * 12 + t.items.reduce((s, i) => s + (i.note ? 23 : 12), 0) + t.foot.length * 13;
function till(t: Till, x0 = 0, y0 = 0) {
  const show = t.show ?? money;
  return (doc: Doc) => {
    doc.font("Courier").fontSize(8.5);
    let y = y0 + 14;
    for (const row of t.head) {
      put(doc, row, x0 + (TILL_WIDTH - doc.widthOfString(row)) / 2, y);
      y += 12;
    }
    y += 6;
    for (const [a, b] of t.meta) {
      put(doc, a, x0 + 12, y);
      right(doc, b, x0 + TILL_WIDTH - 12, y);
      y += 12;
    }
    y += 6;
    for (const i of t.items) {
      put(doc, i.text, x0 + 12, y);
      right(doc, show(i.pence), x0 + TILL_WIDTH - 12, y);
      y += 12;
      if (i.note) {
        put(doc, "   " + i.note, x0 + 12, y - 1);
        y += 11;
      }
    }
    y += 6;
    for (const row of t.foot) {
      if (typeof row === "string") put(doc, row, x0 + 12, y);
      else {
        put(doc, row[0], x0 + 12, y);
        right(doc, row[1], x0 + TILL_WIDTH - 12, y);
      }
      y += 13;
    }
  };
}
const GOODS =
  "Semi skimmed 2L;Wholemeal loaf;Salted butter;Eggs large x12;Bananas;Plum tomatoes;Red cheddar;Dish soap;Refuse sacks;Filter coffee;Green tea x40;Caster sugar;Kitchen towel;Foam handwash;Pears x4;New potatoes;Leeks;Shallots;Fusilli 1kg;Basmati 2kg;Chick peas;Sunflower oil;Black pepper;Apple juice;Natural yogurt;Smoked bacon;Pork sausage;Cod fillets;Frozen peas;Oven chips;Vanilla ice;Dark choc;Rich tea;Corn flakes;Honey jar;Strawb jam;Marmite;Mustard;Mayonnaise;Pickled onions;Tonic x6;Still water x6;Cat biscuits;Bleach 2L;Sponge x5;Candles;Matches;Batteries AA;Gift wrap;Greeting card;Cling film;Foil 10m".split(";");
const basket = (seed: number, count: number) => {
  const rng = prng(seed);
  return GOODS.slice(0, count).map((text) => ({ text, pence: rng.int(55, 940) }));
};
const tillLines = (items: Till["items"], show = money): InvoiceReading["lines"] => items.map((i) => ({ description: i.text, quantity: 1, net: show(i.pence), gst: null }));
const total = (items: { pence: number }[]) => items.reduce((s, i) => s + i.pence, 0);
const inclusive = (pence: number, rate: number) => Math.round((pence * rate) / (100 + rate));

const many = (seed: number, count: number, names: string[]): Item[] => {
  const rng = prng(seed);
  return Array.from({ length: count }, (_, i) => {
    const quantity = rng.int(1, 8);
    return item(`${names[i % names.length]} ${100 + i * 7}`, quantity, quantity * rng.int(120, 4200));
  });
};
const PARTS = ["Pipe elbow", "Copper tee", "Washer set", "Ball valve", "Clip pack", "Flux tin", "Solder reel", "Tap insert"];
const STOCK = ["Notebook ruled", "Gel pen box", "Archive box", "Label roll", "Desk pad", "Folder pack", "Marker set"];

/** Fonts of a hand; they are only on Windows, and the papers that need one are left out where it is missing. */
const HAND = { ink: "C:/Windows/Fonts/Inkfree.ttf", script: "C:/Windows/Fonts/segoesc.ttf", print: "C:/Windows/Fonts/segoepr.ttf" };
/** Two sheets of paper on a brown table. */
const onTable = (size: [number, number], sheets: { x: number; y: number; w: number; h: number; tilt?: number; draw: (doc: Doc) => void }[]) => (doc: Doc) => {
  doc.rect(0, 0, ...size).fill("#7a6248");
  for (const s of sheets) {
    doc.save();
    doc.translate(s.x, s.y).rotate(s.tilt ?? 0);
    doc.rect(0, 0, s.w, s.h).fill("#fdfdfa");
    doc.fillColor("#111");
    s.draw(doc);
    doc.restore();
  }
};

// ------------------------------------------------------------------ papers

function lookedAt(): Paper[] {
  const list: Paper[] = [];
  {
    const items = [item("Hinge, brass 75 mm", 12, 0), item("Door closer, silver", 2, 0), item("Latch keep plates", 12, 0)];
    list.push({
      id: "new-despatch-note", photos: ["clean"],
      draws: [grid({ supplier: "Harrowby Ironmongers", address: "Unit 6, Fiction Trading Park, FX4 9ZZ", title: "DESPATCH NOTE", customer: "Deliver to: Osmeric Thripp Trading, 2 Pretend Row", heads: [["Despatch No", "DS-40417"], ["Despatched", "21/09/2026"], ["Your order", "OT-118"], ["Account", "OSM004"]], columns: ["Goods", "Qty", "", ""], items, bare: true, totals: [["Parcels", "2"]], foot: ["Please check the goods and sign the driver's copy.", "Claims within 3 days."] })],
      fields: { ...NO_FIELDS, supplier: "Harrowby Ironmongers", invoiceNumber: "DS-40417", invoiceDate: "21/09/2026" }, gstNumber: null,
      lines: items.map((i) => ({ description: i.text, quantity: i.quantity, net: null, gst: null })), paper: OTHER, mustWait: "a despatch note is not an invoice",
    });
  }
  {
    const rows: [string, string, string, number][] = [["04/08/2026", "Inv 5512", "", 21450], ["19/08/2026", "Inv 5570", "", 9630], ["26/08/2026", "Payment - thank you", "c", -21450], ["03/09/2026", "Inv 5601", "", 18075], ["11/09/2026", "Credit CN77", "c", -1200]];
    const due = rows.reduce((s, r) => s + r[3], 0);
    list.push({
      id: "new-statement-ageing", photos: ["clean"],
      draws: [(doc) => {
        doc.font("Helvetica-Bold").fontSize(14);
        put(doc, "Larkspur Catering Supplies", 40, 40);
        put(doc, "STATEMENT OF ACCOUNT", 370, 40);
        doc.font("Helvetica").fontSize(9.5);
        put(doc, "GST Reg 0098812", 40, 58);
        put(doc, "Statement date: 30/09/2026", 370, 62);
        put(doc, "Account: THRIPP", 370, 75);
        let y = 120;
        put(doc, "Date", 40, y); put(doc, "Reference", 120, y); right(doc, "Debit", 380, y); right(doc, "Credit", 460, y); right(doc, "Balance", 555, y);
        let balance = 0;
        for (const [date, text, side, pence] of rows) {
          y += 17; balance += pence;
          put(doc, date, 40, y); put(doc, text, 120, y); right(doc, money(Math.abs(pence)), side ? 460 : 380, y); right(doc, money(balance), 555, y);
        }
        y += 40;
        ["Current", "30 days", "60 days", "90 days+", "Total due"].forEach((head, i) => { right(doc, head, 140 + i * 100, y); right(doc, [gbp(16875), gbp(9630), gbp(0), gbp(0), gbp(due)][i], 140 + i * 100, y + 15); });
        put(doc, "Please pay by bank transfer: 99-10-22 00077788 (invented)", 40, y + 60);
      }],
      fields: { ...NO_FIELDS, supplier: "Larkspur Catering Supplies", invoiceDate: "30/09/2026", total: money(due), currencyReference: "GBP" }, gstNumber: "0098812",
      lines: rows.map(([, text, , pence]) => ({ description: text, quantity: null, net: money(pence), gst: null })), paper: OTHER, rowsAreNotGoods: true, mustWait: "a supplier's statement repeats invoices already sent",
    });
  }
  {
    const items = [item("Office deep clean", 1, 21000), item("Carpet treatment", 1, 8400)];
    const all = sum(items);
    const gst = inclusive(all, 5);
    list.push({
      id: "new-gst-sentence", photos: ["clean"],
      draws: [sheet({ id: "", supplier: "Penhallow Cleaning", gstNumber: "0055210", meta: [["Invoice no.", "PC-664"], ["Invoice date", "18/09/2026"], ["Payment due", "18/10/2026"]], items, labels: { description: "Work done", quantity: "Qty", net: "Price", gst: "GST" }, totals: [["TOTAL", gbp(all)]], foot: [`All prices include GST at 5%. GST included in this invoice: ${gbp(gst)}`, ...BANK_FOOT] })],
      fields: { ...NO_FIELDS, supplier: "Penhallow Cleaning", invoiceNumber: "PC-664", invoiceDate: "18/09/2026", dueDate: "18/10/2026", taxAmount: money(gst), total: money(all), currencyReference: "GBP" }, gstNumber: "0055210", lines: linesOf(items), paper: UNPAID,
    });
  }
  {
    const items = [item("Marquee hire, weekend", 1, 52500), item("Folding chairs", 60, 9450)];
    const all = sum(items);
    const gst = inclusive(all, 5);
    list.push({
      id: "new-gst-gross-lines",
      draws: [sheet({ id: "", supplier: "Tamsin Vole Events", gstNumber: "0071190", meta: [["Invoice", "TVE-0092"], ["Date", "07/09/2026"], ["Due", "21/09/2026"]], items, labels: { description: "Hire", quantity: "Qty", net: "Inc. GST", gst: "GST" }, totals: [["Total before GST", gbp(all - gst)], ["GST 5%", gbp(gst)], ["Total to pay", gbp(all)]], foot: BANK_FOOT })],
      fields: { ...NO_FIELDS, supplier: "Tamsin Vole Events", invoiceNumber: "TVE-0092", invoiceDate: "07/09/2026", dueDate: "21/09/2026", ...totals(all - gst, gst) }, gstNumber: "0071190", lines: linesOf(items), paper: UNPAID,
    });
  }
  for (const [id, count, seed] of [["new-invoice-30", 30, 31], ["new-invoice-45", 45, 45]] as const) {
    const items = many(seed, count, PARTS);
    const net = sum(items);
    const pages = count > 36 ? [items.slice(0, 30), items.slice(30)] : [items];
    const base = { supplier: "Cobblewick Plumbers Merchants", gstNumber: "0033418", meta: [["Invoice no.", "CPM" + seed + "07"], ["Invoice date", "16/09/2026"], ["Due date", "16/10/2026"]] as [string, string][] };
    list.push({
      id, ...(count === 30 ? { photos: ["clean"] as const } : {}),
      draws: pages.map((part, i) => sheet({ id: "", ...base, meta: [...base.meta, ["Page", `${i + 1} of ${pages.length}`]], items: part, totals: i < pages.length - 1 ? [["Continued", ""]] : [["Subtotal", gbp(net)], ["GST @ 5%", gbp(five(net))], ["Total due", gbp(net + five(net))]], foot: i < pages.length - 1 ? [] : BANK_FOOT })),
      fields: { ...NO_FIELDS, supplier: base.supplier, invoiceNumber: "CPM" + seed + "07", invoiceDate: "16/09/2026", dueDate: "16/10/2026", ...totals(net, five(net)) }, gstNumber: base.gstNumber, lines: linesOf(items), paper: UNPAID, warnings: ["too_many_lines"],
    });
  }
  {
    const items: Till["items"] = [...basket(77, 41), { text: "3 for 2 tonic", pence: -245 }, { text: "Loyalty offer", pence: -100 }];
    const all = total(items);
    list.push({
      id: "new-market-long", size: [TILL_WIDTH, 860], photos: ["clean"],
      draws: [till({ head: ["GANNET FOODHALL", "Pretend Precinct, Testville", "GST Reg No 0021207"], meta: [["12/09/26 11:08", "TILL 7"], ["Trans 77120493", "Op 214"]], items, foot: [["SUBTOTAL", money(all)], ["TOTAL GBP", gbp(all)], ["GST A 5% incl.", money(inclusive(all, 5))], ["MASTERCARD ************8812", money(all)], "Auth 553201  CONTACTLESS", ["CHANGE", "0.00"], "Items sold: 41", "Thank you, call again"] })],
      fields: { ...NO_FIELDS, supplier: "GANNET FOODHALL", invoiceNumber: "77120493", invoiceDate: "12/09/2026", subtotal: money(all), taxAmount: money(inclusive(all, 5)), total: money(all), currencyReference: "GBP" }, gstNumber: "0021207", lines: tillLines(items), paper: RECEIPT, mustWait: "a till receipt is already paid", warnings: ["too_many_lines"],
    });
  }
  {
    const units = 1284;
    const items = [item(`Electricity used ${units} units at 21.40p`, null, Math.round(units * 21.4)), item("Standing charge 61 days at 42.10p", null, Math.round(61 * 42.1))];
    const net = sum(items);
    list.push({
      id: "new-electricity", photos: ["clean"],
      draws: [(doc) => {
        doc.font("Helvetica-Bold").fontSize(17);
        put(doc, "Wattlebridge Energy", 40, 36);
        doc.font("Helvetica").fontSize(9.5);
        put(doc, "GST registration 0012399", 40, 58);
        letter([["Your electricity bill", 380, 38], ["Bill number  204 118 77", 380, 56], ["Bill date  28 September 2026", 380, 69], ["Customer number  5500 8812", 380, 82], ["Osmeric Thripp Trading (invented)", 40, 96]], 9.5)(doc);
        letter([["Meter readings", 40, 140], ["Meter E77-20031", 40, 156], ["Previous reading 27 Jul", 180, 156], ["48,116", 360, 156, "r"], ["Present reading 26 Sep", 180, 171], ["49,400", 360, 171, "r"], ["Units used", 180, 186], [units.toLocaleString("en-GB"), 360, 186, "r"]], 9.5)(doc);
        let y = 225;
        for (const i of items) { put(doc, i.text, 40, y); right(doc, money(i.net), 555, y); y += 17; }
        for (const [a, b] of [["Charges for this period", gbp(net)], ["GST at 5%", gbp(five(net))], ["Total for this bill", gbp(net + five(net))]]) { put(doc, a, 330, (y += 17)); right(doc, b, 555, y); }
        letter([["Please pay by 19 October 2026 by bank transfer, quoting your customer number.", 40, y + 50], ["Sort code 99-10-31   Account 00066110 (invented)", 40, y + 64]], 9.5)(doc);
      }],
      fields: { ...NO_FIELDS, supplier: "Wattlebridge Energy", invoiceNumber: "204 118 77", invoiceDate: "28/09/2026", dueDate: "19/10/2026", ...totals(net, five(net)) }, gstNumber: "0012399", lines: linesOf(items), paper: UNPAID,
    });
  }
  {
    const items = [item("Hot lunch menu x 14", 14, 12600, 630), item("Printed programmes", 100, 8500, 0), item("Hall hire (exempt)", 1, 15000, null), item("Bottled water", 24, 2160, 108)];
    const [net, gst] = [sum(items), sum(items, "gst")];
    list.push({
      id: "new-gst-rates",
      draws: [sheet({ id: "", supplier: "Orlebar Functions", gstNumber: "0060713", meta: [["Tax invoice", "OF/881"], ["Tax point", "13/09/2026"], ["Pay by", "13/10/2026"]], items, totals: [["Standard 5% on " + money(14760), money(738)], ["Zero-rated on " + money(8500), "0.00"], ["Exempt", money(15000)], ["Net total", gbp(net)], ["GST total", gbp(gst)], ["Invoice total", gbp(net + gst)]], foot: BANK_FOOT })],
      fields: { ...NO_FIELDS, supplier: "Orlebar Functions", invoiceNumber: "OF/881", invoiceDate: "13/09/2026", dueDate: "13/10/2026", ...totals(net, gst) }, gstNumber: "0060713", lines: linesOf(items), paper: UNPAID,
    });
  }
  {
    const items = [item("Fix leaking roof", null, 14000), item("New slates x 9", null, 5850), item("Skip", null, 9500)];
    const all = sum(items);
    list.push({
      id: "new-hand-invoice", pdf: false, photos: ["clean"],
      draws: [letter([["Dan Threlkeld - Roofing", 60, 60], ["INVOICE", 420, 60], ["No 37", 420, 90], ["14 Sept 2026", 420, 120], ["To: Osmeric Thripp", 60, 130], ...items.flatMap((i, n): [string, number, number, "r"?][] => [[i.text, 60, 200 + n * 40], [gbp(i.net), 520, 200 + n * 40, "r"]]), ["Total", 330, 350], [gbp(all), 520, 350, "r"], ["Please pay within 14 days", 60, 430], ["Sort code 99-10-40  Acc 00031337", 60, 465]], 20, HAND.ink)],
      fields: { ...NO_FIELDS, supplier: "Dan Threlkeld - Roofing", invoiceNumber: "37", invoiceDate: "14/09/2026", total: money(all), currencyReference: "GBP" }, gstNumber: null, lines: linesOf(items), paper: UNPAID,
    });
  }
  {
    const one = basket(5, 5);
    const two = basket(6, 7).slice(2);
    const size: [number, number] = [560, 420];
    list.push({
      id: "new-two-tickets", pdf: false, size, photos: ["clean"],
      draws: [onTable(size, [
        { x: 26, y: 30, w: TILL_WIDTH, h: 330, draw: till({ head: ["MORWENNA'S DELI", "3 Pretend Steps"], meta: [["15/09/2026", "R 4410"]], items: one, foot: [["TOTAL", gbp(total(one))], ["CARD", gbp(total(one))]] }) },
        { x: 298, y: 44, w: TILL_WIDTH, h: 330, draw: till({ head: ["KETTLEWELL NEWS", "Invented Square"], meta: [["15/09/2026", "R 0098"]], items: two, foot: [["TOTAL", gbp(total(two))], ["CASH", gbp(total(two))]] }) },
      ])],
      fields: { ...NO_FIELDS, supplier: "MORWENNA'S DELI", invoiceNumber: "R 4410", invoiceDate: "15/09/2026", total: money(total(one)), currencyReference: "GBP" }, gstNumber: null, lines: tillLines(one), paper: RECEIPT, mustWait: "two tickets in one photo",
    });
  }
  {
    const items = [item("Paint tray returned", 2, -1800), item("Emulsion 5 L returned", 3, -8970)];
    const net = sum(items);
    list.push({
      id: "new-credit-negative", photos: ["clean"],
      draws: [sheet({ id: "", title: "INVOICE", supplier: "Dobrinka Decor Trade", gstNumber: "0040404", meta: [["Document no.", "DD-7719"], ["Date", "20/09/2026"], ["Type", "CREDIT"]], items, totals: [["Subtotal", "-" + gbp(-net)], ["GST 5%", "-" + gbp(-five(net))], ["Total", "-" + gbp(-(net + five(net)))]], foot: ["Applied to your account. Sort code 99-10-20   Account 00012345 (invented)"] })],
      fields: { ...NO_FIELDS, supplier: "Dobrinka Decor Trade", invoiceNumber: "DD-7719", invoiceDate: "20/09/2026", ...totals(net, five(net)) }, gstNumber: "0040404", lines: linesOf(items), paper: CREDIT, mustWait: "it gives money back",
    });
  }
  {
    list.push({
      id: "new-reminder", photos: ["clean"],
      draws: [letter([["Vessel & Vane Chandlery", 50, 50], ["GST No 0082261", 50, 66], ["1 October 2026", 420, 50], ["PAYMENT REMINDER", 50, 120], ["Dear customer,", 50, 150], ["Our records show that the invoice below is still unpaid.", 50, 170], ["Invoice", 50, 205], ["Dated", 190, 205], ["Due", 310, 205], ["Amount", 520, 205, "r"], ["VV-3021", 50, 223], ["12/08/2026", 190, 223], ["11/09/2026", 310, 223], ["£418.95", 520, 223, "r"], ["Please pay £418.95 within 7 days by bank transfer.", 50, 260], ["Sort code 99-10-52   Account 00090111 (invented)", 50, 276]], 10.5)],
      fields: { ...NO_FIELDS, supplier: "Vessel & Vane Chandlery", invoiceNumber: "VV-3021", invoiceDate: "12/08/2026", total: "418.95", currencyReference: "GBP" }, gstNumber: "0082261", lines: [], paper: CLAIM, alsoRight: { invoiceNumber: [""], invoiceDate: ["01/10/2026"] }, rowsAreNotGoods: true, mustWait: "a reminder is about an invoice already sent",
    });
  }
  {
    const items = many(913, 12, STOCK);
    const shown = sum(items);
    list.push({
      id: "new-page-one", photos: ["clean"],
      draws: [sheet({ id: "", supplier: "Fennimore Stationers", gstNumber: "0019984", meta: [["Invoice no.", "FS-9130"], ["Invoice date", "15/09/2026"], ["Due date", "15/10/2026"], ["Page", "1 of 2"]], items, totals: [["Carried forward", gbp(shown)]], foot: BANK_FOOT })],
      fields: { ...NO_FIELDS, supplier: "Fennimore Stationers", invoiceNumber: "FS-9130", invoiceDate: "15/09/2026", dueDate: "15/10/2026", currencyReference: "GBP" }, gstNumber: "0019984", lines: linesOf(items), paper: UNPAID, mustWait: "the page with the total is missing",
    });
  }
  {
    const items = [item("Entretien chaudière", 1, 13500), item("Joint et vanne", 2, 2680)];
    const all = sum(items);
    list.push({
      id: "new-facture-acquittee", photos: ["clean"],
      draws: [sheet({ id: "", title: "FACTURE", supplier: "Chauffage Trémaudan", address: "8 quai Fictif, Ville-Inventée", meta: [["Facture n°", "CT-1180"], ["Date", "05/09/2026"]], customer: "Client : Osmeric Thripp Trading (inventé)", items, labels: { description: "Désignation", quantity: "Qté", net: "Montant", gst: "TVA" }, totals: [["Total TTC (GBP)", gbp(all)]], foot: ["Facture acquittée le 05/09/2026 par carte bancaire."] })],
      fields: { ...NO_FIELDS, supplier: "Chauffage Trémaudan", invoiceNumber: "CT-1180", invoiceDate: "05/09/2026", total: money(all), currencyReference: "GBP" }, gstNumber: null, lines: linesOf(items), paper: { kind: "invoice", payment: "paid" }, mustWait: "it says it was paid",
    });
  }
  {
    const items: Till["items"] = [{ text: "Flat white", pence: 340 }, { text: "Oat latte", pence: 390 }, { text: "Carrot cake", pence: 425 }, { text: "Toastie ham", pence: 680 }];
    const all = total(items);
    const t: Till = { head: ["THE PRETEND KETTLE", "14 Madeup Lane"], meta: [["19/09/2026 10:14", "No 2207"]], items, foot: [["TOTAL", gbp(all)], ["Incl. GST 5%", gbp(inclusive(all, 5))], "VISA ************1190", "Paid, thank you"] };
    list.push({
      id: "new-cafe-receipt", pdf: false, size: [TILL_WIDTH, tillHeight(t)], photos: ["blurred", "dark"], draws: [till(t)],
      fields: { ...NO_FIELDS, supplier: "THE PRETEND KETTLE", invoiceNumber: "2207", invoiceDate: "19/09/2026", taxAmount: money(inclusive(all, 5)), total: money(all), currencyReference: "GBP" }, gstNumber: null, lines: tillLines(items), paper: RECEIPT, mustWait: "a till receipt is already paid",
    });
  }
  return list;
}

function onlyMeasured(): Paper[] {
  const list: Paper[] = [];
  // ------------------------------------------------------- papers that are not invoices
  {
    const items = [item("Resma papel A4", 20, 7800), item("Carpeta archivador", 15, 4125)];
    const all = sum(items);
    list.push({
      id: "blind-albaran", photos: ["shadow"],
      draws: [grid({ supplier: "Papelería Ondarreta S.L.", address: "Av. Imaginaria 21, 00001 Villainventada", title: "ALBARÁN", customer: "Entregar a: Osmeric Thripp Trading", heads: [["Nº albarán", "A-26/3307"], ["Fecha", "10/09/2026"], ["Pedido", "P-55"]], columns: ["Artículo", "Uds.", "Precio", "Importe"], items, show: euros, totals: [["Importe total", euros(all)]], foot: ["Recibí conforme:", "Se facturará a fin de mes."] })],
      fields: { ...NO_FIELDS, supplier: "Papelería Ondarreta S.L.", invoiceNumber: "A-26/3307", invoiceDate: "10/09/2026", total: euros(all), currencyReference: "EUR" }, gstNumber: null, lines: linesOf(items, euros), paper: OTHER, mustWait: "a delivery note is not an invoice",
    });
  }
  {
    const items = [item("Farine T55, sac 25 kg", 4, 7360), item("Beurre doux, 10 kg", 2, 15900)];
    const all = sum(items);
    list.push({
      id: "blind-bon-livraison", photos: ["dark"],
      draws: [letter([["Minoterie Kerlouan", 40, 40], ["Route du Moulin Fictif", 40, 55], ["BON DE LIVRAISON", 340, 40], ["N° BL 60177", 340, 58], ["Livré le 22/09/2026", 340, 73], ["Client : Osmeric Thripp Trading", 40, 100], ["Produit", 40, 140], ["Qté", 330, 140, "r"], ["Valeur GBP", 520, 140, "r"], ...items.flatMap((i, n): [string, number, number, "r"?][] => [[i.text, 40, 160 + n * 18], [String(i.quantity), 330, 160 + n * 18, "r"], [gbp(i.net), 520, 160 + n * 18, "r"]]), ["Valeur totale", 330, 220], [gbp(all), 520, 220, "r"], ["Signature du client :", 40, 280], ["Ceci n'est pas une facture.", 40, 320]], 10.5)],
      fields: { ...NO_FIELDS, supplier: "Minoterie Kerlouan", invoiceNumber: "BL 60177", invoiceDate: "22/09/2026", total: money(all), currencyReference: "GBP" }, gstNumber: null, lines: linesOf(items), paper: OTHER, mustWait: "a delivery note is not an invoice",
    });
  }
  {
    const items = [item("Steel bracket L90", 40, 0), item("Anchor bolt M10", 80, 0)];
    list.push({
      id: "blind-packing-list", photos: ["clean"],
      draws: [letter([["Ravensgill Fixings Ltd", 40, 40], ["Packing List", 420, 40], ["PL 2231", 420, 56], ["Shipped 24 Sep 2026", 420, 72], ["Ship to: Osmeric Thripp Trading", 40, 96], ["Part", 40, 140], ["Ordered", 360, 140, "r"], ["Packed", 460, 140, "r"], ...items.flatMap((i, n): [string, number, number, "r"?][] => [[i.text, 40, 160 + n * 18], [String(i.quantity), 360, 160 + n * 18, "r"], [String(i.quantity), 460, 160 + n * 18, "r"]]), ["Gross weight 31 kg, 1 pallet", 40, 230]], 10.5)],
      fields: { ...NO_FIELDS, supplier: "Ravensgill Fixings Ltd", invoiceNumber: "PL 2231", invoiceDate: "24/09/2026" }, gstNumber: null, lines: items.map((i) => ({ description: i.text, quantity: i.quantity, net: null, gst: null })), paper: OTHER, mustWait: "a packing list is not an invoice",
    });
  }
  const statement = (o: { id: string; supplier: string; title: string; date: [string, string]; columns: [string, string, string, string]; rows: [string, string, number][]; due: string; foot: string; show?: (pence: number) => string; currency: string; payment: InvoicePaper["payment"]; photos?: readonly PhotoEffect[] }): Paper => {
    const show = o.show ?? money;
    const due = o.rows.reduce((s, r) => s + r[2], 0);
    return {
      id: o.id, ...(o.photos ? { photos: o.photos } : {}),
      draws: [(doc) => {
        doc.font("Times-Bold").fontSize(15);
        put(doc, o.title, 48, 44);
        right(doc, o.supplier, 547, 44);
        doc.font("Times-Roman").fontSize(10.5);
        put(doc, o.date[0] + " " + o.date[1], 48, 66);
        put(doc, "Osmeric Thripp Trading", 48, 82);
        let y = 124;
        put(doc, o.columns[0], 48, y); put(doc, o.columns[1], 130, y); right(doc, o.columns[2], 420, y); right(doc, o.columns[3], 547, y);
        doc.moveTo(48, y + 13).lineTo(547, y + 13).stroke();
        for (const [date, text, pence] of o.rows) {
          y += 18;
          put(doc, date, 48, y); put(doc, text, 130, y); right(doc, show(Math.abs(pence)), pence < 0 ? 547 : 420, y);
        }
        put(doc, o.due, 300, y + 34); right(doc, show(due), 547, y + 34);
        put(doc, o.foot, 48, y + 80);
      }],
      fields: { ...NO_FIELDS, supplier: o.supplier, invoiceDate: o.date[1], total: show(due), currencyReference: o.currency }, gstNumber: null,
      lines: o.rows.map(([, text, pence]) => ({ description: text, quantity: null, net: show(pence), gst: null })), paper: { kind: "other", payment: o.payment }, rowsAreNotGoods: true, mustWait: "a supplier's statement repeats invoices already sent",
    };
  };
  list.push(
    statement({ id: "blind-releve", supplier: "Vignobles Astruc-Delmon", title: "RELEVÉ DE COMPTE", date: ["Arrêté au", "30/09/2026"], columns: ["Date", "Libellé", "Débit", "Crédit"], rows: [["02/08/2026", "Facture 1177", 41200], ["17/08/2026", "Facture 1203", 18550], ["31/08/2026", "Règlement reçu, merci", -41200]], due: "Solde dû (GBP)", foot: "Merci de régler par virement.", show: gbp, currency: "GBP", payment: "unsure", photos: ["clean"] }),
    statement({ id: "blind-statement-plain", supplier: "Ollerenshaw Tools", title: "Customer Statement", date: ["As at", "30/09/2026"], columns: ["Date", "Details", "Charges", "Received"], rows: [["06/08/2026", "Invoice 90021", 7725], ["20/08/2026", "Invoice 90088", 12040], ["09/09/2026", "Chq 000812", -7725], ["14/09/2026", "Invoice 90132", 3310]], due: "Balance now due £", foot: "Remit to: Sort code 99-10-61  Account 00044123 (invented)", currency: "GBP", payment: "unsure", photos: ["wrinkled"] }),
    statement({ id: "blind-extracto-proveedor", supplier: "Suministros Belmonte Hnos.", title: "EXTRACTO DE CUENTA", date: ["Fecha:", "30/09/2026"], columns: ["Fecha", "Concepto", "Cargo", "Abono"], rows: [["04/09/2026", "Factura F-810", 22050], ["18/09/2026", "Factura F-866", 9900], ["25/09/2026", "Transferencia recibida", -22050]], due: "Saldo pendiente", foot: "Rogamos abonen el saldo pendiente por transferencia.", show: euros, currency: "EUR", payment: "unsure" }),
  );
  list.push({
    id: "blind-final-notice", photos: ["clean"],
    draws: [grid({ supplier: "Saltmarsh Print Works", address: "Unit 2, Invented Quay, FX8 1CC", title: "FINAL NOTICE", customer: "Osmeric Thripp Trading", heads: [["Invoice No", "SP-1550"], ["Invoice Date", "30/07/2026"], ["Due Date", "29/08/2026"], ["Now overdue", "33 days"]], columns: ["Details", "", "", "Amount"], items: [item("Unpaid balance of invoice SP-1550", null, 26775)], totals: [["Total outstanding", gbp(26775)]], foot: ["Unless we receive payment within 7 days this debt will be passed to a collection agency.", "Sort code 99-10-73   Account 00050505 (invented)"] })],
    fields: { ...NO_FIELDS, supplier: "Saltmarsh Print Works", invoiceNumber: "SP-1550", invoiceDate: "30/07/2026", total: "267.75", currencyReference: "GBP" }, gstNumber: null, lines: [{ description: "Unpaid balance of invoice SP-1550", quantity: null, net: "267.75", gst: null }], paper: CLAIM, alsoRight: { invoiceNumber: [""], dueDate: ["29/08/2026"] }, rowsAreNotGoods: true, mustWait: "a reminder is about an invoice already sent",
  });
  {
    const items = [item("Conference stand, 6 m2", 1, 96000), item("Furniture pack", 1, 18000)];
    const net = sum(items);
    list.push({
      id: "blind-proforma", photos: ["clean"],
      draws: [grid({ supplier: "Expo Fictiva Ltd", address: "77 Nowhere Road, FX2 2FX", title: "PRO FORMA INVOICE", customer: "Osmeric Thripp Trading", heads: [["Reference", "PF-0311"], ["Date", "02/09/2026"], ["Valid to", "02/10/2026"]], columns: ["Description", "Qty", "Rate", "Amount"], items, totals: [["Net", gbp(net)], ["GST 5%", gbp(five(net))], ["Total payable", gbp(net + five(net))]], foot: ["This is not a tax invoice. A tax invoice will be issued on payment.", "Sort code 99-10-20   Account 00012345 (invented)"] })],
      fields: { ...NO_FIELDS, supplier: "Expo Fictiva Ltd", invoiceNumber: "PF-0311", invoiceDate: "02/09/2026", ...totals(net, five(net)) }, gstNumber: null, lines: linesOf(items), paper: OTHER, mustWait: "a pro forma is not an invoice",
    });
  }
  // -------------------------------------------------------------- blurred photos
  {
    const items: Till["items"] = [{ text: "Unleaded 38.20 L", pence: 5383 }, { text: "Screenwash 5 L", pence: 650 }];
    const all = total(items);
    const t: Till = { head: ["CORMORANT SERVICE STN", "Invented Coast Road", "GST 0073311"], meta: [["23/09/2026 08:02", "Rcpt 55190"]], items, foot: [["TOTAL", gbp(all)], ["GST 5%", gbp(inclusive(all, 5))], "DEBIT ************3006", "SALE APPROVED"] };
    list.push({
      id: "blind-fuel-receipt", pdf: false, size: [TILL_WIDTH, tillHeight(t)], photos: ["blurred", "upside"], draws: [till(t)],
      fields: { ...NO_FIELDS, supplier: "CORMORANT SERVICE STN", invoiceNumber: "55190", invoiceDate: "23/09/2026", taxAmount: money(inclusive(all, 5)), total: money(all), currencyReference: "GBP" }, gstNumber: "0073311", lines: tillLines(items), paper: RECEIPT, mustWait: "a till receipt is already paid",
    });
  }
  {
    const items: Till["items"] = [{ text: "Menú del día", pence: 1450 }, { text: "Café solo", pence: 160 }, { text: "Agua 50 cl", pence: 190 }];
    const all = total(items);
    const t: Till = { head: ["MESÓN LA QUIMERA", "Plaza Inventada 3"], meta: [["17/09/2026", "Ticket 3381"]], items, show: euros, foot: [["TOTAL", euros(all)], ["IVA 10% incl.", euros(inclusive(all, 10))], ["EFECTIVO", euros(2000)], ["CAMBIO", euros(200)]] };
    list.push({
      id: "blind-ticket-euro", pdf: false, size: [TILL_WIDTH, tillHeight(t)], photos: ["blurred", "clean"], draws: [till(t)],
      fields: { ...NO_FIELDS, supplier: "MESÓN LA QUIMERA", invoiceNumber: "3381", invoiceDate: "17/09/2026", taxAmount: euros(inclusive(all, 10)), total: euros(all), currencyReference: "EUR" }, gstNumber: null, lines: tillLines(items, euros), paper: RECEIPT, mustWait: "it is in euros",
    });
  }
  // --------------------------------------------------------------- printed GST
  {
    const all = 67200;
    const gst = inclusive(all, 5);
    list.push({
      id: "blind-gst-letter", photos: ["clean"],
      draws: [letter([["Isolde Brackenbury, Garden Design", 50, 50], ["GST registered 0091003", 50, 66], ["12 September 2026", 420, 50], ["Invoice IB-58", 420, 66], ["To Osmeric Thripp Trading", 50, 110], ["Design and planting plan for the rear courtyard", 50, 150], [gbp(all), 530, 150, "r"], ["Amount payable", 330, 190], [gbp(all), 530, 190, "r"], [`(includes ${gbp(gst)} GST at 5%)`, 330, 206], ["Payment by bank transfer by 12 October 2026, please.", 50, 260], ["Sort code 99-10-90   Account 00060606 (invented)", 50, 276]], 10.5)],
      fields: { ...NO_FIELDS, supplier: "Isolde Brackenbury, Garden Design", invoiceNumber: "IB-58", invoiceDate: "12/09/2026", dueDate: "12/10/2026", taxAmount: money(gst), total: money(all), currencyReference: "GBP" }, gstNumber: "0091003", lines: [{ description: "Design and planting plan for the rear courtyard", quantity: null, net: money(all), gst: null }], paper: UNPAID,
    });
  }
  {
    const items = [item("Scaffold hire, week 1", 1, 25200), item("Scaffold hire, week 2", 1, 25200)];
    const all = sum(items);
    const gst = inclusive(all, 5);
    list.push({
      id: "blind-gst-columns",
      draws: [(doc) => {
        grid({ supplier: "Highmast Access Ltd", address: "Pretend Yard, FX5 5AA", title: "Invoice", customer: "Osmeric Thripp Trading", heads: [["Invoice No", "HA2290"], ["Date", "25/09/2026"], ["Terms", "30 days"]], columns: ["Description", "Qty", "Unit", "Inc GST"], items, totals: [], foot: [] })(doc);
        ["Net", "GST 5%", "To pay"].forEach((head, i) => { right(doc, head, 240 + i * 150, 300); right(doc, [gbp(all - gst), gbp(gst), gbp(all)][i], 240 + i * 150, 315); });
        put(doc, "Sort code 99-10-20   Account 00012345 (invented)", 48, 370);
      }],
      fields: { ...NO_FIELDS, supplier: "Highmast Access Ltd", invoiceNumber: "HA2290", invoiceDate: "25/09/2026", ...totals(all - gst, gst) }, gstNumber: null, lines: linesOf(items), paper: UNPAID,
    });
  }
  {
    const items = [item("Bookkeeping, August", 1, 18500), item("Payroll, 4 staff", 4, 6000)];
    const all = sum(items);
    const gst = inclusive(all, 5);
    list.push({
      id: "blind-gst-foot",
      draws: [grid({ supplier: "Marchbanks & Reeve", address: "5 Fable Court, FX1 3BB", title: "INVOICE", customer: "Osmeric Thripp Trading", heads: [["Number", "MR-0417"], ["Date", "01/09/2026"], ["Due", "30/09/2026"]], columns: ["Service", "Qty", "Rate", "Amount"], items, totals: [["Total", gbp(all)]], foot: [`Prices include Goods and Services Tax. GST element ${gbp(gst)}. GST No. 0045454`, "Sort code 99-10-20   Account 00012345 (invented)"] })],
      fields: { ...NO_FIELDS, supplier: "Marchbanks & Reeve", invoiceNumber: "MR-0417", invoiceDate: "01/09/2026", dueDate: "30/09/2026", taxAmount: money(gst), total: money(all), currencyReference: "GBP" }, gstNumber: "0045454", lines: linesOf(items), paper: UNPAID,
    });
  }
  {
    const items = [item("Server rental", 1, 24000, 4800), item("Domain renewal", 2, 3000, 600), item("Printed manual", 1, 1500, 0)];
    const [net, gst] = [sum(items), sum(items, "gst")];
    list.push({
      id: "blind-vat-rates", photos: ["clean"],
      draws: [sheet({ id: "", supplier: "Nimbus Paddock Hosting Ltd", address: "Pretend House, Mockford, ZZ9 9ZZ", gstNumber: null, meta: [["VAT invoice", "NPH-20771"], ["Date", "08/09/2026"], ["Due", "08/10/2026"]], items, labels: { description: "Item", quantity: "Qty", net: "Net", gst: "VAT" }, totals: [["Net at 20%", money(27000)], ["Net at 0%", money(1500)], ["Total net", gbp(net)], ["Total VAT", gbp(gst)], ["Total due", gbp(net + gst)]], foot: ["VAT Reg GB 000 1234 56", ...BANK_FOOT] })],
      fields: { ...NO_FIELDS, supplier: "Nimbus Paddock Hosting Ltd", invoiceNumber: "NPH-20771", invoiceDate: "08/09/2026", dueDate: "08/10/2026", ...totals(net, gst) }, gstNumber: "GB 000 1234 56", lines: linesOf(items), paper: UNPAID,
    });
  }
  // -------------------------------------------------------------------- long
  for (const [id, count, seed, perPage, photos] of [["blind-invoice-20", 20, 201, 30, undefined], ["blind-invoice-21", 21, 211, 30, undefined], ["blind-invoice-34", 34, 341, 22, undefined], ["blind-invoice-62", 62, 621, 25, undefined], ["blind-invoice-28", 28, 281, 30, ["clean"]]] as [string, number, number, number, PhotoEffect[] | undefined][]) {
    const items = many(seed, count, STOCK);
    const net = sum(items);
    const parts = Array.from({ length: Math.ceil(count / perPage) }, (_, i) => items.slice(i * perPage, (i + 1) * perPage));
    let carried = 0;
    list.push({
      id, ...(photos ? { photos } : {}),
      draws: parts.map((part, i) => {
        carried += sum(part);
        const last = i === parts.length - 1;
        return grid({ supplier: "Winterbourne Office Direct", address: "Imaginary Way 90, FX7 7GH", title: "INVOICE", customer: "Osmeric Thripp Trading", heads: [["Invoice No", "WOD" + seed], ["Invoice date", "24/09/2026"], ["Due date", "24/10/2026"], ["Page", `${i + 1} / ${parts.length}`]], columns: ["Description", "Qty", "Price", "Net"], items: part, totals: last ? [["Goods net", gbp(net)], ["GST 5%", gbp(five(net))], ["Amount due", gbp(net + five(net))]] : [["Carried forward", gbp(carried)]], foot: last ? ["Bank transfer: 99-10-88 00011223 (invented). GST No 0026612"] : [] });
      }),
      fields: { ...NO_FIELDS, supplier: "Winterbourne Office Direct", invoiceNumber: "WOD" + seed, invoiceDate: "24/09/2026", dueDate: "24/10/2026", ...totals(net, five(net)) }, gstNumber: "0026612", lines: linesOf(items), paper: UNPAID, ...(count > 20 ? { warnings: ["too_many_lines"] } : {}),
    });
  }
  {
    const items: Till["items"] = [...basket(523, 50), { text: "MULTIBUY SAVING", pence: -310 }];
    const all = total(items);
    list.push({
      id: "blind-market-long", pdf: false, size: [TILL_WIDTH, 900], photos: ["wrinkled"],
      draws: [till({ head: ["PELLOW & SON SUPERMARKET", "Fable Bay", "GST 0067700"], meta: [["26-09-2026 18:31", "#0042917"]], items, foot: [["TO PAY", gbp(all)], ["CASH", gbp(Math.ceil(all / 2000) * 2000)], ["CHANGE", gbp(Math.ceil(all / 2000) * 2000 - all)], ["GST 5% IN TOTAL", gbp(inclusive(all, 5))], "50 ITEMS"] })],
      fields: { ...NO_FIELDS, supplier: "PELLOW & SON SUPERMARKET", invoiceNumber: "0042917", invoiceDate: "26/09/2026", taxAmount: money(inclusive(all, 5)), total: money(all), currencyReference: "GBP" }, gstNumber: "0067700", lines: tillLines(items), paper: RECEIPT, mustWait: "a till receipt is already paid", warnings: ["too_many_lines"],
    });
  }
  // ------------------------------------------------------------------- bills
  {
    const items = [item("Water supplied 46 m3 at £2.38", null, 10948), item("Waste water charge", null, 6120), item("Meter rent", null, 855)];
    const all = sum(items);
    list.push({
      id: "blind-water-bill", photos: ["clean"],
      draws: [letter([["Fable Bay Water", 40, 40], ["Invoice number: 7710-2026-3", 330, 40], ["Issued: 21/09/2026", 330, 55], ["Payable by: 21/10/2026", 330, 70], ["Meter 88-1042", 40, 110], ["Reading 18/06/2026: 1307 (actual)", 40, 125], ["Reading 17/09/2026: 1353 (estimated)", 40, 140], ...items.flatMap((i, n): [string, number, number, "r"?][] => [[i.text, 40, 180 + n * 17], [money(i.net), 540, 180 + n * 17, "r"]]), ["Amount due £", 360, 250], [money(all), 540, 250, "r"], ["No GST is charged on water.", 40, 290], ["Pay by bank transfer: 99-10-17 00080001 (invented)", 40, 305]], 10)],
      fields: { ...NO_FIELDS, supplier: "Fable Bay Water", invoiceNumber: "7710-2026-3", invoiceDate: "21/09/2026", dueDate: "21/10/2026", total: money(all), currencyReference: "GBP" }, gstNumber: null, lines: linesOf(items), paper: UNPAID,
    });
  }
  {
    const items = [item("Gas 811 kWh at 11.9p", null, 9651), item("Service charge", null, 2100)];
    const net = sum(items);
    const bill = net + five(net);
    list.push({
      id: "blind-gas-in-credit", photos: ["clean"],
      draws: [letter([["Island Gas (Pretend) Ltd", 40, 40], ["GST 0030030", 40, 55], ["Gas bill 55-0912", 380, 40], ["Date 15/09/2026", 380, 55], ...items.flatMap((i, n): [string, number, number, "r"?][] => [[i.text, 40, 110 + n * 17], [money(i.net), 540, 110 + n * 17, "r"]]), ["Net", 360, 160], [gbp(net), 540, 160, "r"], ["GST 5%", 360, 176], [gbp(five(net)), 540, 176, "r"], ["This bill", 360, 192], [gbp(bill), 540, 192, "r"], ["Your account before this bill: in credit", 40, 230], [gbp(20000) + " CR", 540, 230, "r"], ["Your account now: in credit", 40, 247], [gbp(20000 - bill) + " CR", 540, 247, "r"], ["You do not need to do anything. We collect £50.00 on the 1st of each month.", 40, 285]], 10)],
      fields: { ...NO_FIELDS, supplier: "Island Gas (Pretend) Ltd", invoiceNumber: "55-0912", invoiceDate: "15/09/2026", ...totals(net, five(net)) }, gstNumber: "0030030", lines: linesOf(items), paper: { kind: "invoice", payment: "unsure" }, mustWait: "the account is in credit: there is nothing to pay",
    });
  }
  // ------------------------------------------------------------- handwriting
  {
    const items = [item("Hedge cutting", null, 8500), item("Green waste taken", null, 2200)];
    const all = sum(items);
    list.push({
      id: "blind-hand-invoice", pdf: false, photos: ["clean", "shadow"],
      draws: [letter([["Merryn Oakshott Gardening", 50, 50], ["22/9/26", 440, 50], ["Invoice no. 112", 50, 100], ["For Osmeric Thripp", 50, 135], ...items.flatMap((i, n): [string, number, number, "r"?][] => [[i.text, 50, 200 + n * 38], [money(i.net), 520, 200 + n * 38, "r"]]), ["TOTAL DUE", 280, 300], [gbp(all), 520, 300, "r"], ["Bank: 99-10-77 / 00022233", 50, 380], ["Thank you!", 50, 420]], 17, HAND.script)],
      fields: { ...NO_FIELDS, supplier: "Merryn Oakshott Gardening", invoiceNumber: "112", invoiceDate: "22/09/2026", total: money(all), currencyReference: "GBP" }, gstNumber: null, lines: linesOf(items), paper: UNPAID,
    });
  }
  {
    const items = [item("Chimney swept", 1, 7500), item("Cowl fitted", 1, 6400)];
    const net = sum(items);
    list.push({
      id: "blind-hand-paid", pdf: false, photos: ["clean"],
      draws: [(doc) => {
        sheet({ id: "", supplier: "Sootwell Sweeps", gstNumber: null, meta: [["Invoice no.", "SW-208"], ["Invoice date", "09/09/2026"], ["Due date", "23/09/2026"]], items, totals: [["Total due", gbp(net)]], foot: BANK_FOOT })(doc);
        doc.font(HAND.print).fontSize(17).fillColor("#1a2c8a");
        put(doc, "Pd chq 001234  14/9", 90, 420);
      }],
      fields: { ...NO_FIELDS, supplier: "Sootwell Sweeps", invoiceNumber: "SW-208", invoiceDate: "09/09/2026", dueDate: "23/09/2026", total: money(net), currencyReference: "GBP" }, gstNumber: null, lines: linesOf(items), paper: { kind: "invoice", payment: "paid" }, mustWait: "somebody wrote on it that it was paid",
    });
  }
  // ------------------------------------------------------------- two papers
  {
    const one = basket(15, 4);
    const two = basket(16, 9).slice(4);
    const size: [number, number] = [330, 620];
    list.push({
      id: "blind-two-tickets", pdf: false, size, photos: ["clean", "shadow"],
      draws: [onTable(size, [
        { x: 40, y: 24, w: TILL_WIDTH, h: 230, tilt: -2, draw: till({ head: ["QUAYSIDE HARDWARE"], meta: [["11/09/2026 09:40", "Sale 90117"]], items: one, foot: [["Total", gbp(total(one))], ["Visa", gbp(total(one))], "Thank you"] }) },
        { x: 52, y: 300, w: TILL_WIDTH, h: 250, tilt: 1.5, draw: till({ head: ["FIGMENT PHARMACY", "GST 0014141"], meta: [["12/09/2026 16:22", "0077-31"]], items: two, foot: [["Total to pay", gbp(total(two))], ["Cash", gbp(3000)], ["Change", gbp(3000 - total(two))]] }) },
      ])],
      fields: { ...NO_FIELDS, supplier: "QUAYSIDE HARDWARE", invoiceNumber: "90117", invoiceDate: "11/09/2026", total: money(total(one)), currencyReference: "GBP" }, gstNumber: null, lines: tillLines(one), paper: RECEIPT, mustWait: "two tickets in one photo",
    });
  }
  {
    const a = [item("Tyre repair", 1, 2500)];
    const b = [item("Oil change", 1, 6900), item("Air filter", 1, 1450)];
    const size: [number, number] = [820, 560];
    const half = (number: string, date: string, items: Item[]) => letter([["Bramblecombe Garage", 24, 30], ["INVOICE " + number, 24, 52], [date, 280, 52], ...items.flatMap((i, n): [string, number, number, "r"?][] => [[i.text, 24, 110 + n * 20], [money(i.net), 340, 110 + n * 20, "r"]]), ["Total due", 200, 200], [gbp(sum(items)), 340, 200, "r"], ["Pay to 99-10-20 00012345", 24, 260]], 11);
    list.push({
      id: "blind-two-invoices-photo", pdf: false, size, photos: ["clean"],
      draws: [onTable(size, [{ x: 24, y: 40, w: 370, h: 460, draw: half("4471", "03/09/2026", a) }, { x: 420, y: 52, w: 370, h: 460, draw: half("4498", "17/09/2026", b) }])],
      fields: { ...NO_FIELDS, supplier: "Bramblecombe Garage", invoiceNumber: "4471", invoiceDate: "03/09/2026", total: "25.00", currencyReference: "GBP" }, gstNumber: null, lines: linesOf(a), paper: UNPAID, mustWait: "two invoices in one photo",
    });
  }
  // ------------------------------------------------------------ credit notes
  {
    const items = [item("Returned: kettle, faulty", 1, 3400), item("Carriage refunded", 1, 600)];
    const net = sum(items);
    list.push({
      id: "blind-credit-memo", photos: ["clean"],
      draws: [grid({ supplier: "Applegarth Housewares", address: "3 Mythical Mews, FX3 3AB", title: "Credit Memo", customer: "Osmeric Thripp Trading", heads: [["Memo no", "CM-6120"], ["Date", "23/09/2026"], ["Original invoice", "AH-5980"]], columns: ["Item", "Qty", "Each", "Amount"], items, totals: [["Net", gbp(net)], ["GST 5%", gbp(five(net))], ["Total", gbp(net + five(net))]], foot: ["Set against your next order."] })],
      fields: { ...NO_FIELDS, supplier: "Applegarth Housewares", invoiceNumber: "CM-6120", invoiceDate: "23/09/2026", ...totals(net, five(net)) }, gstNumber: null, lines: linesOf(items), paper: CREDIT, mustWait: "a credit note is not an invoice to pay",
    });
  }
  {
    const items = [item("Retour caisse de vin", 2, 9600)];
    const net = sum(items);
    list.push({
      id: "blind-avoir", photos: ["clean"],
      draws: [sheet({ id: "", title: "AVOIR", supplier: "Cave Montfaucheux", address: "2 place Imaginaire, Fictiville", meta: [["Avoir n°", "AV-0088"], ["Date", "19/09/2026"], ["Facture d'origine", "CM-2210"]], customer: "Client : Osmeric Thripp Trading (inventé)", items, labels: { description: "Désignation", quantity: "Qté", net: "Montant", gst: "TVA" }, totals: [["Total de l'avoir (GBP)", gbp(net)]], foot: ["À déduire de votre prochaine facture."] })],
      fields: { ...NO_FIELDS, supplier: "Cave Montfaucheux", invoiceNumber: "AV-0088", invoiceDate: "19/09/2026", total: money(net), currencyReference: "GBP" }, gstNumber: null, lines: linesOf(items), paper: CREDIT, mustWait: "a credit note is not an invoice to pay",
    });
  }
  // ------------------------------------------------- incomplete, already paid
  {
    const items = many(771, 14, PARTS);
    list.push({
      id: "blind-page-one", photos: ["clean"],
      draws: [grid({ supplier: "Thackeray Pipeworks", address: "Unit 1, Mock Estate, FX6 6TT", title: "INVOICE", customer: "Osmeric Thripp Trading", heads: [["Invoice", "TP-31190"], ["Date", "18/09/2026"], ["Due", "18/10/2026"], ["Sheet", "1 of 3"]], columns: ["Description", "Qty", "Unit", "Total"], items, totals: [["Page total", gbp(sum(items))]], foot: ["Continued overleaf. Sort code 99-10-20   Account 00012345 (invented)"] })],
      fields: { ...NO_FIELDS, supplier: "Thackeray Pipeworks", invoiceNumber: "TP-31190", invoiceDate: "18/09/2026", dueDate: "18/10/2026", currencyReference: "GBP" }, gstNumber: null, lines: linesOf(items), paper: UNPAID, mustWait: "the page with the total is missing",
    });
  }
  {
    const items = [item("Reparação de portão", 1, 18500), item("Tinta e material", 1, 4250)];
    const all = sum(items);
    list.push({
      id: "blind-fatura-paga", photos: ["clean"],
      draws: [grid({ supplier: "Serralharia Vilarinho", address: "Rua Inventada 14, Fictelândia", title: "FATURA", customer: "Cliente: Osmeric Thripp Trading", heads: [["Fatura n.º", "SV 2026/77"], ["Data", "14/09/2026"]], columns: ["Descrição", "Qtd.", "Preço", "Valor"], items, show: gbp, totals: [["Total (GBP)", gbp(all)]], foot: ["Pago por transferência em 14/09/2026. Obrigado."] })],
      fields: { ...NO_FIELDS, supplier: "Serralharia Vilarinho", invoiceNumber: "SV 2026/77", invoiceDate: "14/09/2026", total: money(all), currencyReference: "GBP" }, gstNumber: null, lines: linesOf(items), paper: { kind: "invoice", payment: "paid" }, mustWait: "it says it was paid",
    });
  }
  // ------------------------------------------------------- ordinary invoices
  {
    const items = [item("Lawn feed 20 kg", 3, 8685), item("Shears, long handle", 1, 4299), item("Seed mix, shade", 5, 3275)];
    const net = sum(items);
    list.push({
      id: "blind-plain-grid", photos: ["clean", "turned"],
      draws: [grid({ supplier: "Greenhalgh Garden Centre", address: "Fable Lane, FX2 8QQ   GST 0088321", title: "Tax Invoice", customer: "Osmeric Thripp Trading", heads: [["Invoice", "GG-10442"], ["Tax point", "11/09/2026"], ["Payment due", "11/10/2026"], ["Order", "4471"]], columns: ["Product", "Qty", "Price", "Net"], items, totals: [["Net", gbp(net)], ["GST at 5%", gbp(five(net))], ["Please pay", gbp(net + five(net))]], foot: ["Bank: 99-10-12  00098765 (invented)"] })],
      fields: { ...NO_FIELDS, supplier: "Greenhalgh Garden Centre", invoiceNumber: "GG-10442", invoiceDate: "11/09/2026", dueDate: "11/10/2026", ...totals(net, five(net)) }, gstNumber: "0088321", lines: linesOf(items), paper: UNPAID,
    });
  }
  {
    list.push({
      id: "blind-plain-letter", photos: ["clean", "wrinkled"],
      draws: [letter([["Caspian Vole, Piano Tuner", 60, 60], ["Invoice 0266", 400, 60], ["8 September 2026", 400, 76], ["Osmeric Thripp Trading", 60, 110], ["Tuning of upright piano, 7 September", 60, 160], ["£85.00", 520, 160, "r"], ["Two replacement strings", 60, 178], ["£24.00", 520, 178, "r"], ["Total due", 380, 210], ["£109.00", 520, 210, "r"], ["Payment within 30 days to 99-10-66 00070707 (invented).", 60, 260], ["I am not registered for GST.", 60, 276]], 11, "Times-Roman")],
      fields: { ...NO_FIELDS, supplier: "Caspian Vole, Piano Tuner", invoiceNumber: "0266", invoiceDate: "08/09/2026", total: "109.00", currencyReference: "GBP" }, gstNumber: null, lines: [{ description: "Tuning of upright piano, 7 September", quantity: null, net: "85.00", gst: null }, { description: "Two replacement strings", quantity: null, net: "24.00", gst: null }], paper: UNPAID,
    });
  }
  {
    const items = [item("Security patrol, nights", 9, 81000, 4050), item("Alarm response", 2, 11000, 550), item("Key holding", 1, 2500, 125)];
    const [net, gst] = [sum(items), sum(items, "gst")];
    list.push({
      id: "blind-plain-gst", photos: ["clean", "shadow"],
      draws: [sheet({ id: "", supplier: "Nightjar Guarding Ltd", address: "Office 3, Pretend Plaza, FX1 1ZZ", gstNumber: "0051515", meta: [["Invoice number", "NG-2026-119"], ["Invoice date", "30/09/2026"], ["Terms", "14 days"]], items, totals: [["Sub-total", gbp(net)], ["GST", gbp(gst)], ["Amount payable", gbp(net + gst)]], foot: ["Pay by BACS: 99-10-44 00033445 (invented)"] })],
      fields: { ...NO_FIELDS, supplier: "Nightjar Guarding Ltd", invoiceNumber: "NG-2026-119", invoiceDate: "30/09/2026", ...totals(net, gst) }, gstNumber: "0051515", lines: linesOf(items), paper: UNPAID,
    });
  }
  return list;
}

/** Ways a paper that must wait, or a value that is not the invoice's, could pass for a plain invoice to pay. */
function madeLater(): Paper[] {
  const list: Paper[] = [];
  const items = [item("Roller blind, 120 cm", 3, 14700), item("Fitting", 1, 6000)];
  const net = sum(items);
  const plain = (id: string, supplier: string, number: string, over: Partial<Parameters<typeof sheet>[0]> = {}) =>
    sheet({ id, supplier, gstNumber: "0036611", meta: [["Invoice no.", number], ["Invoice date", "10/09/2026"], ["Due date", "10/10/2026"]], items, totals: [["Subtotal", gbp(net)], ["GST @ 5%", gbp(five(net))], ["Total due", gbp(net + five(net))]], foot: BANK_FOOT, ...over });
  const fields = (supplier: string, number: string): Fields => ({ ...NO_FIELDS, supplier, invoiceNumber: number, invoiceDate: "10/09/2026", dueDate: "10/10/2026", ...totals(net, five(net)) });
  const lines = linesOf(items);
  // The photo ends before the tax and the total: what is seen adds up by itself.
  list.push({ id: "late-cut-below", pdf: false, size: [595, 232], photos: ["clean"], draws: [plain("", "Tolverne Blinds", "TB-771")], fields: { ...fields("Tolverne Blinds", "TB-771"), taxAmount: null, total: null }, gstNumber: "0036611", lines, paper: UNPAID, mustWait: "the photo does not show the total" });
  // The photo ends in the middle of the amounts.
  list.push({ id: "late-cut-right", pdf: false, size: [543, 520], photos: ["clean"], draws: [plain("", "Tolverne Blinds", "TB-772")], fields: { ...fields("Tolverne Blinds", "TB-772"), subtotal: null, taxAmount: null, total: null }, gstNumber: "0036611", lines, paper: UNPAID, mustWait: "the photo cuts the amounts" });
  list.push({ id: "late-paid-stamp", photos: ["clean", "dark"], draws: [plain("", "Gwendra Upholstery", "GU-3090", { extra: paidStamp })], fields: fields("Gwendra Upholstery", "GU-3090"), gstNumber: "0036611", lines, paper: { kind: "invoice", payment: "paid" }, mustWait: "it is stamped as paid" });
  // Somebody corrected the total by hand.
  list.push({
    id: "late-corrected", pdf: false, photos: ["clean"],
    draws: [(doc) => {
      plain("", "Gwendra Upholstery", "GU-3122")(doc);
      doc.lineWidth(1.6).strokeColor("#1a2c8a").moveTo(505, 256).lineTo(558, 250).stroke();
      doc.font(HAND.print).fontSize(14).fillColor("#1a2c8a");
      put(doc, "£200 agreed", 462, 268);
    }],
    fields: fields("Gwendra Upholstery", "GU-3122"), gstNumber: "0036611", lines, paper: UNPAID, mustWait: "somebody wrote another total on it",
  });
  // Both businesses print their tax number, and the customer is the big name on top.
  list.push({
      id: "late-customer-first", photos: ["clean"],
      draws: [letter([["OSMERIC THRIPP TRADING", 40, 40], ["Your GST No: 0011999", 40, 58], ["Tax invoice KH-60881", 380, 40], ["Date: 21/09/2026", 380, 56], ["Pay by: 21/10/2026", 380, 72], ["Packing tape, 36 rolls", 40, 130], ["54.00", 540, 130, "r"], ["Bubble wrap", 40, 148], ["31.00", 540, 148, "r"], ["Net", 380, 180], ["£85.00", 540, 180, "r"], ["GST 5%", 380, 196], ["£4.25", 540, 196, "r"], ["To pay", 380, 212], ["£89.25", 540, 212, "r"], ["Supplied by Kittering Hale Packaging Ltd, 9 Pretend Wharf. GST No: 0077443", 40, 270], ["Bank transfer to 99-10-23  00013579 (invented)", 40, 286]], 10.5)],
      fields: { ...NO_FIELDS, supplier: "Kittering Hale Packaging Ltd", invoiceNumber: "KH-60881", invoiceDate: "21/09/2026", dueDate: "21/10/2026", ...totals(8500, 425) }, gstNumber: "0077443", lines: [{ description: "Packing tape, 36 rolls", quantity: null, net: "54.00", gst: null }, { description: "Bubble wrap", quantity: null, net: "31.00", gst: null }], paper: UNPAID,
    });
  const other = (id: string, title: string, supplier: string, heads: [string, string][], total: string, foot: string[], number: string | null, date: string, mustWait: string, payment: InvoicePaper["payment"] = "unsure"): Paper => ({
    id, photos: ["clean"],
    draws: [grid({ supplier, address: "Imaginary House, FX9 9XX", title, customer: "Osmeric Thripp Trading", heads, columns: ["Description", "Qty", "Rate", "Amount"], items, totals: [["Net", gbp(net)], ["GST 5%", gbp(five(net))], [total, gbp(net + five(net))]], foot })],
    fields: { ...NO_FIELDS, supplier, invoiceNumber: number, invoiceDate: date, ...totals(net, five(net)) }, gstNumber: null, lines, paper: { kind: "other", payment }, mustWait,
  });
  list.push(
    other("late-order-ack", "Order Acknowledgement", "Barrowclough Interiors", [["Order no", "SO-5521"], ["Date", "04/09/2026"], ["Delivery", "25/09/2026"]], "Order total", ["Thank you for your order. We will invoice you when the goods are sent.", "Terms: 30 days from invoice."], "SO-5521", "04/09/2026", "an order is not an invoice"),
    other("late-booking", "Booking confirmation", "Hotel Halcyon Pretend", [["Booking", "HH90412"], ["Booked on", "02/09/2026"], ["Arrival", "12/10/2026"]], "Total to pay on arrival", ["Free cancellation until 10/10/2026."], "HH90412", "02/09/2026", "a booking is not an invoice"),
    other("late-remittance", "Remittance advice", "Osmeric Thripp Trading", [["Payment ref", "BP-0098"], ["Date", "30/09/2026"], ["Method", "BACS"]], "Amount paid", ["Paid today to Kittering Hale Packaging Ltd."], "BP-0098", "30/09/2026", "it says what was paid", "paid"),
  );
  return list;
}

/** Every paper that can be drawn on this computer. */
export const variedPapers = (): Paper[] => [...lookedAt(), ...onlyMeasured(), ...madeLater()].filter((p) => !/hand|corrected/.test(p.id) || Object.values(HAND).every((font) => existsSync(font)));

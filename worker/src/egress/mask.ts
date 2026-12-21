// Enmascarado determinista de la descripción de una fila antes de que pueda salir del PC.
//
// Dos filosofías según la fila (documentadas en docs/intercambio.md):
//
// 1. Fila de transferencia (lleva una marca como TFR, FPI, BACS, DD, STO, CHQ, BIZUM, PAYPAL,
//    RECIBO, NÓMINA…, en cualquier posición): «solo sale lo que parece seguro». Sale el tipo de
//    operación canónico (`TRANSFERENCIA [PROVEEDOR]`, `DOMICILIACION [PROVEEDOR]`…) y, como mucho,
//    palabras de un vocabulario cerrado de conceptos (RENT, ALQUILER, SEGURO…). Nada más de la fila.
// 2. Resto de filas (pagos con tarjeta a comercios y similares): se enmascara lo que parece privado
//    y se conserva el comercio, que es la pista útil para clasificar.
//
// En las dos, ningún dígito sale: todo token con un dígito que sobreviva a las reglas pasa a [REF].

export const MASK_TOKENS = [
  "[PROVEEDOR]",
  "[IMPORTE]",
  "[CUENTA]",
  "[TARJETA]",
  "[FECHA]",
  "[REF]",
  "[EMAIL]",
  "[TEL]",
  "[DIRECCION]",
] as const;

const MONTHS =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|ene(?:ro)?|febrero|marzo|abr(?:il)?|mayo|junio|julio|ago(?:sto)?|septiembre|set|octubre|noviembre|dic(?:iembre)?";

// Orden importa: primero lo más específico.
const RULES: [RegExp, string][] = [
  // Correos y direcciones web.
  [/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu, "[EMAIL]"],
  [/\b(?:https?:\/\/|www\.)\S+/gi, "[REF]"],
  // IBAN (con o sin espacios).
  [/\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/gi, "[CUENTA]"],
  // Tarjetas: 13 a 19 dígitos en grupos, o enmascaradas por el banco (****1234, XXXX 1234).
  [/\b\d{4}(?:[ -]?\d{4}){2}[ -]?\d{1,7}\b/g, "[TARJETA]"],
  [/(?:[*xX•]{2,}[ -]?)+\d{2,4}\b/g, "[TARJETA]"],
  [/\b(?:card|tarjeta|cd)[ .:#-]*(?:no\.?|ending|acabada en)?[ .:#-]*\d{4}\b/gi, "[TARJETA]"],
  // Sort code británico y "sort code" seguido de número.
  [/\b\d{2}[- ]\d{2}[- ]\d{2}\b/g, "[CUENTA]"],
  [/\b(?:sort ?code|s\/c|acc(?:ount)?(?: no\.?)?|a\/c|cuenta)[ .:#-]*\d[\d -]{3,}/gi, "[CUENTA]"],
  // Teléfonos.
  [/(?:\+|\b00)\d{1,3}[ ().-]*\d(?:[ ().-]*\d){6,12}/g, "[TEL]"],
  [/\b0\d{2,4}[ -]\d{3,4}[ -]?\d{3,4}\b/g, "[TEL]"],
  // Fechas.
  [/\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/g, "[FECHA]"],
  [/\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/g, "[FECHA]"],
  [new RegExp(`\\b\\d{1,2}[ -]?(?:${MONTHS})(?:[ -]?\\d{2,4})?\\b`, "gi"), "[FECHA]"],
  [new RegExp(`\\b(?:${MONTHS})[ -]?\\d{1,2}(?:[ ,-]+\\d{2,4})?\\b`, "gi"), "[FECHA]"],
  // Importes: con símbolo o código de moneda, o con decimales.
  [/(?:[£$€¥]|\b(?:gbp|eur|usd|jep)\b)[ ]?-?\d(?:[\d,.]|[ ](?=\d))*/gi, "[IMPORTE]"],
  [/-?\b\d(?:[\d,.]|[ ](?=\d))*[ ]?(?:[£$€¥]|\b(?:gbp|eur|usd|jep)\b)/gi, "[IMPORTE]"],
  [/-?\b\d{1,3}(?:[,.]\d{3})*[.,]\d{2}\b/g, "[IMPORTE]"],
  [/\b\d{1,2}[-/.]\d{1,2}\b/g, "[FECHA]"],
  // Referencias: cadenas largas de dígitos o alfanuméricas con dígitos.
  [/\b\d{5,}\b/g, "[REF]"],
  [/\b(?=[A-Z0-9/-]*\d)(?=[A-Z0-9/-]*[A-Z])[A-Z0-9/-]{6,}\b/gi, "[REF]"],
];

// Direcciones postales: número + palabras + tipo de vía (y lo que sigue sin dígitos: la
// localidad), vías españolas por su prefijo, y códigos postales británicos (también de las
// islas: JE, GY, IM).
const STREET_TYPES =
  "street|st|road|rd|lane|ln|avenue|ave|close|drive|dr|way|place|pl|court|ct|crescent|cres|terrace|tce|hill|gardens|gdns|square|sq|row|mews|park|grove|walk|green|parade|rue|route|chemin|estate|esplanade|quay";
const ADDRESS_RULES: [RegExp, string][] = [
  [
    new RegExp(
      `(?<![\\p{L}\\p{N}])\\d{1,4}[a-z]?,?\\s+(?:[\\p{L}'.-]+\\s+){0,4}?(?:${STREET_TYPES})\\b\\.?(?:,?\\s+(?!\\[)[\\p{L}'.-]+(?![\\p{L}\\p{N}]))*`,
      "giu",
    ),
    "[DIRECCION]",
  ],
  [
    /(?<![\p{L}\p{N}])(?:c\/|calle|avda\.?|avenida|av\.|plaza|pza\.?|paseo|camino|carretera|ctra\.?|ronda|traves[ií]a|urb\.?|urbanizaci[oó]n|pol[ií]gono|pasaje|glorieta)\s+(?:[\p{L}'.,-]+\s*){1,6}(?:(?:n[ºo°.]*\s*)?\d+[\p{L}]?(?:[ ,.-]*\d+[ºª]?[\p{L}]?)*)?(?:,?\s+(?!\[)(?:\d{5}|[\p{L}'.-]+)(?![\p{L}\p{N}]))*/giu,
    "[DIRECCION]",
  ],
  [/\b(?:gir ?0aa|[a-z]{1,2}\d[a-z\d]? ?\d[a-z]{2})\b/gi, "[DIRECCION]"],
  [/\b(?:cp|c\.p\.|código postal|codigo postal)[ .:]*\d{5}\b/gi, "[DIRECCION]"],
];

function strip(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}
function escape(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
/** Palabra normalizada para comparar: sin acentos, minúsculas y sin puntuación. */
function norm(word: string) {
  return strip(word).replace(/[^\p{L}\p{N}&]/gu, "");
}
const isToken = (word: string) => /^\[[A-Z]+\]$/.test(word);

// --------------------------------------------------------------- filas de transferencia

/** Tipo canónico de operación y sus marcas (sobre texto sin acentos y en minúsculas). */
const TRANSFER_KINDS: [string, RegExp][] = [
  ["NOMINA", /\b(?:nomina|salary|salario|sueldo|wages|payroll)\b/],
  ["ORDEN PERMANENTE", /\b(?:so|sto|standing orders?|orden permanente|ord\.? perm(?:anente)?)\b/],
  ["DOMICILIACION", /\b(?:dd|ddr|direct debits?|debito directo|adeudo|adeudos|recibos?|domiciliacion)\b/],
  ["CHEQUE", /\b(?:chq|cheques?|talon)\b/],
  ["BIZUM", /\bbizum\b/],
  ["PAYPAL", /\bpaypal\b/],
  [
    "TRANSFERENCIA",
    /\b(?:tfr|trf|fpi|fpo|fps|bgc|bacs|chaps|faster payments?|fast payments?|bank giro(?: credit)?|giro|transfer(?:encia)?s?|traspaso|wire)\b/,
  ],
];
/** Marcas que solo cuentan como código final de la fila (BP o CR son también palabras corrientes). */
const TRAILING_TRANSFER = /\b(?:bp|cr|so|fpi|fpo|bgc|tfr)\s*$/;
const CARD_MARKERS = /\b(?:card|visa|mastercard|maestro|amex|contactless|pos|tarjeta|compra|purchase|debit card)\b/;

/**
 * Vocabulario cerrado de conceptos que pueden salir de una fila de transferencia. Solo palabras
 * genéricas de contabilidad doméstica y de negocio que no suelen ser apellidos.
 */
const SAFE_WORDS = new Set(
  [
    "rent", "rental", "alquiler", "arrendamiento", "renta", "insurance", "seguro", "seguros", "loan",
    "prestamo", "hipoteca", "mortgage", "repayment", "amortizacion", "tax", "taxes", "impuesto",
    "impuestos", "council", "rates", "vat", "iva", "gst", "irpf", "refund", "reembolso", "devolucion",
    "invoice", "factura", "facturas", "fee", "fees", "comision", "comisiones", "interest", "intereses",
    "deposit", "fianza", "deposito", "dividend", "dividendo", "pension", "savings", "ahorro", "ahorros",
    "utilities", "electricity", "electricidad", "luz", "water", "agua", "gas", "phone", "telefono",
    "mobile", "movil", "internet", "broadband", "subscription", "suscripcion", "cuota", "community",
    "comunidad", "school", "colegio", "maintenance", "mantenimiento", "repair", "repairs", "reparacion",
    "fuel", "combustible", "parking", "aparcamiento", "travel", "viaje", "office", "oficina",
    "supplies", "materials", "material", "materiales", "expenses", "gastos", "bonus", "payroll",
    "monthly", "mensual", "weekly", "semanal", "annual", "anual", "quarterly", "trimestral",
    "advance", "anticipo", "salary", "nomina", "wages", "sueldo", "owner", "socio", "capital",
    "drawings", "own", "account", "cuenta", "propia", "between", "entre", "cuentas", "accounts",
    "goods", "services", "servicios", "consulting", "consultoria", "training", "formacion",
    "cleaning", "limpieza", "licence", "license", "licencia", "rates", "uniform", "uniformes",
  ],
);

function transferKind(flat: string): string | null {
  for (const [kind, pattern] of TRANSFER_KINDS) if (pattern.test(flat)) return kind;
  if (!CARD_MARKERS.test(flat) && TRAILING_TRANSFER.test(flat)) return "TRANSFERENCIA";
  return null;
}

function safeWordsOf(text: string) {
  const out: string[] = [];
  for (const word of text.split(/[\s*/,;:()]+/)) {
    const key = norm(word);
    if (SAFE_WORDS.has(key) && !out.includes(key.toUpperCase())) out.push(key.toUpperCase());
  }
  return out;
}

// --------------------------------------------------------------- resto de filas

// Tratamientos: lo que sigue es un nombre de persona.
const HONORIFICS = new Set(["mr", "mrs", "ms", "miss", "mx", "dr", "sr", "sra", "srta", "don", "dona"]);
// Tras estas palabras suele ir quien cobra o paga.
const PAYEE_MARKERS = new Set(["to", "from", "a", "de", "para", "payee", "beneficiario", "ordenante"]);
// Palabras que cortan un tramo de nombre: otra marca o un conector de la fila. «a», «de» y
// «para» no cortan: van dentro de nombres («María de la Cruz»).
const SPAN_STOPS = new Set([
  "to", "from", "payee", "beneficiario", "ordenante", ...HONORIFICS, "on", "at", "en", "ref",
  "reference", "referencia", "via", "por", "card", "visa", "tarjeta", "payment", "pago", "compra",
  "purchase",
]);
// Sufijos que identifican un comercio o una sociedad (no «online», «uk», «com»: no lo son).
const MERCHANT_SUFFIXES = new Set(
  [
    "ltd", "limited", "plc", "llp", "llc", "inc", "co", "corp", "company", "sl", "slu", "sa", "sau",
    "sc", "cb", "sll", "gmbh", "ag", "bv", "nv", "srl", "spa", "sarl", "stores", "store", "shop",
    "shops", "garage", "motors", "supermarket", "supermarkets", "supermercado", "supermercados",
    "market", "mktplace", "marketplace", "pharmacy", "farmacia", "chemist", "chemists", "hotel",
    "hotels", "restaurant", "restaurante", "cafe", "bar", "pub", "services", "servicios",
    "supplies", "suministros", "trading", "group", "grupo", "holdings", "industries", "bakery",
    "panaderia", "petrol", "station", "gasolinera", "airways", "airlines", "rail", "railways",
    "taxis", "taxi", "insurance", "seguros", "bank", "banco", "council", "electricity", "telecom",
    "energy", "energia", "stationery", "papeleria", "solicitors", "abogados", "accountants",
    "asesores", "gestoria", "printing", "imprenta", "parking", "cinema", "talleres",
  ],
);

/**
 * Enmascara los tramos que siguen a un tratamiento o a una marca de cobro/pago. El tramo llega
 * hasta la siguiente marca, un token ya enmascarado, una palabra con dígitos o el final (sin
 * tope de palabras, sin depender de mayúsculas). Se conserva si, dentro de sus cinco primeras
 * palabras, hay un sufijo de comercio (hasta ese sufijo) o si son palabras del vocabulario seguro.
 * Un tramo de una sola palabra tras una marca de cobro/pago se conserva: suele ser el comercio.
 */
function maskSpans(text: string) {
  const words = text.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let i = 0;
  while (i < words.length) {
    const word = words[i];
    out.push(word);
    i++;
    const key = norm(word);
    const honorific = HONORIFICS.has(key);
    if (!honorific && !PAYEE_MARKERS.has(key)) continue;
    let end = i;
    while (
      end < words.length &&
      !isToken(words[end]) &&
      !/\p{N}/u.test(words[end]) &&
      !SPAN_STOPS.has(norm(words[end]))
    )
      end++;
    const span = words.slice(i, end);
    if (span.length === 0) continue;
    if (!honorific && span.length === 1) {
      out.push(span[0]);
      i = end;
      continue;
    }
    let keepUntil = -1;
    if (!honorific)
      for (let k = 0; k < Math.min(span.length, 5); k++)
        if (MERCHANT_SUFFIXES.has(norm(span[k]))) keepUntil = k;
    for (let k = 0; k < span.length; k++) {
      if (k <= keepUntil || SAFE_WORDS.has(norm(span[k]))) out.push(span[k]);
      else if (out.at(-1) !== "[PROVEEDOR]") out.push("[PROVEEDOR]");
    }
    i = end;
  }
  return out.join(" ");
}

export interface MaskOptions {
  /** Nombres propios conocidos que nunca salen (negocio, dueño, contactos). */
  privateNames?: readonly string[];
}

function maskNames(text: string, privateNames: readonly string[]) {
  let out = text;
  // Nombres conocidos, sin distinguir mayúsculas ni acentos, también partidos en palabras largas
  // y pegados (PAYPAL *JOHNSMITH).
  const names = [...privateNames]
    .flatMap((name) => [
      name,
      name.replace(/\s+/g, ""),
      ...name.split(/\s+/).filter((w) => w.length >= 4),
    ])
    .filter((name) => name.trim().length >= 2)
    .sort((a, b) => b.length - a.length);
  for (const name of names) {
    const flat = strip(out);
    const needle = strip(name.trim());
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escape(needle)}(?![\\p{L}\\p{N}])`, "gu");
    // Trabajamos sobre la versión sin acentos para localizar y cortamos el original
    // (NFD puede cambiar longitudes: si cambia, sustituimos sobre la versión plana).
    if (flat.length !== out.length) {
      out = flat.replace(pattern, " [PROVEEDOR] ");
      continue;
    }
    let result = "";
    let last = 0;
    for (const match of flat.matchAll(pattern)) {
      result += out.slice(last, match.index) + " [PROVEEDOR] ";
      last = match.index + match[0].length;
    }
    out = result + out.slice(last);
  }
  return out;
}

function finish(text: string) {
  let out = text;
  for (const [pattern, token] of RULES) out = out.replace(pattern, token);
  // Ningún dígito sale: cualquier token que aún tenga uno pasa a [REF].
  out = out
    .split(/\s+/)
    .map((word) => (/\p{N}/u.test(word) ? "[REF]" : word))
    .join(" ");
  // Solo letras, espacios, marcadores y puntuación básica.
  out = out
    .replace(/[^\p{L}\s[\]&'.,/()-]/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/(\[[A-Z]+\])(?:\s*\1)+/g, "$1")
    .trim()
    .slice(0, 200);
  const useful = out
    .replace(/\[[A-Z]+\]/g, " ")
    .split(/[^\p{L}]+/u)
    .some((word) => word.length >= 3);
  return useful ? out : null;
}

/**
 * Devuelve la descripción con sustituciones por tipo, o null si tras enmascarar
 * no queda texto útil (al menos una palabra de 3 letras que no sea un marcador).
 */
export function maskDescription(text: string, options: MaskOptions = {}) {
  return mask(text, options, true);
}

/**
 * Para etiquetas de opciones (nombres de categorías): mismas reglas salvo la de filas de
 * transferencia, porque «Salaries and wages» o «Bank transfer fees» son categorías, no filas.
 */
export function maskLabel(text: string, options: MaskOptions = {}) {
  return mask(text, options, false);
}

function mask(text: string, options: MaskOptions, rows: boolean) {
  const clean = text.normalize("NFKC").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
  const kind = rows ? transferKind(strip(clean)) : null;
  if (kind) {
    // Fila de transferencia: solo el tipo y palabras del vocabulario cerrado.
    const masked = maskNames(clean, options.privateNames ?? []);
    return finish([kind, "[PROVEEDOR]", ...safeWordsOf(masked)].join(" "));
  }
  let out = maskNames(clean, options.privateNames ?? []);
  for (const [pattern, token] of ADDRESS_RULES) out = out.replace(pattern, ` ${token} `);
  out = maskSpans(out);
  return finish(out);
}

/** Signo del importe: lo único del importe que sale. */
export function directionOf(amountPence: number): "in" | "out" {
  return amountPence < 0 ? "out" : "in";
}

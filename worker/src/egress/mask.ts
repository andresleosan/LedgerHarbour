// Enmascarado determinista de la descripción de una fila antes de que pueda salir del PC.
// Regla de oro: lo que no se reconoce como texto útil sin dígitos no sale. Todo token
// con un dígito que sobreviva a las reglas por tipo se sustituye por [REF].

export const MASK_TOKENS = [
  "[PROVEEDOR]",
  "[IMPORTE]",
  "[CUENTA]",
  "[TARJETA]",
  "[FECHA]",
  "[REF]",
  "[EMAIL]",
  "[TEL]",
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

// Tratamientos seguidos de un nombre de persona.
const HONORIFIC =
  /\b(?:mr|mrs|ms|miss|mx|dr|sr|sra|srta|don|doña)\.?\s+(?:[\p{L}'-]+\s?){1,3}/giu;
// Marcas bancarias de transferencia: lo que sigue suele ser un nombre de persona.
// "CARD PAYMENT TO <comercio>" no entra: el comercio es la pista para clasificar.
const TRANSFER =
  /\b(tfr|fpo|fpi|bgc|so|faster payments?(?: to| from)?|transfer(?:encia)?(?: to| from| a| de)?|bizum(?: a| de)?)\s+((?:(?!\[)[\p{L}'.&-]+\s?){1,3})/giu;

// Tras «TO/FROM/A/DE/PAGO A» suele ir quien cobra o paga. Dos o más palabras con
// mayúscula inicial o en mayúsculas se tratan como nombre de persona y se enmascaran,
// salvo que una de ellas sea un sufijo de comercio (LTD, SL, STORES, GARAGE…): el
// comercio es la pista para clasificar. Ante la duda se enmascara.
const PAYEE_MARKERS = new Set(["to", "from", "a", "de"]);
const PAYEE_WORD = /^(?:\p{Lu}[\p{Ll}'’-]+|\p{Lu}[\p{Lu}'’&-]+|\p{Lu}\.?)$/u;
const MERCHANT_SUFFIXES = new Set(
  [
    "ltd", "limited", "plc", "llp", "llc", "inc", "co", "corp", "company", "sl", "slu", "sa", "sau",
    "sc", "cb", "sll", "gmbh", "ag", "bv", "nv", "srl", "spa", "sarl", "stores", "store", "shop",
    "shops", "garage", "motors", "supermarket", "supermarkets", "supermercado", "supermercados",
    "market", "mktplace", "marketplace", "pharmacy", "farmacia", "chemist", "chemists", "hotel",
    "hotels", "restaurant", "restaurante", "cafe", "café", "bar", "pub", "services", "servicios",
    "supplies", "suministros", "trading", "group", "grupo", "holdings", "industries", "bakery",
    "panaderia", "panadería", "petrol", "station", "gasolinera", "airways", "airlines", "rail",
    "railways", "taxis", "taxi", "insurance", "seguros", "bank", "banco", "council", "electricity",
    "water", "telecom", "energy", "energia", "energía", "online", "com", "uk", "es", "stationery",
    "papeleria", "papelería", "solicitors", "abogados", "accountants", "asesores", "gestoria",
    "gestoría", "printing", "imprenta", "parking", "cinema",
  ],
);

function maskPayeeNames(text: string) {
  const words = text.split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    if (!PAYEE_MARKERS.has(words[i].toLowerCase())) continue;
    let end = i + 1;
    while (end < words.length && end - i <= 4 && PAYEE_WORD.test(words[end])) end++;
    const name = words.slice(i + 1, end);
    if (name.length < 2) continue;
    const merchant = [...name, words[end] ?? ""].some((word) =>
      MERCHANT_SUFFIXES.has(word.toLowerCase().replace(/[.,]/g, "")),
    );
    if (merchant) continue;
    words.splice(i + 1, name.length, "[PROVEEDOR]");
  }
  return words.join(" ");
}

function strip(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}
function escape(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface MaskOptions {
  /** Nombres propios conocidos que nunca salen (negocio, dueño, contactos). */
  privateNames?: readonly string[];
}

/**
 * Devuelve la descripción con sustituciones por tipo, o null si tras enmascarar
 * no queda texto útil (al menos una palabra de 3 letras que no sea un marcador).
 */
export function maskDescription(text: string, options: MaskOptions = {}) {
  let out = text.normalize("NFKC").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
  // Nombres conocidos, sin distinguir mayúsculas ni acentos, también partidos en palabras largas.
  const names = [...(options.privateNames ?? [])]
    .flatMap((name) => [name, ...name.split(/\s+/).filter((w) => w.length >= 4)])
    .filter((name) => name.trim().length >= 2)
    .sort((a, b) => b.length - a.length);
  for (const name of names) {
    const flat = strip(out);
    const needle = strip(name.trim());
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escape(needle)}(?![\\p{L}\\p{N}])`, "gu");
    // Trabajamos sobre la versión sin acentos para localizar y cortamos el original
    // (NFD puede cambiar longitudes: si cambia, sustituimos sobre la versión plana).
    if (flat.length !== out.length) {
      out = flat.replace(pattern, "[PROVEEDOR]");
      continue;
    }
    let result = "";
    let last = 0;
    for (const match of flat.matchAll(pattern)) {
      result += out.slice(last, match.index) + "[PROVEEDOR]";
      last = match.index + match[0].length;
    }
    out = result + out.slice(last);
  }
  out = out.replace(HONORIFIC, "[PROVEEDOR] ");
  out = out.replace(TRANSFER, (_, marker: string) => `${marker} [PROVEEDOR] `);
  out = maskPayeeNames(out);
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

/** Signo del importe: lo único del importe que sale. */
export function directionOf(amountPence: number): "in" | "out" {
  return amountPence < 0 ? "out" : "in";
}

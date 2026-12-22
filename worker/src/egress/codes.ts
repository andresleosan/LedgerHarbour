// Los códigos que sustituyen a los datos ocultos ([PERSONA_1], [CUENTA_2]…) y su comprobación.
// La tabla código → valor vive solo en memoria (la guarda `CleanResult.restore`): nunca en el
// paquete, el registro de salida, el disco ni los registros del programa.

export const CODE_KINDS = ["PERSONA", "DIRECCION", "CUENTA", "TARJETA", "EMAIL", "TEL", "DOCUMENTO"] as const;
const KINDS = CODE_KINDS.join("|");
const CODE = new RegExp(`\\[(?:${KINDS})_\\d+\\]`, "g");
/** Cualquier cosa entre corchetes, y lo que parece un código sin ellos (PERSONA_1, Persona 1, PERSON_1). */
const BRACKETED = /\[[^[\]]{1,60}\]/g;
const BARE = new RegExp(`(?<![\\p{L}\\p{N}])(?:(?:${KINDS})[\\s_-]?\\d+|\\p{L}{2,}_\\d+)`, "giu");

/** Los códigos exactos que hay en un texto. */
export const codesIn = (text: string): Set<string> => new Set(text.match(CODE) ?? []);
const flat = (text: string) => text.replace(/\s+/g, " ").toLowerCase();

/** Si un texto original ya trae impreso algo con la forma de un código: no se podría distinguir, así que no sale. */
export const printsCodes = (text: string) => new RegExp(`(?:${KINDS})_\\d+`, "i").test(text);

/**
 * Si en un valor de la respuesta hay un código que no se mandó, o uno cambiado (traducido, sin un corchete,
 * en minúsculas…). `sent` es el texto exacto que salió: lo que ya estaba impreso allí no cuenta.
 */
export function hasForeignCode(value: string, sent: string): boolean {
  const known = codesIn(sent);
  const rest = value.replace(CODE, (code) => (known.has(code) ? " " : code));
  if (codesIn(rest).size) return true;
  const printed = flat(sent.replace(CODE, " "));
  return [...(rest.match(BRACKETED) ?? []), ...(rest.match(BARE) ?? [])].some((token) => !printed.includes(flat(token)));
}

/** Aplica `change` a todos los textos de un valor JSON (claves aparte). */
export function mapStrings(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === "string") return change(value);
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, change));
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mapStrings(item, change)]));
  return value;
}

/**
 * La respuesta con los datos reales en su sitio, o null si trae un código ajeno o cambiado, o si después de
 * reponerlos quedara alguno: entonces no vale y se lee en local.
 */
export function restoreCodes(value: unknown, sent: string, restore: (text: string) => string): unknown | null {
  let bad = false;
  const restored = mapStrings(value, (text) => {
    if (hasForeignCode(text, sent)) bad = true;
    const real = restore(text);
    if (printsCodes(real)) bad = true;
    return real;
  });
  return bad ? null : restored;
}

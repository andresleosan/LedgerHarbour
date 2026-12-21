import { answerPacketSchema, type QueryRecord } from "./packet.ts";

// La respuesta externa es dato no fiable: o encaja exactamente con una consulta
// pendiente o se rechaza entera, con un código y sin cambiar nada.

export const ANSWER_REJECTIONS = [
  "bad_name",
  "too_large",
  "not_json",
  "bad_schema",
  "id_mismatch",
  "unknown_id",
  "expired",
  "wrong_count",
  "duplicate",
  "disordered",
  "foreign_row",
  "foreign_option",
] as const;
export type AnswerRejection = (typeof ANSWER_REJECTIONS)[number];

export type AnswerCheck =
  | { ok: true; id: string; decisions: { row: string; option: string | null }[] }
  | { ok: false; code: AnswerRejection };

export const ANSWER_FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/;

/**
 * Valida el texto de inbox/<fileName> contra la consulta pendiente con ese id.
 * `pending` es undefined cuando no hay consulta pendiente con ese id.
 */
export function checkAnswer(
  fileName: string,
  raw: string,
  pending: QueryRecord | undefined,
  { now, maxBytes }: { now: Date; maxBytes: number },
): AnswerCheck {
  const name = ANSWER_FILE.exec(fileName);
  if (!name) return { ok: false, code: "bad_name" };
  if (Buffer.byteLength(raw, "utf8") > maxBytes)
    return { ok: false, code: "too_large" };
  let value: unknown;
  try {
    value = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    return { ok: false, code: "not_json" };
  }
  const parsed = answerPacketSchema.safeParse(value);
  if (!parsed.success) return { ok: false, code: "bad_schema" };
  const answer = parsed.data;
  if (answer.id !== name[1]) return { ok: false, code: "id_mismatch" };
  if (!pending || pending.id !== answer.id || pending.state !== "sent")
    return { ok: false, code: "unknown_id" };
  if (Date.parse(pending.expiresAt) <= now.getTime())
    return { ok: false, code: "expired" };
  const rows = pending.rows.map((row) => row.key);
  const seen = new Set<string>();
  for (const decision of answer.decisions) {
    if (seen.has(decision.row)) return { ok: false, code: "duplicate" };
    seen.add(decision.row);
  }
  for (const decision of answer.decisions)
    if (!rows.includes(decision.row)) return { ok: false, code: "foreign_row" };
  if (answer.decisions.length !== rows.length)
    return { ok: false, code: "wrong_count" };
  if (answer.decisions.some((decision, i) => decision.row !== rows[i]))
    return { ok: false, code: "disordered" };
  const options = new Set(pending.options.map((option) => option.key));
  if (
    answer.decisions.some(
      (decision) => decision.option !== null && !options.has(decision.option),
    )
  )
    return { ok: false, code: "foreign_option" };
  return { ok: true, id: answer.id, decisions: answer.decisions };
}

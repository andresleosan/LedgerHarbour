import {
  lineProposalOutputSchema,
  type LineProposalInput,
  type LineProposalOutput,
} from "../contract.ts";
import type { EgressBoundary } from "../egress/boundary.ts";
import { LlmError, type Logger, type PipelineDeps, type Pipelines } from "../types.ts";
import { CATCH_ALL, tableMatch } from "./review.ts";

// Cascada: (a) tabla local de conceptos → (b) modelo local con la lista cerrada →
// (c) solo con las dos llaves en híbrido y una respuesta local dudosa: caché de
// respuestas externas o consulta enmascarada por la carpeta de intercambio.

// The model answers only these; where the answer came from is the reader's to say.
const modelAnswerSchema = lineProposalOutputSchema.pick({
  optionId: true,
  reason: true,
  ruleText: true,
});
type ModelAnswer = ReturnType<typeof modelAnswerSchema.parse>;
const SYSTEM = [
  "You help the owner of a small business in Jersey file one line of their bank statement.",
  "You get the line (date, the bank's description, the amount in pounds; negative is money out), what the owner says it is, and a closed list of options.",
  "Choose the one option that fits best, by its id. Never answer with anything outside the list.",
  "reason: one short sentence for the owner saying what the line is and why that option fits.",
  "ruleText: only when the chosen option is a category, copy from the bank's description, exactly as printed, the shortest part that will recognise the same payee on future lines (leave out card numbers, dates, references and amounts). Otherwise an empty string.",
].join("\n");

async function askModel(
  request: LineProposalInput,
  { llm, ctx }: PipelineDeps,
  options = request.options,
): Promise<ModelAnswer> {
  const ids = request.options.map((option) => option.id);
  const user = [
    `Line: ${request.line.date} | ${JSON.stringify(request.line.description)} | ${(request.line.amountPence / 100).toFixed(2)} GBP`,
    `Owner says: ${JSON.stringify(request.ownerText)}`,
    "Options:",
    ...options.map((option) => `${option.id} | ${option.kind} | ${option.label}`),
  ].join("\n");
  const answer = await llm.completeJson({
    system: `${SYSTEM}\nWrite reason in ${request.locale === "es" ? "Spanish" : "English"}.`,
    user,
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["optionId", "reason", "ruleText"],
      properties: {
        optionId: { type: "string", enum: ids },
        // The same limits the answer is checked against: without them a long
        // reason failed the whole proposal as invalid_answer (measured, once in 46).
        reason: { type: "string", minLength: 1, maxLength: 300 },
        ruleText: { type: "string", maxLength: 200 },
      },
    },
    parse: modelAnswerSchema,
    maxTokens: 400,
    thinking: "off",
    signal: ctx.signal,
  });
  if (!ids.includes(answer.optionId)) throw new LlmError("invalid_answer");
  return answer;
}

/**
 * Criterio de «dudosa» (solo se evalúa con las dos llaves en híbrido):
 *  1. el modelo elige una opción «cajón de sastre» (otros, varios, sin clasificar…), o
 *  2. una segunda pasada con las opciones en orden inverso elige otra opción
 *     (o falla): el modelo no es estable con esa línea.
 */
async function isDoubtful(
  request: LineProposalInput,
  deps: PipelineDeps,
  first: ModelAnswer,
) {
  const chosen = request.options.find((option) => option.id === first.optionId)!;
  if (CATCH_ALL.test(chosen.label)) return true;
  if (request.options.length < 2) return false;
  try {
    const second = await askModel(request, deps, [...request.options].reverse());
    return second.optionId !== first.optionId;
  } catch (error) {
    if (deps.ctx.signal.aborted) throw error;
    return true;
  }
}

const TEXT = {
  table: {
    es: (label: string) => `La descripción coincide con la tabla local de conceptos: «${label}».`,
    en: (label: string) => `The description matches the local concept table: "${label}".`,
  },
  external: {
    es: (label: string) => `Propuesta de la consulta externa enmascarada: «${label}».`,
    en: (label: string) => `Suggested by the masked external query: "${label}".`,
  },
};

export interface ProposalPipelineDeps {
  /** Frontera de salida. Sin ella la cascada es solo local (tabla y modelo). */
  egress?: EgressBoundary;
  logger?: Logger;
}

export function createProposalPipeline(
  { egress, logger }: ProposalPipelineDeps = {},
): Pipelines["line_proposal"] {
  return async (request, deps) => {
    // (a) Tabla local: sin modelo.
    const hit = tableMatch(request.line, request.ownerText, request.options);
    if (hit)
      return {
        optionId: hit.option.id,
        reason: TEXT.table[request.locale](hit.option.label),
        ruleText: "",
        source: "table",
        externalPending: false,
      };
    const external = egress?.allows(request.privacy) ? egress : undefined;
    const guarded = async <T>(work: () => Promise<T>, fallback: T) => {
      try {
        return await work();
      } catch {
        // La carpeta de intercambio no responde o está dañada: se sigue en local.
        logger?.warn("egress_unavailable", { kind: "line_proposal" });
        return fallback;
      }
    };
    const row = { description: request.line.description, amountPence: request.line.amountPence };
    // (c, antes del modelo) Caché externa: si ya hay respuesta, ni siquiera se llama al modelo.
    const seen = external
      ? await guarded(() => external.lookup(request.privacy, row, request.options), {
          status: "miss" as const,
        })
      : { status: "blocked" as const };
    if (seen.status === "answered" && seen.option)
      return {
        optionId: seen.option.id,
        reason: TEXT.external[request.locale](seen.option.label),
        ruleText: "",
        source: "external",
        externalPending: false,
      };
    // (b) Modelo local con la lista cerrada.
    const local = await askModel(request, deps);
    const answer = { ...local, source: "local" as const, externalPending: false };
    if (!external || seen.status === "answered" || seen.status === "unsendable") return answer;
    if (seen.status === "pending") return { ...answer, externalPending: true };
    // (c) Dudosa → se encola la consulta enmascarada; la app vuelve a preguntar más tarde.
    if (!(await isDoubtful(request, deps, local))) return answer;
    const queued = await guarded(() => external.enqueue(request.privacy, row, request.options), {
      status: "unsendable" as const,
    });
    return { ...answer, externalPending: queued.status === "pending" };
  };
}

/** Exportación en modo local: sin frontera de salida, nada puede salir del PC. */
export const proposeLine: Pipelines["line_proposal"] = createProposalPipeline();
export default proposeLine;
export type { LineProposalOutput };

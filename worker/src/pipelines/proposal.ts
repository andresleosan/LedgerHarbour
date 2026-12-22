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
    // Sin texto del dueño (clasificación automática de una línea importada) no se le atribuye nada.
    ...(request.ownerText.trim() ? [`Owner says: ${JSON.stringify(request.ownerText)}`] : []),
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

/** Resultado de la autocomprobación local (segunda pasada con las opciones en orden inverso). */
type SelfCheck = "agree" | "catch_all" | "single" | "disagree" | "failed";

/**
 * Autocomprobación local, siempre (no solo en híbrido):
 *  - «cajón de sastre» (otros, varios, sin clasificar…): no hay segunda pasada;
 *  - una sola opción: no hay nada que comparar;
 *  - si no, una segunda pasada con las opciones en orden inverso: coincide o no (o falla).
 * Es «dudosa» (lo que decide si sale una consulta en híbrido) con cajón de sastre,
 * desacuerdo o fallo de la segunda pasada, igual que antes.
 */
async function selfCheck(
  request: LineProposalInput,
  deps: PipelineDeps,
  first: ModelAnswer,
): Promise<SelfCheck> {
  const chosen = request.options.find((option) => option.id === first.optionId)!;
  if (CATCH_ALL.test(chosen.label)) return "catch_all";
  if (request.options.length < 2) return "single";
  try {
    const second = await askModel(request, deps, [...request.options].reverse());
    return second.optionId === first.optionId ? "agree" : "disagree";
  } catch (error) {
    if (deps.ctx.signal.aborted) throw error;
    return "failed";
  }
}
const doubtful = (check: SelfCheck) => check === "catch_all" || check === "disagree" || check === "failed";

const TEXT = {
  table: {
    es: (label: string) => `La descripción coincide con la tabla local de conceptos: «${label}».`,
    en: (label: string) => `The description matches the local concept table: "${label}".`,
  },
  external: {
    es: (label: string) => `Propuesta de la consulta externa enmascarada: «${label}».`,
    en: (label: string) => `Suggested by the masked external query: "${label}".`,
  },
  /** Frase cerrada cuando la respuesta externa enmascarada y el modelo local no coinciden. */
  disagree: {
    es: (external: string) => `La consulta externa enmascarada proponía «${external}»; se mantiene la propuesta local.`,
    en: (external: string) => `The masked external query suggested "${external}"; the local proposal stands.`,
  },
};

/**
 * Una respuesta externa válida nunca sustituye al modelo local. Si coinciden, se responde
 * `external` (acuerdo `external`); si no, gana la local (vio la descripción completa) con la
 * externa nombrada en una frase cerrada, y sin acuerdo. Una respuesta `null` (ninguna opción
 * encaja, o el dueño rechazó la consulta) tampoco es acuerdo.
 */
function combine(
  request: LineProposalInput,
  local: ModelAnswer,
  option: LineProposalInput["options"][number] | null,
): LineProposalOutput {
  const own = { ...local, source: "local" as const, externalPending: false, agreement: "none" as const };
  if (!option) return own;
  if (option.id === local.optionId)
    return {
      optionId: option.id,
      reason: TEXT.external[request.locale](option.label),
      ruleText: "",
      source: "external",
      externalPending: false,
      agreement: "external",
    };
  const sentence = TEXT.disagree[request.locale](option.label.slice(0, 80));
  const reason = `${local.reason} ${sentence}`;
  return { ...own, reason: reason.length <= 300 ? reason : sentence.slice(0, 300) };
}

export interface ProposalPipelineDeps {
  /** Frontera de salida. Sin ella la cascada es solo local (tabla y modelo). */
  egress?: EgressBoundary;
  logger?: Logger;
  /**
   * Respondedor integrado (Codex): tras entregar una consulta dudosa, se le pide que conteste
   * ya y se espera como mucho lo que él decida. Resuelve sin error pase lo que pase.
   */
  awaitAnswer?: (signal: AbortSignal) => Promise<void>;
}

export function createProposalPipeline(
  { egress, logger, awaitAnswer }: ProposalPipelineDeps = {},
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
        agreement: "table",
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
    const look = () =>
      external
        ? guarded(() => external.lookup(request.privacy, row, request.options), { status: "miss" as const })
        : Promise.resolve({ status: "blocked" as const });
    // (c, antes de decidir) Caché externa: si ya hay respuesta, se compara con el modelo local.
    const seen = await look();
    // (b) Modelo local con la lista cerrada.
    const local = await askModel(request, deps);
    if (seen.status === "answered") return combine(request, local, seen.option);
    const check = await selfCheck(request, deps, local);
    const answer: LineProposalOutput = {
      ...local,
      source: "local",
      externalPending: false,
      agreement: check === "agree" ? "two_pass" : "none",
    };
    if (!external || seen.status === "unsendable") return answer;
    if (seen.status === "pending") return { ...answer, externalPending: true };
    // (c) Dudosa → se encola la consulta enmascarada.
    if (!doubtful(check)) return answer;
    const queued = await guarded(() => external.enqueue(request.privacy, row, request.options), {
      status: "unsendable" as const,
    });
    if (queued.status !== "pending") return answer;
    // Con el respondedor integrado, se espera (acotado) a su respuesta en este mismo trabajo.
    if (awaitAnswer) {
      await awaitAnswer(deps.ctx.signal).catch(() => undefined);
      deps.ctx.signal.throwIfAborted();
      const after = await look();
      if (after.status === "answered") return combine(request, local, after.option);
    }
    // Si no llegó a tiempo, la app vuelve a preguntar más tarde y la recibirá desde la caché.
    return { ...answer, externalPending: true };
  };
}

/** Exportación en modo local: sin frontera de salida, nada puede salir del PC. */
export const proposeLine: Pipelines["line_proposal"] = createProposalPipeline();
export default proposeLine;
export type { LineProposalOutput };

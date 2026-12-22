import {
  lineProposalOutputSchema,
  type LineProposalInput,
  type LineProposalOutput,
} from "../contract.ts";
import type { EgressBoundary, LookupResult } from "../egress/boundary.ts";
import { createSensitiveFinder } from "../egress/cleaner.ts";
import { LlmError, type Logger, type PipelineDeps, type Pipelines } from "../types.ts";
import { CATCH_ALL, tableMatch } from "./review.ts";

// Cascada: (a) tabla local de conceptos → (b) con las dos llaves en híbrido, la fila limpia (sin
// nombres, direcciones ni cuentas) para el intérprete externo, Codex → (c) modelo local con la lista
// cerrada → (d) los dos comparados. En local, solo (a) y (c).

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
 * No decide si sale algo en híbrido: allí se pregunta fuera por toda fila que la tabla no resuelve.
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

const TEXT = {
  table: {
    es: (label: string) => `La descripción coincide con la tabla local de conceptos: «${label}».`,
    en: (label: string) => `The description matches the local concept table: "${label}".`,
  },
  external: {
    es: (label: string) => `Codex y el modelo local eligen lo mismo: «${label}».`,
    en: (label: string) => `Codex and the local model chose the same: "${label}".`,
  },
  /** Frase cerrada cuando Codex y el modelo local no coinciden. */
  disagree: {
    es: (external: string, local: string) => `Codex propone «${external}»; el modelo local proponía «${local}». Elige tú.`,
    en: (external: string, local: string) => `Codex suggests "${external}"; the local model suggested "${local}". You decide.`,
  },
};

/**
 * Codex es el intérprete principal: se equivoca menos que el modelo local. Si los dos eligen lo mismo hay acuerdo
 * `external`; si no, se propone la opción de Codex pero SIN acuerdo, así que la app nunca la coloca sola y decide el
 * dueño. Una respuesta `null` (ninguna opción encaja, o el dueño rechazó la consulta) deja la local, sin acuerdo.
 * De fuera solo llega la clave de una opción: el motivo es una frase cerrada con las etiquetas reales y `ruleText` es
 * el del modelo local, copiado de la descripción real, así que ningún código puede llegar a la app.
 */
function combine(
  request: LineProposalInput,
  local: ModelAnswer,
  option: LineProposalInput["options"][number] | null,
): LineProposalOutput {
  if (!option) return { ...local, source: "local", externalPending: false, agreement: "none" };
  const agree = option.id === local.optionId;
  const own = request.options.find((candidate) => candidate.id === local.optionId)!;
  const short = (label: string) => label.slice(0, 100);
  return {
    optionId: option.id,
    reason: agree
      ? TEXT.external[request.locale](option.label)
      : TEXT.disagree[request.locale](short(option.label), short(own.label)),
    // Reconoce a quien cobra, no la opción: vale para cualquiera de tipo categoría.
    ruleText: option.kind === "category" ? local.ruleText : "",
    source: "external",
    externalPending: false,
    agreement: agree ? "external" : "none",
  };
}

export interface ProposalPipelineDeps {
  /** Frontera de salida. Sin ella la cascada es solo local (tabla y modelo). */
  egress?: EgressBoundary;
  logger?: Logger;
  /**
   * Respondedor integrado (Codex): tras entregar una consulta, se le pide que conteste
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
    const { date, description, amountPence } = request.line;
    const row = { date, description, amountPence };
    const look = () =>
      external
        ? guarded(() => external.lookup(request.privacy, row, request.options), { status: "miss" as const })
        : Promise.resolve({ status: "blocked" as const });
    // (b) Lo externo primero: mientras Codex piensa, trabaja el modelo local.
    let seen: LookupResult = await look();
    let answering: Promise<void> | undefined;
    if (external && seen.status === "miss") {
      const queued = await guarded(
        () =>
          external.enqueue(request.privacy, row, request.options, {
            findSensitive: createSensitiveFinder(deps.llm),
            signal: deps.ctx.signal,
          }),
        { status: "unsendable" as const },
      );
      deps.ctx.signal.throwIfAborted();
      seen = queued;
      // Con el respondedor integrado se espera (acotado) a su respuesta en este mismo trabajo.
      if (queued.status === "pending") answering = awaitAnswer?.(deps.ctx.signal).catch(() => undefined);
    }
    // (c) Modelo local con la lista cerrada.
    const local = await askModel(request, deps);
    if (answering) {
      await answering;
      deps.ctx.signal.throwIfAborted();
      const after = await look();
      if (after.status === "answered") seen = after;
    }
    // (d) Los dos comparados.
    if (seen.status === "answered") return combine(request, local, seen.option);
    const check = await selfCheck(request, deps, local);
    return {
      ...local,
      source: "local",
      // Si no llegó a tiempo, la app puede volver a preguntar más tarde y la recibirá desde la caché.
      externalPending: seen.status === "pending",
      agreement: check === "agree" ? "two_pass" : "none",
    };
  };
}

/** Exportación en modo local: sin frontera de salida, nada puede salir del PC. */
export const proposeLine: Pipelines["line_proposal"] = createProposalPipeline();
export default proposeLine;
export type { LineProposalOutput };

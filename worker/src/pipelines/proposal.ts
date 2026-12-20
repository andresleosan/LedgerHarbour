import {
  lineProposalOutputSchema,
  type LineProposalInput,
  type LineProposalOutput,
} from "../contract.ts";
import { LlmError, type PipelineDeps } from "../types.ts";
// The model answers only these; where the answer came from is the reader's to say.
const modelAnswerSchema = lineProposalOutputSchema.pick({
  optionId: true,
  reason: true,
  ruleText: true,
});
const SYSTEM = [
  "You help the owner of a small business in Jersey file one line of their bank statement.",
  "You get the line (date, the bank's description, the amount in pounds; negative is money out), what the owner says it is, and a closed list of options.",
  "Choose the one option that fits best, by its id. Never answer with anything outside the list.",
  "reason: one short sentence for the owner saying what the line is and why that option fits.",
  "ruleText: only when the chosen option is a category, copy from the bank's description, exactly as printed, the shortest part that will recognise the same payee on future lines (leave out card numbers, dates, references and amounts). Otherwise an empty string.",
].join("\n");
export async function proposeLine(
  request: LineProposalInput,
  { llm, ctx }: PipelineDeps,
): Promise<LineProposalOutput> {
  const ids = request.options.map((option) => option.id);
  const user = [
    `Line: ${request.line.date} | ${JSON.stringify(request.line.description)} | ${(request.line.amountPence / 100).toFixed(2)} GBP`,
    `Owner says: ${JSON.stringify(request.ownerText)}`,
    "Options:",
    ...request.options.map(
      (option) => `${option.id} | ${option.kind} | ${option.label}`,
    ),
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
        reason: { type: "string" },
        ruleText: { type: "string" },
      },
    },
    parse: modelAnswerSchema,
    maxTokens: 400,
    thinking: "off",
    signal: ctx.signal,
  });
  if (!ids.includes(answer.optionId)) throw new LlmError("invalid_answer");
  return { ...answer, source: "local", externalPending: false };
}

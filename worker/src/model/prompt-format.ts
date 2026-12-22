// Prompts written by the reader itself, for models whose own chat template gets in the way of an answer
// that must follow a JSON Schema:
//
//  - Muse Glimmer: its template lets the model write to itself first, and llama-server then either refuses
//    the schema (HTTP 500) or stops applying it. Here the turn is opened as an answer to the user, so the
//    first token already belongs to the JSON.
//  - Gemma 4: it writes its thoughts first even with thinking off, and the schema does not hold them.
//
// The tokens are those of each model's template. Text of a document never becomes a control token.
import type { PromptFormat } from "../types.ts";

export interface PromptParts {
  system: string;
  user: string;
  /** Pictures shown before the text. */
  images: number;
  /** What this start of the engine takes as "a picture goes here". */
  marker: string;
  schema: Record<string, unknown>;
}

/** Breaks everything the model could take as structure, the engine's own picture mark included. */
export function inert(text: string, marker: string) {
  const safe = text
    .replaceAll("<|", "< |")
    .replaceAll("|>", "| >")
    .replace(/<(?=(?:image|video|audio|bos|eos|start_of_turn|end_of_turn|start_of_image|__media)[^<>]{0,64}>)/gi, "< ");
  return marker ? safe.replaceAll(marker, " ") : safe;
}

function muse({ system, user, images, marker, schema }: PromptParts) {
  const head = [
    "You are an open source large language model trained by Meta Superintelligence Labs",
    "Knowledge cutoff: 2026-02-28.",
    inert(system, marker),
    "In your final response to the user's latest message the output must adhere to the following json schema: " +
      inert(JSON.stringify(schema), marker),
    "Reasoning strength: 8.",
    'Use the appropriate recipient for each message:\n\n- "user": messages that end the assistant turn, such as a completed response.\n\n# Valid recipients: "user".',
  ].join("\n\n");
  return (
    `<|start|>system<|message|>${head}<|eot|>` +
    `<|start|>user<|message|>${marker.repeat(images)}${inert(user, marker)}<|eot|>` +
    "<|start|>assistant to=user<|message|>"
  );
}

function gemma({ system, user, images, marker }: PromptParts) {
  return (
    `<|turn>system\n${inert(system, marker)}<turn|>\n` +
    `<|turn>user\n${marker.repeat(images)}${inert(user, marker)}<turn|>\n` +
    "<|turn>model\n"
  );
}

export const writePrompt = (format: PromptFormat, parts: PromptParts) => (format === "muse" ? muse(parts) : gemma(parts));

/** Longest run looked at for an answer that got stuck. */
const TAIL = 240;
/**
 * The model is stuck: the end of its answer is one short piece again and again (":::::", "0 0 0 0"). It would go on
 * until the token limit, and nothing it says after that is worth waiting for.
 */
export function isStuck(text: string) {
  if (text.length < TAIL) return false;
  const tail = text.slice(-TAIL);
  for (let size = 1; size <= 4; size++) if (tail.startsWith(tail.slice(size))) return true;
  return false;
}

import type { PrivacyMode } from "./contract";

/**
 * LH-082: whether the local reader may ask an outside model for a line proposal. "hybrid" only when
 * READER_PRIVACY_MODE=hybrid; anything else keeps every question on the PC. The one place to change when this becomes a
 * business setting.
 */
export function readerPrivacyMode(env: NodeJS.ProcessEnv = process.env): PrivacyMode {
  return env.READER_PRIVACY_MODE?.trim() === "hybrid" ? "hybrid" : "local";
}

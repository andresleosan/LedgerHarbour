import type { Logger, LogFields } from "./types.ts";
const allowed = new Set([
  "jobId",
  "kind",
  "attempt",
  "page",
  "pages",
  "ms",
  "status",
  "failure",
  "tokensPerSecond",
  "freeVramMb",
  "usedVramMb",
  "gpuLayers",
  "version",
]);
export function createLogger(
  write: (line: string) => void,
  now = () => new Date(),
): Logger {
  function log(level: string, event: string, fields: LogFields = {}) {
    const safe = Object.entries(fields).filter(
      ([key, value]) =>
        allowed.has(key) &&
        (typeof value === "number" ||
          (typeof value === "string" && value.length <= 80)),
    );
    write(
      JSON.stringify({
        time: now().toISOString(),
        level,
        event,
        ...Object.fromEntries(safe),
      }),
    );
  }
  return {
    info: (event, fields) => log("info", event, fields),
    warn: (event, fields) => log("warn", event, fields),
  };
}

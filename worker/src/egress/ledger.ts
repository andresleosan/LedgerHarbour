import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { nodeEgressFs, type EgressFs } from "./fs.ts";

// Registro local del dueño, de solo añadir: el paquete exacto que salió, cuándo,
// por qué transporte, por qué motivo y su hash. No es el registro del programa (log.ts).

export const LEDGER_FILE = "registro-salida.jsonl";

const entrySchema = z.strictObject({
  at: z.iso.datetime(),
  id: z.uuid(),
  // folder: la carpeta de intercambio. codex: directo a la CLI de Codex (documentos).
  transport: z.enum(["folder", "codex"]),
  // line: salió la consulta de una línea. document: una parte limpia de un documento.
  // doubtful_local: consulta de la versión 2 (enmascarada), de registros anteriores.
  // withdrawn_local: al volver a local se retiró de outbox/ (packet vacío).
  reason: z.enum(["line", "document", "doubtful_local", "withdrawn_local"]),
  approval: z.enum(["each", "auto"]),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  packet: z.string(),
});
export type EgressEntry = z.infer<typeof entrySchema>;

export function sha256(text: string) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** Las entradas de un trozo del registro. Las líneas dañadas se señalan, no se ocultan. */
function parseEntries(text: string): (EgressEntry | { damaged: true; line: number })[] {
  return text
    .split("\n")
    .filter((line) => line.trim())
    .map((line, i) => {
      try {
        const entry = entrySchema.parse(JSON.parse(line));
        return entry.sha256 === sha256(entry.packet)
          ? entry
          : { damaged: true as const, line: i + 1 };
      } catch {
        return { damaged: true as const, line: i + 1 };
      }
    });
}

export function createEgressLedger(stateDir: string, fs: EgressFs = nodeEgressFs) {
  const path = join(stateDir, LEDGER_FILE);
  return {
    path,
    async append(entry: Omit<EgressEntry, "sha256">) {
      const line = entrySchema.parse({ ...entry, sha256: sha256(entry.packet) });
      await fs.mkdir(stateDir);
      await fs.appendFile(path, JSON.stringify(line) + "\n");
      return line;
    },
    /** Todo lo que ha salido, en orden. Las líneas dañadas se señalan, no se ocultan. */
    async list(): Promise<(EgressEntry | { damaged: true; line: number })[]> {
      let text: string;
      try {
        text = await fs.readFile(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw error;
      }
      return parseEntries(text);
    },
    /** Lo añadido desde el byte `from` (0: todo), solo líneas enteras, y hasta qué byte llega. */
    async since(from: number) {
      const file = await open(path, "r").catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      if (!file) return { entries: [], end: 0 };
      try {
        const { size } = await file.stat();
        const start = from <= size ? from : 0;
        const { buffer, bytesRead } = await file.read(Buffer.alloc(size - start), 0, size - start, start);
        const whole = buffer.subarray(0, buffer.subarray(0, bytesRead).lastIndexOf(10) + 1);
        return { entries: parseEntries(whole.toString("utf8")), end: start + whole.length };
      } finally {
        await file.close();
      }
    },
  };
}

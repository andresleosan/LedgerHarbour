import { selectDocument, withQwen } from "./windows.ts";
import { readFile, stat, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { loadConfig } from "./config.ts";
import { loadPdf } from "./documents/pdf.ts";
import { createLlmClient } from "./model/llm-client.ts";
import { readDocument, type Reading } from "./pipelines/read.ts";
import { prepareReview, classifyLocally } from "./pipelines/review.ts";
import {
  LlmError,
  UnreadableDocumentError,
  type JobFile,
  type LlmClient,
} from "./types.ts";

async function readInput(path: string): Promise<JobFile> {
  const info = await stat(path);
  if (!info.isFile() || info.size > 10 * 1024 * 1024)
    throw new UnreadableDocumentError();
  const bytes = await readFile(path);
  if (bytes.subarray(0, 5).toString("ascii") === "%PDF-")
    return { bytes, mimeType: "application/pdf" };
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
    return { bytes, mimeType: "image/jpeg" };
  throw new UnreadableDocumentError();
}

async function chatReview(session: Awaited<ReturnType<typeof prepareReview>>) {
  console.error(
    "Revisa los conceptos y comparte únicamente el bloque siguiente con ChatGPT. El número de filas y los conceptos son visibles. Nunca adjuntes el original ni el resultado local. Ctrl+C para cancelar.",
  );
  console.log(session.prompt);
  console.error("Pega el JSON de respuesta en una sola línea y pulsa Intro.");
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  try {
    for await (const line of input) {
      if (!line.trim()) continue;
      if (line.length > 150000) break;
      try {
        return session.finish(JSON.parse(line));
      } catch {
        console.error(
          "Respuesta rechazada. Comprueba las referencias y las categorías. Pega el JSON corregido en una sola línea o cancela con Ctrl+C.",
        );
      }
    }
    throw new Error("Cancelled");
  } finally {
    input.close();
  }
}
async function prepare(
  kind: Reading["kind"],
  file: JobFile,
  llm: LlmClient,
  hybrid: boolean,
) {
  const doc = await readDocument(kind, file, llm);
  if (hybrid) return prepareReview(doc, llm);
  return classifyLocally(doc, llm);
}
async function save(
  prepared: Awaited<ReturnType<typeof prepare>>,
  target: string,
) {
  const mode = "finish" in prepared;
  const result = mode ? await chatReview(prepared) : prepared;
  await writeFile(
    target,
    JSON.stringify(
      { ...result, mode: mode ? "chatgpt" : "local", status: "pending_review" },
      null,
      2,
    ),
    { flag: "wx", mode: 0o600 },
  );
  console.error(
    "Borrador privado guardado con los valores originales. Revisa las filas y los importes antes de contabilizar.",
  );
}
const [command, path, configPath, source, target, mode, ...extra] =
  process.argv.slice(2);
try {
  if (command === "windows" && process.platform === "win32") {
    const options = await selectDocument();
    const file = await readInput(options.source);
    const prepared = await withQwen((role) =>
      prepare(options.kind, file, createLlmClient(role), options.hybrid),
    );
    await save(prepared, options.target);
    console.error(options.target);
  } else if (command === "inspect" && path) {
    const file = await readInput(path);
    const pages = await loadPdf(file.bytes);
    console.log(
      JSON.stringify({
        pages: pages.length,
        textPages: pages.filter((page) => page.text !== null).length,
      }),
    );
  } else if (command === "check-config" && path) {
    loadConfig(path);
    console.log("Configuración válida");
  } else if (
    command === "read" &&
    (path === "invoice" || path === "statement") &&
    configPath &&
    source &&
    target &&
    (!mode || mode === "--chatgpt") &&
    !extra.length
  ) {
    const config = loadConfig(configPath);
    const kind = path === "invoice" ? "invoice_read" : "statement_read";
    if (!config.kinds.includes(kind)) throw new Error("Disabled");
    const llm = createLlmClient(config.roles.reader);
    await save(
      await prepare(kind, await readInput(source), llm, mode === "--chatgpt"),
      target,
    );
  } else {
    console.error(
      "lh-reader inspect archivo.pdf | check-config config.json | read invoice|statement config.json original.pdf borrador.json [--chatgpt]",
    );
    process.exitCode = 2;
  }
} catch (error) {
  console.error(
    error instanceof LlmError
      ? "Fallo del lector local: " + error.reason
      : command === "inspect" || error instanceof UnreadableDocumentError
        ? "Documento ilegible o fuera de límites"
        : command === "check-config"
          ? "Configuración inválida"
          : "No se pudo completar la operación. Comprueba el modelo, la entrada y que el archivo de salida sea nuevo.",
  );
  process.exitCode = 1;
}

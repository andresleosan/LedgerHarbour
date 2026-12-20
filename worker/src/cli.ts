import { readFile, stat } from "node:fs/promises";
import { loadConfig } from "./config.ts";
import { loadPdf } from "./documents/pdf.ts";
const [command, path] = process.argv.slice(2);
try {
  if (command === "inspect" && path) {
    if ((await stat(path)).size > 10 * 1024 * 1024) throw new Error();
    const pages = await loadPdf(await readFile(path));
    console.log(
      JSON.stringify({
        pages: pages.length,
        textPages: pages.filter((page) => page.text !== null).length,
      }),
    );
  } else if (command === "check-config" && path) {
    loadConfig(path);
    console.log("Configuración válida");
  } else {
    console.error("lh-reader inspect archivo.pdf | check-config config.json");
    process.exitCode = 2;
  }
} catch {
  console.error(
    command === "inspect"
      ? "PDF ilegible o fuera de límites"
      : "Configuración inválida",
  );
  process.exitCode = 1;
}

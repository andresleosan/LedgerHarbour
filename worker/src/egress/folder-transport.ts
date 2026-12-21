import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { nodeEgressFs, type EgressFs } from "./fs.ts";
import { ANSWER_FILE } from "./inbox.ts";

/**
 * Transporte por carpeta de intercambio. Solo conoce dos subcarpetas:
 * outbox/<id>.json (lo que sale) e inbox/<id>.json (lo que vuelve).
 * No valida contenido: eso lo hace la frontera (boundary.ts) antes y después.
 */
export interface EgressTransport {
  readonly name: "folder";
  /** Deja el paquete de forma atómica: archivo temporal y renombrado. */
  send(id: string, body: string): Promise<void>;
  /** Retira una consulta de outbox/ (respondida, rechazada o caducada). */
  withdraw(id: string): Promise<void>;
  /**
   * Respuestas presentes en inbox/: solo archivos normales llamados `<uuid>.json`. Lo demás
   * (temporales, desktop.ini, carpetas, enlaces) no se lista ni se toca: la carpeta es compartida.
   */
  listAnswers(): Promise<string[]>;
  /** Consultas presentes en outbox/ (`<uuid>.json`), para retirarlas al volver a local. */
  listSent(): Promise<string[]>;
  answerSize(fileName: string): Promise<number>;
  readAnswer(fileName: string): Promise<string>;
  removeAnswer(fileName: string): Promise<void>;
}

export function createFolderTransport(
  exchangeDir: string,
  fs: EgressFs = nodeEgressFs,
): EgressTransport {
  const outbox = join(exchangeDir, "outbox");
  const inbox = join(exchangeDir, "inbox");
  let ready: Promise<void> | undefined;
  const prepare = () =>
    (ready ??= Promise.all([fs.mkdir(outbox), fs.mkdir(inbox)]).then(() => {}));
  return {
    name: "folder",
    async send(id, body) {
      await prepare();
      const temp = join(outbox, `.${id}.${randomBytes(6).toString("hex")}.tmp`);
      await fs.writeFile(temp, body, true);
      try {
        await fs.rename(temp, join(outbox, `${id}.json`));
      } catch (error) {
        await fs.rm(temp);
        throw error;
      }
    },
    async withdraw(id) {
      await fs.rm(join(outbox, `${id}.json`));
    },
    async listAnswers() {
      const out: string[] = [];
      for (const name of await fs.readdir(inbox)) {
        if (!ANSWER_FILE.test(name)) continue;
        if ((await fs.kind(join(inbox, name)).catch(() => "other")) === "file") out.push(name);
      }
      return out;
    },
    async listSent() {
      return (await fs.readdir(outbox)).filter((name) => ANSWER_FILE.test(name));
    },
    answerSize: (fileName) => fs.size(join(inbox, fileName)),
    readAnswer: (fileName) => fs.readFile(join(inbox, fileName)),
    removeAnswer: (fileName) => fs.rm(join(inbox, fileName)),
  };
}

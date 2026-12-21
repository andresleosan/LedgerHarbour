import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { nodeEgressFs, type EgressFs } from "./fs.ts";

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
  /** Nombres de archivo presentes en inbox/ (sin los temporales a medio escribir). */
  listAnswers(): Promise<string[]>;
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
      return (await fs.readdir(inbox)).filter(
        (name) => !name.startsWith(".") && !name.endsWith(".tmp"),
      );
    },
    answerSize: (fileName) => fs.size(join(inbox, fileName)),
    readAnswer: (fileName) => fs.readFile(join(inbox, fileName)),
    removeAnswer: (fileName) => fs.rm(join(inbox, fileName)),
  };
}

import * as fsp from "node:fs/promises";

/** Lo único del sistema de archivos que usa la frontera de salida (inyectable en pruebas). */
export interface EgressFs {
  mkdir(path: string): Promise<void>;
  writeFile(path: string, data: string, exclusive?: boolean): Promise<void>;
  appendFile(path: string, data: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  readFile(path: string): Promise<string>;
  readdir(path: string): Promise<string[]>;
  size(path: string): Promise<number>;
  /** Sin seguir enlaces: solo "file" es un archivo normal. */
  kind(path: string): Promise<"file" | "other" | "missing">;
  rm(path: string): Promise<void>;
}

export const nodeEgressFs: EgressFs = {
  async mkdir(path) {
    await fsp.mkdir(path, { recursive: true, mode: 0o700 });
  },
  async writeFile(path, data, exclusive = false) {
    await fsp.writeFile(path, data, {
      encoding: "utf8",
      mode: 0o600,
      flag: exclusive ? "wx" : "w",
    });
  },
  async appendFile(path, data) {
    await fsp.appendFile(path, data, { encoding: "utf8", mode: 0o600 });
  },
  rename: (from, to) => fsp.rename(from, to),
  readFile: (path) => fsp.readFile(path, "utf8"),
  async readdir(path) {
    try {
      return await fsp.readdir(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  },
  async size(path) {
    return (await fsp.stat(path)).size;
  },
  async kind(path) {
    try {
      return (await fsp.lstat(path)).isFile() ? "file" : "other";
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return "missing";
      throw error;
    }
  },
  async rm(path) {
    // Nunca recursivo (una carpeta ajena no se borra); en Windows, reintento breve si está ocupado.
    await retryTransient(() => fsp.rm(path, { force: true }));
  },
};

/** Códigos con los que Windows rechaza un momento un renombrado o un borrado (antivirus, indexador). */
const TRANSIENT = new Set(["EPERM", "EBUSY", "EACCES"]);
const RETRY_DELAYS_MS = [10, 20, 40, 80, 160, 320];

async function retryTransient<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      if (!TRANSIENT.has(code) || attempt >= RETRY_DELAYS_MS.length) throw error;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
    }
  }
}

/** Renombra; si Windows lo impide un momento (EPERM/EBUSY/EACCES), lo reintenta brevemente. */
export function renameWithRetry(fs: EgressFs, from: string, to: string) {
  return retryTransient(() => fs.rename(from, to));
}

/**
 * Escritura atómica: todo al temporal y luego renombrado al destino. Si el renombrado falla del
 * todo, el temporal se borra y se lanza el error original: nunca queda un `.tmp` a medias.
 */
export async function writeAtomic(
  fs: EgressFs,
  temp: string,
  target: string,
  data: string,
  exclusive = false,
) {
  try {
    await fs.writeFile(temp, data, exclusive);
    await renameWithRetry(fs, temp, target);
  } catch (error) {
    // Con `exclusive`, EEXIST significa que el temporal no es nuestro: no se toca.
    if (!(exclusive && (error as NodeJS.ErrnoException).code === "EEXIST"))
      await fs.rm(temp).catch(() => {});
    throw error;
  }
}

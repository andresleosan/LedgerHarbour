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
    await fsp.rm(path, { force: true });
  },
};

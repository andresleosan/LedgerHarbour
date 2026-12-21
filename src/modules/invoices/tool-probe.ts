import { execFile } from "node:child_process";

/**
 * LH-082: whether a command-line tool the app reads with (Tesseract, Poppler, ImageMagick) is installed here. A machine
 * without them (a PC set up only for the local reader) must say so in words, not fail with a generic error. Each answer
 * is kept for a minute, so asking costs one quick `--version` at most once a minute per tool.
 */
const REMEMBER_MS = 60_000;
const PROBE_TIMEOUT_MS = 5_000;
const answers = new Map<string, { available: boolean; at: number }>();

/** Runs the tool and says whether it could be started at all. */
export type ToolRunner = (command: string, args: readonly string[]) => Promise<boolean>;

/**
 * Only "not found" (or not runnable) counts as missing: some versions of Poppler answer `-v` with a non-zero exit, and
 * a tool that started is installed whatever it answered.
 */
const runTool: ToolRunner = (command, args) => new Promise((resolve) => {
  execFile(command, [...args], {
    timeout: PROBE_TIMEOUT_MS,
    killSignal: "SIGKILL",
    maxBuffer: 64 * 1024,
    windowsHide: true,
    env: { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH, ...(process.platform === "win32" ? { SystemRoot: process.env.SystemRoot } : {}) },
  }, (error: Error | null) => {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    resolve(!(code === "ENOENT" || code === "EACCES" || code === "ENOTDIR"));
  });
});

export async function toolAvailable(command: string, args: readonly string[], run: ToolRunner = runTool, now: () => number = Date.now): Promise<boolean> {
  const key = `${command} ${args.join(" ")}`;
  const known = answers.get(key);
  if (known && now() - known.at < REMEMBER_MS) return known.available;
  let available: boolean;
  try {
    available = await run(command, args);
  } catch {
    available = false;
  }
  answers.set(key, { available, at: now() });
  return available;
}

/** For tests: forget what was found. */
export function forgetToolAnswers(): void {
  answers.clear();
}

/** ImageMagick 6 on the server is `convert`; on Windows `convert` is a system tool, and ImageMagick 7 is `magick`. */
export function imageMagickCommand(platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? "magick" : "convert";
}

/** Whether ImageMagick, which turns a photo upright and into a JPEG, is installed. */
export function imageConverterAvailable(run?: ToolRunner): Promise<boolean> {
  return toolAvailable(imageMagickCommand(), ["-version"], run);
}

/**
 * Whether the basic reader (Tesseract, LocalOcrProvider) can read a paper of this type here: Tesseract itself, plus
 * Poppler for a PDF or ImageMagick for a photo.
 */
export async function basicReaderAvailable(mimeType: string, run?: ToolRunner): Promise<boolean> {
  if (!(await toolAvailable("tesseract", ["--version"], run))) return false;
  if (mimeType === "application/pdf") return (await toolAvailable("pdfinfo", ["-v"], run)) && (await toolAvailable("pdftoppm", ["-v"], run));
  return imageConverterAvailable(run);
}

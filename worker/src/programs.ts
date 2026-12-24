import { execFile, type ExecFileOptions } from "node:child_process";

/**
 * execFile that always answers through `done`. When Windows refuses to start a program (EPERM: an antivirus, a policy)
 * Node throws on the spot instead, and out of a timer or an event that would end the reader.
 */
export function runProgram(file: string, args: string[], options: ExecFileOptions, done: (error: Error | null, stdout: string, stderr: string) => void) {
  try {
    execFile(file, args, { ...options, encoding: "utf8" }, done);
  } catch (error) {
    done(error as Error, "", "");
  }
}

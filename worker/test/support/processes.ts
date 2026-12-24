import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const windows = process.platform === "win32";
/** A program that ends at once, whatever it is told. */
export const endsAtOnce = () => (windows ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "where.exe") : "/bin/false");
/** A program the system refuses to start, as an antivirus or a policy would: Windows with EPERM, on the spot. */
export function blockedProgram(): string {
  const path = join(mkdtempSync(join(tmpdir(), "lh-blocked-")), windows ? "blocked.exe" : "blocked");
  copyFileSync(endsAtOnce(), path);
  if (windows) execFileSync("icacls", [path, "/deny", "*S-1-1-0:(X)"], { stdio: "ignore" });
  else chmodSync(path, 0o600);
  return path;
}

/** Ids of the processes a process has started whose command line says `argument`. */
export function childrenOf(parent: number, argument: string): number[] {
  const list =
    process.platform === "win32"
      ? execFileSync("powershell", ["-NoProfile", "-Command", `Get-CimInstance Win32_Process -Filter "ParentProcessId=${parent}" | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }`], { encoding: "utf8" })
      : execFileSync("ps", ["-eo", "pid=,ppid=,args="], { encoding: "utf8" }).split("\n").filter((line) => line.trim().split(/\s+/)[1] === String(parent)).join("\n");
  return list.split(/\r?\n/).filter((line) => line.includes(argument)).map((line) => Number(line.trim().split(/\s+/)[0]));
}

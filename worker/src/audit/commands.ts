// `audit` and `audit-check`: they only read, so they work with the reader running or not.
import * as fsp from "node:fs/promises";
import { join } from "node:path";
import type { Io } from "../commands.ts";
import type { ReaderConfig } from "../types.ts";
import { AUDIT_DIR } from "./chain.ts";
import { loadAudit, type AuditCheck } from "./check.ts";
import { dayStart } from "./day.ts";
import { checkEs, describe, toCsv } from "./text.ts";
import { inRange } from "./view.ts";

type Config = Pick<ReaderConfig, "dataDir" | "egress">;
export const auditDir = (config: Pick<ReaderConfig, "dataDir">) => join(config.dataDir, AUDIT_DIR);

function printCheck(check: AuditCheck, io: Io) {
  const { title, problems, notes } = checkEs(check);
  io.err(`Estado del historial: ${title}.`);
  for (const text of problems) io.err("  ! " + text);
  for (const text of notes) io.err("  · " + text);
}

export interface AuditFlags {
  from: string | null;
  to: string | null;
  csv: string | null;
  json: string | null;
}
/** Lists what was done, or writes it to a new file. Exit 1 when the history is damaged. */
export async function auditCommand(config: Config, flags: AuditFlags, io: Io) {
  for (const day of [flags.from, flags.to])
    if (day !== null && dayStart(day) === null) {
      io.err("Escribe las fechas como AAAA-MM-DD, por ejemplo 2026-12-31.");
      return 2;
    }
  const { records, check } = await loadAudit(auditDir(config), config.egress.stateDir);
  const found = inRange(records, { ...(flags.from ? { from: flags.from } : {}), ...(flags.to ? { to: flags.to } : {}) });
  for (const [path, text] of [
    [flags.csv, () => toCsv(found)],
    [flags.json, () => JSON.stringify({ schema: "lh-reader-audit/1", exportedAt: new Date().toISOString(), from: flags.from, to: flags.to, check, records: found }, null, 2) + "\n"],
  ] as const) {
    if (!path) continue;
    try {
      // Never over another file: an earlier export is evidence too.
      await fsp.writeFile(path, text(), { flag: "wx", mode: 0o600 });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      io.err(code === "EEXIST" ? "Ese archivo ya existe y no se sobrescribe. Elige otro nombre." : "No se pudo escribir el archivo indicado.");
      return 1;
    }
    io.err(`${found.length} anotación(es) guardadas en ${path}`);
  }
  if (!flags.csv && !flags.json) {
    if (!found.length) io.err("No hay anotaciones en esas fechas.");
    for (const record of found) {
      const item = describe(record);
      io.out(`--- ${item.seq} · ${item.at} · ${item.title}`);
      for (const line of item.lines) io.out("  " + line);
      io.out(`  ${item.reader}.`);
    }
  }
  printCheck(check, io);
  return check.ok ? 0 : 1;
}

/** Checks the chain and both logs against each other. Exit 1 on any damage. */
export async function auditCheckCommand(config: Config, io: Io) {
  const { check } = await loadAudit(auditDir(config), config.egress.stateDir);
  io.out(`Anotaciones: ${check.records}` + (check.first ? `, del ${check.first} al ${check.last}` : ""));
  io.out(`Paquetes en el registro de salida: ${check.ledger.packets}`);
  printCheck(check, io);
  return check.ok ? 0 : 1;
}

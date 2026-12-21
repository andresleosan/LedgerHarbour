import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { z } from "zod";

const HOUR = 3600000;
const DAY = 24 * HOUR;
const dir = z.string().trim().min(1).max(400);

/**
 * Lo que el lector permite que salga del PC. Es la primera llave: la segunda es
 * `privacy` en cada petición. Con cualquiera de las dos en "local" no sale nada.
 */
export const egressConfigSchema = z.strictObject({
  mode: z.enum(["local", "hybrid"]).default("local"),
  /** "each": cada paquete espera aprobación. "auto": sale directamente. */
  approval: z.enum(["each", "auto"]).default("each"),
  /** Carpeta que vigila la tarea externa: solo outbox/ e inbox/. */
  exchangeDir: dir.optional(),
  /** Carpeta privada del lector: pendientes, rechazadas, caché y registro. */
  stateDir: dir.optional(),
  /** Nombres propios que nunca salen (negocio, dueño, clientes, proveedores privados). */
  privateNames: z.array(z.string().trim().min(2).max(120)).max(500).default([]),
  queryTtlHours: z.int().min(1).max(24 * 14).default(24),
  cacheTtlDays: z.int().min(1).max(90).default(14),
  draftTtlDays: z.int().min(1).max(366).default(30),
  maxAnswerBytes: z.int().min(256).max(1048576).default(65536),
});

export interface EgressConfig {
  mode: "local" | "hybrid";
  approval: "each" | "auto";
  exchangeDir: string;
  stateDir: string;
  privateNames: string[];
  queryTtlMs: number;
  cacheTtlMs: number;
  draftTtlMs: number;
  maxAnswerBytes: number;
}

/** %LOCALAPPDATA%\LedgerHarbour en Windows; ~/.local/share/LedgerHarbour en otros sistemas. */
export function appDataDir(env: NodeJS.ProcessEnv = process.env) {
  return env.LOCALAPPDATA
    ? join(env.LOCALAPPDATA, "LedgerHarbour")
    : join(homedir(), ".local", "share", "LedgerHarbour");
}

/**
 * Valida la sección de salida de la configuración. `baseDir` es la carpeta del
 * JSON de configuración: las rutas relativas parten de ahí.
 */
export function parseEgressConfig(
  raw: unknown,
  baseDir = process.cwd(),
  env: NodeJS.ProcessEnv = process.env,
): EgressConfig {
  const value = egressConfigSchema.parse(raw ?? {});
  // Sin nadie que mire cada paquete, la lista local de nombres es la red mínima.
  if (value.approval === "auto" && value.privateNames.length === 0)
    throw new Error(
      'egress.approval "auto" needs at least one egress.privateNames entry (the business, the owner and anyone whose name must never leave); use "each" to approve every query by hand',
    );
  const at = (path: string | undefined, fallback: string) =>
    path ? (isAbsolute(path) ? path : resolve(baseDir, path)) : fallback;
  const exchangeDir = at(value.exchangeDir, join(appDataDir(env), "Intercambio"));
  const stateDir = at(value.stateDir, join(appDataDir(env), "Salida"));
  // Lo que vea la tarea externa no puede contener la carpeta privada ni al revés.
  const a = resolve(exchangeDir).toLowerCase();
  const b = resolve(stateDir).toLowerCase();
  const inside = (x: string, y: string) =>
    x === y || !relative(y, x).startsWith("..") && !isAbsolute(relative(y, x));
  if (inside(a, b) || inside(b, a))
    throw new Error("exchangeDir and stateDir must be separate folders");
  return {
    mode: value.mode,
    approval: value.approval,
    exchangeDir,
    stateDir,
    privateNames: value.privateNames,
    queryTtlMs: value.queryTtlHours * HOUR,
    cacheTtlMs: value.cacheTtlDays * DAY,
    draftTtlMs: value.draftTtlDays * DAY,
    maxAnswerBytes: value.maxAnswerBytes,
  };
}

export const DEFAULT_EGRESS_CONFIG: EgressConfig = parseEgressConfig({});

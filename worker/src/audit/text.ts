// The history in plain Spanish, for the screen, the local page and the exports.
import { INDEPENDENT, LOCAL_MODEL, PROGRAM } from "../double/steps.ts";
import { RESPONDER_PROBLEM_ES } from "../egress/codex-responder.ts";
import type { AuditCheck } from "./check.ts";
import type { ChainProblem } from "./chain.ts";
import type { AuditBody, AuditRecord, StepRecord } from "./record.ts";

type Job = Extract<AuditBody, { type: "job" }>;

const KIND_ES = { line_proposal: "Propuesta de categoría", invoice_read: "Factura o recibo", statement_read: "Extracto" } as const;
const RESULT_ES = { ok: "Entregado a LedgerHarbour", failed: "No se pudo completar", not_delivered: "No entregado: LedgerHarbour no aceptó el resultado o ya había dado el trabajo a otro lector" } as const;
const FAILURE_ES: Record<string, string> = {
  refused: "el modelo no quiso responder",
  cut_off: "la respuesta quedó cortada",
  invalid_answer: "la respuesta no se entendía",
  model_unavailable: "el modelo no estaba disponible",
  unreadable: "el documento no se pudo leer",
  internal: "error del lector",
  not_cleaned: "no se pudo asegurar que quedara limpio, así que no se envió",
  foreign_code: "la respuesta no respetó los códigos que ocultan los datos",
};
const HIDDEN_ES: Record<string, [string, string]> = {
  PERSONA: ["nombre", "nombres"],
  DIRECCION: ["dirección", "direcciones"],
  CUENTA: ["cuenta", "cuentas"],
  TARJETA: ["tarjeta", "tarjetas"],
  EMAIL: ["correo", "correos"],
  TEL: ["teléfono", "teléfonos"],
  DOCUMENTO: ["documento de identidad", "documentos de identidad"],
  OTRO: ["dato de otro tipo", "datos de otro tipo"],
};
const FIELD_ES: Record<string, string> = {
  supplier: "proveedor", supplierGstNumber: "número de GST", invoiceNumber: "número de factura", invoiceDate: "fecha", dueDate: "vencimiento",
  subtotal: "subtotal", taxAmount: "GST", total: "total", currencyReference: "moneda", document: "documento", paper: "tipo de papel",
  "paper.kind": "tipo de papel", "paper.payment": "pago", bankName: "banco", accountNumber: "cuenta", periodStart: "inicio del periodo",
  periodEnd: "fin del periodo", openingBalance: "saldo inicial", closingBalance: "saldo final", optionId: "categoría", lines: "líneas", pages: "páginas",
  description: "descripción", quantity: "cantidad", net: "neto", gst: "GST", date: "fecha", amount: "importe", balance: "saldo",
};
const SETTING_ES: Record<string, string> = { mode: "modo", approval: "aprobación", responder: "quién contesta", responderModel: "modelo externo", models: "modelos locales" };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
function list(items: readonly string[]) {
  const unique = [...new Set(items)];
  return unique.length < 2 ? unique.join("") : unique.slice(0, -1).join(", ") + " y " + unique.at(-1);
}
/** "lines[2].net" is «línea 3 (neto)». */
function fieldEs(name: string) {
  if (FIELD_ES[name]) return FIELD_ES[name];
  return name
    .split(".")
    .map((part) => {
      const at = /^(lines|pages)\[(\d+)\]$/.exec(part);
      return at ? `${at[1] === "lines" ? "línea" : "página"} ${Number(at[2]) + 1}` : `(${FIELD_ES[part] ?? part})`;
    })
    .join(" ");
}
const fieldsEs = (names: readonly string[]) => list(names.map(fieldEs));
const byEs = (step: StepRecord) => (step.by === null ? "un modelo sin nombre válido" : (NAMES_ES[step.by] ?? step.by));
/** What the steps call things whose real name was not known. */
const NAMES_ES: Record<string, string> = { [PROGRAM]: "el programa", [LOCAL_MODEL]: "el modelo local", [INDEPENDENT]: "el lector independiente" };
const placeEs = (step: StepRecord) => (step.where === "local" ? "en este PC" : "fuera de este PC");
const whyEs = (code: string | undefined) => (code ? `: ${FAILURE_ES[code] ?? (RESPONDER_PROBLEM_ES as Record<string, string>)[code] ?? code}` : "");
export function hiddenEs(hidden: Record<string, number>) {
  const parts = Object.entries(HIDDEN_ES).flatMap(([kind, [one, many]]) => (hidden[kind] ? plural(hidden[kind], one, many) : []));
  return parts.length ? parts.join(", ") : "ninguno";
}
/** The built-in responder is OpenAI's; its own name is kept beside it. */
const serviceEs = (step: StepRecord) => (/codex|gpt|openai/i.test(step.by ?? "") ? `OpenAI (ChatGPT, con ${step.by})` : byEs(step));

function stepEs(step: StepRecord, sends: boolean): string[] {
  const failed = step.ok ? "" : ` No terminó bien${whyEs(step.failure)}.`;
  const out: string[] = [];
  switch (step.step) {
    case "read":
      out.push(step.ok ? `Leído por ${byEs(step)} ${placeEs(step)}.` : `${byEs(step)} intentó leerlo ${placeEs(step)}.${failed}`);
      break;
    case "copy_text":
      out.push(`Texto de la imagen copiado por ${byEs(step)} ${placeEs(step)}.${failed}`);
      break;
    case "find_private":
      out.push(`Datos privados buscados por ${byEs(step)} ${placeEs(step)}.${failed}`);
      break;
    case "send": {
      const packets = step.packets ?? [];
      if (packets.length)
        out.push(`Enviado a ${serviceEs(step)}: ${plural(packets.length, "paquete", "paquetes")} de texto limpio, ${packets.length === 1 ? "huella" : "huellas"} ${packets.map((p) => p.sha256).join(", ")}.${failed}`);
      else if (step.failure === "blocked") out.push(`La última comprobación impidió enviar una parte a ${serviceEs(step)}: no salió.`);
      else out.push(`Consulta a ${serviceEs(step)} sin ningún paquete anotado.${failed}`);
      break;
    }
    case "compare":
      out.push(`Lecturas comparadas por ${byEs(step)}${step.fields?.length ? ": " + fieldsEs(step.fields) : ""}.${failed}`);
      break;
    case "recheck":
      out.push(`Prueba añadida por ${byEs(step)}${step.fields?.length ? " sobre " + fieldsEs(step.fields) : ""}.${failed}`);
      break;
  }
  if (step.hidden) out.push(`${sends ? "Tapados antes de salir" : "Datos privados encontrados"}: ${hiddenEs(step.hidden)}.`);
  if (step.settled?.length) out.push(`Quedó resuelto: ${fieldsEs(step.settled)}.`);
  if (step.omitted) out.push(`En ese paso hubo ${plural(step.omitted, "dato que no se pudo anotar", "datos que no se pudieron anotar")}.`);
  return out;
}

const packetsOf = (job: Job) => job.steps.flatMap((step) => step.packets ?? []);
function jobEs(job: Job): string[] {
  const out: string[] = [];
  const external = packetsOf(job).length > 0;
  if (job.document)
    out.push(`Documento: ${job.document.mimeType === "application/pdf" ? "PDF" : "imagen JPEG"} de ${job.document.bytes} bytes, huella ${job.document.sha256}.`);
  out.push(job.privacy === "local" ? "Modo del trabajo: solo local." : "Modo del trabajo: híbrido.");
  if (job.model && !job.steps.some((step) => step.by === job.model)) out.push(`Modelo local para este trabajo: ${job.model}.`);
  for (const step of job.steps) out.push(...stepEs(step, external));
  if (!external)
    out.push(
      job.privacy === "local"
        ? "Nada de este trabajo salió de este PC."
        : "Este trabajo no anotó ningún envío. Todo lo que sale tiene además su propia anotación en esta lista.",
    );
  if (job.outcome) {
    if (job.outcome.forPerson.length) out.push(`Para que lo decida una persona: ${fieldsEs(job.outcome.forPerson)}.`);
    else if (job.outcome.result === "ok" && job.kind === "invoice_read") out.push("Ningún dato quedó en duda entre las lecturas.");
    out.push(RESULT_ES[job.outcome.result] + whyEs(job.outcome.failure ?? undefined) + ".");
  } else out.push("El lector se cerró antes de terminar este trabajo.");
  if (job.omitted) out.push(`Hubo ${plural(job.omitted, "cosa que no se pudo anotar", "cosas que no se pudieron anotar")} tal como llegó.`);
  return out;
}

export interface AuditItem {
  seq: number;
  at: string;
  type: AuditBody["type"];
  title: string;
  /** What happened, one sentence per line. */
  lines: string[];
  /** Short result for the list. */
  summary: string;
  /** Which program wrote it. */
  reader: string;
  hash: string;
}

const RECOVERED_ES = {
  torn: "La última línea estaba cortada, por ejemplo por un apagón. Se conserva como quedó y el historial siguió en la siguiente.",
  damaged: "La última línea estaba cambiada o dañada. Se conserva como quedó y el historial siguió desde la última línea buena.",
  missing_tail: "Faltaban las últimas anotaciones. El historial siguió dejando el hueco en la numeración.",
  head_mismatch: "La última anotación no era la que el lector había escrito.",
} as const;
const OF_ES = { start: "un arranque", stop: "una parada", job: "un trabajo", packet: "un envío" } as const;

export function describe({ seq, at, reader, hash, body }: AuditRecord): AuditItem {
  const item = (title: string, summary: string, lines: string[]): AuditItem => ({
    seq, at, type: body.type, title, summary, lines, hash,
    reader: `Lector ${reader.version}, contrato ${reader.contract}` + (reader.commit ? `, versión del código ${reader.commit.slice(0, 12)}` : "") + (reader.program ? `, huella del programa ${reader.program.slice(0, 16)}` : ""),
  });
  switch (body.type) {
    case "job": {
      const sent = packetsOf(body).length;
      const where = sent ? `${plural(sent, "paquete enviado", "paquetes enviados")}` : body.privacy === "local" ? "Todo en este PC" : "Sin envíos anotados";
      const person = body.outcome?.forPerson.length ?? 0;
      return item(KIND_ES[body.kind], where + (body.outcome?.result === "ok" ? "" : " · No terminó bien") + (person ? ` · ${plural(person, "dato", "datos")} para una persona` : ""), [
        `Trabajo ${body.jobId}, intento ${body.attempt}.`,
        ...jobEs(body),
      ]);
    }
    case "packet":
      if (body.reason === "withdrawn_local")
        return item("Consulta retirada", "Modo local", [`Al volver a modo local se retiró de la carpeta de intercambio la consulta ${body.packetId}.`]);
      return item("Salida de texto limpio", body.to === "openai" ? "A OpenAI (ChatGPT)" : "A la carpeta de intercambio", [
        `Salió ${body.reason === "document" ? "una parte de un documento" : "la consulta de una línea de extracto"} con los datos privados tapados, el ${body.leftAt} (hora UTC).`,
        body.to === "openai" ? "Destino: OpenAI (ChatGPT), con la cuenta del dueño." : "Destino: carpeta de intercambio, para quien conteste desde fuera del lector.",
        `Aprobación: ${body.approval === "each" ? "una persona aprobó este envío" : "automática, según la configuración"}.`,
        `Paquete ${body.packetId}, huella ${body.sha256}. El texto exacto está en el registro de salida.`,
      ]);
    case "start": {
      const { settings, changed } = body;
      return item("Lector encendido", (settings.mode === "local" ? "Modo solo local" : "Modo híbrido") + (changed?.length ? " · Configuración cambiada" : ""), [
        settings.mode === "local"
          ? "Modo: solo local. Nada puede salir de este PC."
          : `Modo: híbrido, con aprobación ${settings.approval === "each" ? "de cada envío" : "automática"}.`,
        settings.responder === "codex" && settings.mode === "hybrid"
          ? `Contesta fuera de este PC: OpenAI (ChatGPT)${settings.responderModel ? ", modelo " + settings.responderModel : ""}.`
          : "Ningún servicio externo contesta desde el lector.",
        `Modelos locales: ${settings.models.length ? list(settings.models) : "sin anotar"}.`,
        changed === null ? "Primera anotación de la configuración." : changed.length ? `Cambió desde el arranque anterior: ${list(changed.map((name) => SETTING_ES[name] ?? name))}.` : "Sin cambios desde el arranque anterior.",
      ]);
    }
    case "stop":
      return item("Lector apagado", "", ["El lector se cerró bien."]);
    case "incomplete":
      return item("Anotación incompleta", "Revisar", [
        `Hubo ${OF_ES[body.of]} que no se pudo anotar entero, porque traía algo que aquí no se admite.` + (body.jobId ? ` Trabajo ${body.jobId}.` : ""),
      ]);
    case "recovered":
      return item("Aviso del historial", body.problem === "torn" ? "Línea cortada" : "Revisar", [RECOVERED_ES[body.problem]]);
  }
}

// ------------------------------------------------------------------ check

function chainEs({ code, file, line, count }: ChainProblem) {
  const at = file ? `${file}, línea ${line}: ` : "";
  const n = count ?? 0;
  const text = {
    changed: "la anotación está cambiada o dañada",
    missing: `${n === 1 ? "falta 1 anotación" : `faltan ${n} anotaciones`} ${file ? "antes de esta" : "al final del historial"}`,
    moved: "la anotación está repetida o fuera de su sitio",
    broken_link: "la anotación no continúa la anterior: una de las dos se cambió",
    unknown_format: "la anotación tiene un formato que esta versión no conoce",
    cut_end: "la última anotación no era la que el lector había escrito",
  }[code];
  return at + text + ".";
}
const LEDGER_ES = {
  ledger_damaged: "hay una línea dañada o cambiada en el registro de salida",
  packet_without_record: "salió un paquete que no está en el historial",
  record_without_packet: "el historial anota una salida que no está igual en el registro de salida",
  job_packet_unknown: "un trabajo nombra un paquete que no está igual en el registro de salida",
} as const;

export function checkEs(check: AuditCheck): { title: string; problems: string[]; notes: string[] } {
  const { ledger } = check;
  const problems = [
    ...check.problems.map(chainEs),
    ...ledger.problems.map(({ code, packet, line }) => LEDGER_ES[code] + (packet ? ` (paquete ${packet})` : line ? ` (línea ${line})` : "") + "."),
  ].map((text) => text.charAt(0).toUpperCase() + text.slice(1));
  const notes = check.notices.map(({ code, file, line }) =>
    code === "torn"
      ? `${file}, línea ${line}: quedó a medias, por ejemplo por un apagón. No es un cambio posterior.`
      : "Falta el archivo ultimo.json. Sin él no se puede saber si se quitaron las últimas anotaciones.",
  );
  if (ledger.before) notes.push(`${plural(ledger.before, "paquete salió", "paquetes salieron")} antes de que existiera este historial («anterior al historial»). Están en el registro de salida.`);
  if (ledger.pending) notes.push(`${plural(ledger.pending, "paquete está", "paquetes están")} en el registro de salida y se anotará aquí cuando el lector esté en marcha.`);
  return {
    title: problems.length ? "Hay algo que revisar" : check.records ? "Completo, sin cambios" : "Todavía no hay nada anotado",
    problems,
    notes,
  };
}

// -------------------------------------------------------------------- csv

const COLUMNS = [
  "numero", "fecha", "anotacion", "resumen", "detalle", "trabajo", "tipo", "intento", "modo", "negocio", "documento_sha256", "documento_bytes", "documento_formato",
  "modelos_locales", "servicios_externos", "datos_tapados", "paquetes", "paquetes_sha256", "para_persona", "resultado", "fallo", "lector", "programa", "hash_anterior", "hash",
] as const;
function cell(value: string | number | null | undefined) {
  let text = value === null || value === undefined ? "" : String(value);
  // A spreadsheet would run it as a formula.
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return /[;"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
/** With semicolons and a mark at the start, as Excel opens it in Spanish. */
export function toCsv(records: readonly AuditRecord[]) {
  const rows = records.map((record) => {
    const item = describe(record);
    const { body } = record;
    const job = body.type === "job" ? body : null;
    const packet = body.type === "packet" ? body : null;
    const names = (where: string) => list((job?.steps ?? []).filter((s) => s.where === where && s.by && s.by !== PROGRAM).map((s) => s.by!));
    const row: Record<(typeof COLUMNS)[number], string | number | null | undefined> = {
      numero: record.seq, fecha: record.at, anotacion: item.title, resumen: item.summary, detalle: item.lines.join(" "),
      trabajo: job?.jobId, tipo: job?.kind, intento: job?.attempt,
      modo: body.type === "start" ? body.settings.mode : job?.privacy, negocio: job?.scope,
      documento_sha256: job?.document?.sha256, documento_bytes: job?.document?.bytes, documento_formato: job?.document?.mimeType,
      modelos_locales: body.type === "start" ? list(body.settings.models) : names("local") || job?.model,
      servicios_externos: packet ? packet.to : names("external"),
      datos_tapados: job?.steps.flatMap((s) => (s.hidden ? hiddenEs(s.hidden) : [])).join(" / "),
      paquetes: packet ? packet.packetId : job && packetsOf(job).map((p) => p.id).join(" "),
      paquetes_sha256: packet ? packet.sha256 : job && packetsOf(job).map((p) => p.sha256).join(" "),
      para_persona: job?.outcome?.forPerson.join(" "), resultado: job ? (job.outcome?.result ?? "interrupted") : null, fallo: job?.outcome?.failure,
      lector: record.workerId, programa: item.reader, hash_anterior: record.prev, hash: record.hash,
    };
    return COLUMNS.map((name) => cell(row[name])).join(";");
  });
  return "\uFEFF" + [COLUMNS.join(";"), ...rows].join("\r\n") + "\r\n";
}

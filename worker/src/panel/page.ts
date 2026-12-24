// The local page as text: the program ships as one bundle, without loose files.
// Everything that comes from a document reaches the page through text nodes; the
// policy below makes the browser refuse innerHTML and any script but this one.
import { createHash } from "node:crypto";

const CSS = String.raw`
:root {
  color-scheme: light dark;
  --bg: #f7f8f5; --surface: #ffffff; --sunken: #eef3f1; --ink: #17313b; --muted: #49636b; --inverse: #ffffff;
  --brand: #0b7772; --brand-strong: #075b57; --brand-soft: #d9eeea; --border: #cbd9d5; --control: #5f7a75;
  --danger: #a63a2c; --danger-strong: #8a3329; --danger-soft: #fdeee9; --warning: #6b4708; --warning-soft: #fff3d6;
  --focus: #8b452f; --overlay: rgb(23 49 59 / 0.48);
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #101c20; --surface: #17272c; --sunken: #1f343a; --ink: #e6efed; --muted: #a9bcb9; --inverse: #0c1b1e;
    --brand: #62c5bb; --brand-strong: #86d6cd; --brand-soft: #1c4543; --border: #30494f; --control: #7f9a95;
    --danger: #f0968a; --danger-strong: #f6b3a9; --danger-soft: #3a211e; --warning: #f0c873; --warning-soft: #3a2f16;
    --focus: #f3ab92; --overlay: rgb(0 0 0 / 0.6);
  }
}
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 1rem/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
[hidden] { display: none !important; }
h1, h2, h3, p, dl, dd, ul, figure { margin: 0; }
h1 { font-size: 1.75rem; line-height: 1.2; letter-spacing: -0.01em; overflow-wrap: anywhere; }
h1:focus, main:focus { outline: none; }
h2 { font-size: 1.125rem; line-height: 1.3; }
a { color: var(--brand-strong); }
:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
.sr { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.muted { color: var(--muted); }
.small { font-size: 0.875rem; }
.num { font-variant-numeric: tabular-nums; }
.warn { color: var(--warning); }
.bad { color: var(--danger); }
.block { display: block; }

.skip { position: fixed; top: 0.5rem; left: 0.5rem; z-index: 5; padding: 0.625rem 1rem; border-radius: 10px; background: var(--ink); color: var(--bg); font-weight: 600; transform: translateY(-300%); }
.skip:focus { transform: none; }
header { border-bottom: 1px solid var(--border); background: var(--surface); }
.wrap { width: 100%; max-width: 70rem; margin: 0 auto; padding: 0 1rem; }
.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 0 1.5rem; min-height: 3.5rem; }
.brand { font-weight: 700; }
.brand span { color: var(--muted); font-weight: 400; }
nav { display: flex; gap: 0.25rem; }
nav a { display: inline-flex; align-items: center; min-height: 2.75rem; padding: 0 0.75rem; border-radius: 10px; color: var(--ink); font-weight: 600; text-decoration: none; }
nav a:hover { background: var(--sunken); }
nav a[aria-current] { background: var(--brand-soft); color: var(--brand-strong); }
main.wrap { padding-top: 1.5rem; padding-bottom: 4rem; }
.view { display: grid; gap: 1.25rem; min-width: 0; }
.view > * { min-width: 0; }
.head { display: grid; gap: 0.375rem; }
.prose { max-width: 44rem; }
.prose + .prose { margin-top: 0.5rem; }

button, select, input { font: inherit; }
button { display: inline-flex; align-items: center; justify-content: center; min-height: 2.75rem; padding: 0 1rem; border: 1px solid var(--control); border-radius: 10px; background: var(--surface); color: var(--ink); font-weight: 600; cursor: pointer; }
button:hover { background: var(--sunken); }
button.primary { border-color: var(--brand); background: var(--brand); color: var(--inverse); }
button.primary:hover { border-color: var(--brand-strong); background: var(--brand-strong); }
button.danger { border-color: var(--danger); background: var(--danger); color: var(--inverse); }
button.danger:hover { border-color: var(--danger-strong); background: var(--danger-strong); }
button.quiet { border-color: transparent; background: transparent; color: var(--danger); }
button.quiet:hover { background: var(--danger-soft); }
button:disabled:disabled, button[aria-disabled][aria-disabled] { border-color: var(--border); background: var(--sunken); color: var(--muted); cursor: not-allowed; }
label { display: grid; gap: 0.25rem; min-width: 0; font-size: 0.875rem; font-weight: 600; }
select, input { width: 100%; min-width: 0; min-height: 2.75rem; padding: 0 0.75rem; border: 1px solid var(--control); border-radius: 10px; background: var(--surface); color: var(--ink); font-size: 1rem; font-weight: 400; }
::placeholder { color: var(--muted); opacity: 1; }

.notice { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1rem; padding: 0.75rem 1rem; border-radius: 10px; background: var(--sunken); }
.notice > div { flex: 1 1 16rem; min-width: 0; overflow-wrap: anywhere; }
.notice p + p { margin-top: 0.375rem; }
.notice.error { background: var(--danger-soft); color: var(--danger-strong); }
.notice.warning { background: var(--warning-soft); color: var(--warning); }
#lost, #model-notice { margin-top: 1rem; }

/* What the reader does now: the first thing on the page. */
.now { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 0.25rem 1rem; align-items: center; padding: 1.25rem; border: 1px solid var(--border); border-radius: 16px; background: var(--surface); }
.now > svg { align-self: start; width: 2.75rem; height: 2.75rem; padding: 0.5rem; border-radius: 50%; background: var(--brand-soft); fill: none; stroke: var(--brand-strong); stroke-width: 2.25; stroke-linecap: round; stroke-linejoin: round; }
.now[data-tone="off"] > svg { background: var(--sunken); stroke: var(--muted); }
.now[data-tone="wait"] > svg { background: var(--warning-soft); stroke: var(--warning); }
.now[data-tone="bad"] > svg { background: var(--danger-soft); stroke: var(--danger-strong); }
.now h1 { font-size: 1.5rem; }
.now .prose { margin: 0.125rem 0 0; }
#today:not(:empty) { margin-top: 0.5rem; }
#count:empty { display: none; }
progress { display: block; width: 100%; max-width: 24rem; height: 0.5rem; margin-top: 0.625rem; border: 0; border-radius: 4px; background: var(--sunken); accent-color: var(--brand); appearance: none; overflow: hidden; }
progress::-webkit-progress-bar { background: var(--sunken); }
progress::-webkit-progress-value { background: var(--brand); }
progress::-moz-progress-bar { background: var(--brand); }

.filters { display: grid; grid-template-columns: minmax(0, 1fr) 14rem auto; gap: 0.75rem; }
#f-problems[aria-pressed="true"] { border-color: var(--brand); background: var(--brand-soft); color: var(--brand-strong); }
#f-problems[aria-pressed="true"]::before { content: "✓"; margin-right: 0.375rem; }
.listbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.25rem 1rem; min-height: 2.75rem; }
.more { justify-self: center; }
#clear { margin-left: -1rem; }
.remove { margin-left: -1rem; }
.foot { padding-top: 1rem; border-top: 1px solid var(--border); }
.empty { display: grid; gap: 0.75rem; justify-items: start; padding: 2rem 0; }

table { width: 100%; border-collapse: collapse; }
th { padding: 0.5rem 0.75rem; border-bottom: 1px solid var(--control); color: var(--muted); font-size: 0.875rem; font-weight: 600; text-align: start; white-space: nowrap; }
td { padding: 0.625rem 0.75rem; border-bottom: 1px solid var(--border); vertical-align: top; overflow-wrap: anywhere; }
th:first-child, td:first-child { padding-left: 0; }
th:last-child, td:last-child { padding-right: 0; }
.end { text-align: end; }
td.end { font-variant-numeric: tabular-nums; white-space: nowrap; }
.nowrap { white-space: nowrap; }
.lbl { display: none; color: var(--muted); }
#jobs { display: grid; gap: 1.5rem; margin-top: 0.5rem; }
#jobs h2 { padding-bottom: 0.375rem; color: var(--muted); font-size: 0.875rem; }
#jobs ul, #choices { padding: 0; list-style: none; }
.job { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 15rem) 7rem 5.5rem 0.75rem; grid-template-areas: "what res amt time go" "kind res amt lasts go"; gap: 0 1.25rem; align-items: center; min-height: 3.5rem; padding: 0.5rem 0; border-top: 1px solid var(--border); color: var(--ink); text-decoration: none; }
.job.bare { grid-template-areas: "what res amt time go" "what res amt lasts go"; }
.job.bare .kind { display: none; }
.job:hover { background: var(--sunken); }
.job > span { min-width: 0; overflow-wrap: anywhere; }
.job .what { grid-area: what; font-weight: 600; }
.job .kind { grid-area: kind; }
.job .res { grid-area: res; }
.job .amt { grid-area: amt; text-align: end; font-variant-numeric: tabular-nums; }
.job .time { grid-area: time; text-align: end; }
.job .lasts { grid-area: lasts; text-align: end; }
.job .go { grid-area: go; color: var(--muted); font-size: 1.25rem; }
.lead { font-size: 1.125rem; }
.total { font-weight: 700; }

.facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 0.375rem 1.5rem; }
.cols .facts { grid-template-columns: 9.5rem minmax(0, 1fr); }
.facts dt { color: var(--muted); }
.facts dd { overflow-wrap: anywhere; }
.section { display: grid; gap: 0.75rem; padding-top: 1.25rem; border-top: 1px solid var(--border); }
.section > * { min-width: 0; }
.section tr:last-child td { border-bottom: 0; }
.cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 3rem; align-items: start; }
details summary { display: inline-flex; align-items: center; min-height: 2.75rem; color: var(--brand-strong); font-weight: 600; cursor: pointer; }
details summary::after { content: ""; width: 0.5rem; height: 0.5rem; margin: -0.25rem 0.125rem 0 0.625rem; border: solid currentColor; border-width: 0 2px 2px 0; transform: rotate(45deg); }
details[open] > summary::after { margin-top: 0.25rem; transform: rotate(-135deg); }
.choice > summary::after { display: none; }
details ul { padding-left: 1.25rem; }
.back { display: inline-flex; align-items: center; min-height: 2.75rem; font-weight: 600; text-decoration: none; }
.back:hover { text-decoration: underline; }

#choices { border-bottom: 1px solid var(--border); }
.choice { border-top: 1px solid var(--border); }
.choice > summary { display: grid; grid-template-columns: 15rem minmax(0, 1fr) auto; gap: 0.125rem 1rem; padding: 0.75rem 0; color: var(--ink); font-weight: 400; }
.choice > summary:hover { background: var(--sunken); }
.choice .kind { font-weight: 600; }
.choice .state { overflow-wrap: anywhere; }
.choice .open { color: var(--brand-strong); font-weight: 600; }
.choice[open] .open { visibility: hidden; }
.change { display: grid; gap: 0.75rem; justify-items: start; padding: 0.25rem 0 1.25rem 16rem; }
.change label { width: 100%; max-width: 32rem; }


.range { display: flex; flex-wrap: wrap; align-items: end; gap: 0.75rem; }
.range label { flex: 0 1 12rem; }
#audit-list details { border-top: 1px solid var(--border); }
#audit-list summary { display: grid; grid-template-columns: 11.5rem minmax(0, 14rem) minmax(0, 1fr) auto; gap: 0.125rem 1rem; padding: 0.625rem 0; font-weight: 400; color: var(--ink); }
#audit-list summary::after { align-self: center; }
#audit-list summary strong { color: var(--brand-strong); }
#audit-list ul { padding-bottom: 1rem; overflow-wrap: anywhere; }

dialog { width: min(100% - 2rem, 30rem); padding: 1.5rem; border: 0; border-radius: 16px; background: var(--surface); color: var(--ink); }
dialog::backdrop { background: var(--overlay); }
dialog[open] { display: grid; gap: 1rem; }
.actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 0.5rem; }

@media (max-width: 719.98px) {
  h1 { font-size: 1.5rem; }
  .bar { padding-top: 0.5rem; }
  .bar .brand { flex: 1 0 100%; }
  nav { margin-left: -0.75rem; padding: 0.25rem 0; }
  .now { padding: 1rem; align-items: start; }
  .now h1 { font-size: 1.25rem; }
  .now button { grid-column: 1 / -1; margin-top: 0.75rem; }
  .filters { grid-template-columns: minmax(0, 1fr) auto; }
  .filters label:first-child { grid-column: 1 / -1; }
  .job { grid-template-columns: auto minmax(0, 1fr) auto auto; grid-template-areas: "what what amt go" "kind res time go"; gap: 0.125rem 0.625rem; align-items: baseline; padding: 0.625rem 0; }
  .job.bare { grid-template-areas: "what what amt go" "res res time go"; }
  .job .res, .job .time { font-size: 0.875rem; }
  .job .go { align-self: center; }
  .job .extra, .job .lasts { display: none; }
  .cols { grid-template-columns: minmax(0, 1fr); gap: 0.375rem; }
  .facts { gap: 0.375rem 1rem; }
  table, tbody { display: block; }
  thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  tbody tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.125rem 1rem; padding: 0.75rem 0; border-bottom: 1px solid var(--border); }
  .section tbody tr:last-child { border-bottom: 0; }
  td, td:first-child, td:last-child { padding: 0; border: 0; }
  td:empty { display: none; }
  td.m3 { text-align: start; }
  .m1 { order: 1; } .m2 { order: 2; } .m3 { order: 3; } .m4 { order: 4; }
  .m5 { order: 5; grid-column: 1 / -1; } .m6 { order: 6; grid-column: 1 / -1; }
  td.m3, td.m4, td.m6 { color: var(--muted); font-size: 0.875rem; }
  .lbl { display: inline; }
  .choice > summary { grid-template-columns: minmax(0, 1fr) auto; }
  .choice .state { grid-column: 1 / -1; grid-row: 2; }
  .change { padding-left: 0; }
  #audit-list summary { grid-template-columns: minmax(0, 1fr) auto; }
  #audit-list summary span, #audit-list summary strong { grid-column: 1; }
  #audit-list summary::after { grid-column: 2; grid-row: 1; }
  dialog .actions button { flex: 1 1 100%; }
}
@media (prefers-reduced-motion: no-preference) { button, nav a { transition: background-color 160ms ease-out; } }
@media (forced-colors: active) { nav a[aria-current] { text-decoration: underline; } }
`;

// Plain browser script. No backquotes or template marks inside: it lives in a template.
const JS = String.raw`
"use strict";
(function () {
  var KINDS = {
    invoice_read: { one: "Factura", many: "Facturas", done: "Leída", now: "Leyendo una factura", several: "Leyendo # facturas" },
    statement_read: { one: "Extracto", many: "Extractos", done: "Leído", now: "Leyendo un extracto", several: "Leyendo # extractos" },
    line_proposal: { one: "Movimiento", many: "Categorías de movimientos", done: "Categoría propuesta", now: "Buscando la categoría de un movimiento", several: "Buscando la categoría de # movimientos" }
  };
  var KIND_ORDER = ["invoice_read", "statement_read", "line_proposal"];
  var FAILURES = {
    refused: ["el modelo no quiso leerlo", "Prueba con otro modelo en «Modelos»."],
    cut_off: ["era demasiado largo", "Súbelo a LedgerHarbour en partes más cortas."],
    invalid_answer: ["el modelo no dio una respuesta válida", "Vuelve a intentarlo desde LedgerHarbour. Si se repite, elige otro modelo en «Modelos»."],
    model_unavailable: ["el modelo no estaba disponible", "Suele pasar con la tarjeta gráfica ocupada. Vuelve a intentarlo desde LedgerHarbour cuando el lector diga que está listo."],
    unreadable: ["el archivo no se pudo abrir o ver bien", "Comprueba que el archivo se abre y que la foto está nítida, y súbelo otra vez."],
    internal: ["hubo un error en el lector", "Vuelve a intentarlo desde LedgerHarbour."]
  };
  var REASONS = {
    vram: ["la tarjeta gráfica no tiene memoria libre suficiente", "Cierra juegos u otros programas que la usen, o elige un modelo más pequeño."],
    vram_unknown: ["no se pudo medir la memoria de la tarjeta gráfica", "Reinicia el PC. Si sigue igual, actualiza el controlador de NVIDIA."],
    server: ["el motor local no responde", "Espera un minuto y vuelve a elegirlo."],
    not_loopback: ["el motor acepta conexiones de fuera de este PC y el lector no lo usa así", "Limita el motor a este PC en su configuración."],
    load: ["no se pudo cargar el modelo", "El archivo puede estar dañado o no ser compatible. Descárgalo otra vez o elige otro."],
    model_mismatch: ["se cargó un modelo distinto del esperado", "Cierra otros programas de modelos, como LM Studio, y vuelve a elegirlo."],
    probe: ["el modelo no respondió bien a la prueba", "Elige otro modelo."],
    slow: ["el modelo va demasiado lento con la memoria libre que hay", "Cierra otros programas que usen la tarjeta gráfica, o elige un modelo más pequeño."],
    unload: ["no se pudo descargar el modelo anterior de la tarjeta", "Sal del lector desde el icono junto al reloj y vuelve a abrirlo."],
    engine: ["no se pudo arrancar el motor local", "Puede faltar un archivo o haberlo bloqueado Windows. Busca los modelos otra vez."],
    documents_denied: ["Windows no deja abrir documentos: el antivirus o una norma del equipo lo impide", "Permite el programa del lector en el antivirus."],
    documents_missing: ["Windows no deja abrir documentos: falta un archivo del lector", "Vuelve a instalar el lector."],
    documents_ended: ["Windows no deja abrir documentos: el proceso que los abre se cierra antes de tiempo", "Revisa el antivirus o vuelve a instalar el lector."]
  };
  // What the person can do about it now; the reader keeps trying by itself.
  var ENGINE_HELP = {
    vram: "Otro programa ocupa su memoria. Cierra juegos u otros programas que la usen: el lector sigue solo en cuanto quede libre.",
    slow: "Otro programa la está usando y el modelo va demasiado lento. Ciérralo: el lector vuelve a probar solo en unos minutos.",
    server: "Lo sigue intentando solo. Si dura más de unos minutos, sal del lector desde el icono junto al reloj y vuelve a abrirlo.",
    model_mismatch: "Cierra otros programas de modelos, como LM Studio. El lector lo sigue intentando solo.",
    load: "El archivo puede estar dañado. Descárgalo otra vez o elige otro en «Modelos».",
    probe: "El lector lo sigue intentando solo. Si se repite, elige otro en «Modelos».",
    engine: "Puede faltar un archivo o haberlo bloqueado Windows. Reinicia el PC y, si sigue igual, revisa la instalación del lector.",
    documents_denied: "El antivirus o una norma de este PC lo impide. Abre el antivirus y permite el lector de LedgerHarbour.",
    documents_missing: "Falta un archivo del lector o el antivirus lo ha retirado. Vuelve a instalar el lector.",
    documents_ended: "El antivirus puede estar cerrando el lector, o tiene un archivo dañado. Permítelo en el antivirus y, si sigue igual, vuelve a instalarlo."
  };
  var NOTICES = {
    missing: "Falta un archivo de #. Descárgalo otra vez. Mientras tanto, el lector sigue con lo que pueda cargar.",
    changed: "El archivo de # ha cambiado. El lector lo prueba solo antes de usarlo. Si no lo has actualizado tú, descárgalo otra vez.",
    tested: "El archivo de # cambió y ha pasado la prueba. Revisa sus primeras lecturas."
  };
  var WARNINGS = {
    not_in_document: "No aparece así en el documento",
    sum_mismatch: "No cuadra con los otros importes",
    readers_disagree: "Las dos lecturas no coinciden",
    too_many_lines: "Hay más líneas de las que se pueden leer",
    several_invoices: "Hay más de una factura en el archivo",
    balance_mismatch: "El saldo no cuadra aquí"
  };
  var PAPERS = { invoice: "Factura", receipt: "Recibo", credit_note: "Nota de abono", other: "Otro documento (albarán, presupuesto…)", unsure: "No está claro" };
  var PAYMENTS = { paid: "Pagada", unpaid: "Sin pagar", unsure: "No está claro" };
  var AGREEMENTS = { two_pass: "El modelo eligió lo mismo dos veces", external: "El modelo y la consulta externa coinciden", none: "Nada más lo confirma" };
  var CHOOSE_ERRORS = {
    unknown_model: "Ese modelo ya no está en este PC. Busca los modelos otra vez.",
    needs_images: "Ese modelo no lee fotos y no sirve para este tipo de trabajo.",
    not_managed: "Este lector usa un motor que no controla él. El modelo se cambia en su configuración."
  };
  var SOURCES = { table: "Tabla de reglas de este PC", local: "Modelo de este PC", external: "Consulta externa" };

  // ---------------------------------------------------------------- helpers
  function $(id) { return document.getElementById(id); }
  function has(map, key) { return Object.prototype.hasOwnProperty.call(map, key); }
  function look(map, key, other) { return typeof key === "string" && has(map, key) ? map[key] : other; }
  function obj(value) { return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
  function arr(value) { return Array.isArray(value) ? value : []; }
  function str(value) { return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : ""; }
  // Children are nodes or text; text only ever becomes a text node.
  function h(tag, attrs) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      if (attrs[key] !== null && attrs[key] !== undefined && attrs[key] !== false) node.setAttribute(key, attrs[key] === true ? "" : attrs[key]);
    });
    for (var i = 2; i < arguments.length; i++) {
      [].concat(arguments[i]).forEach(function (child) {
        if (child === null || child === undefined || child === "") return;
        node.append(child);
      });
    }
    return node;
  }
  function button(text, cls, action) {
    var node = h("button", { type: "button", class: cls || null }, text);
    node.addEventListener("click", action);
    return node;
  }
  // Writes only what changed, so a refresh moves nothing on screen or for a screen reader.
  function say(node, text) { if (node.textContent !== text) node.textContent = text; }
  function plural(n, one, many) { return n.toLocaleString("es-ES") + " " + (n === 1 ? one : many); }
  function capital(text) { return text.charAt(0).toUpperCase() + text.slice(1); }
  function name(text) { return "«" + text + "»"; }
  var stamp = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  var day = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  var clock = new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit" });
  function dayKey(date) { return date.getFullYear() + "-" + (date.getMonth() + 1) + "-" + date.getDate(); }
  // «Hoy», «Ayer» or the day in full.
  function dayName(iso) {
    var date = new Date(iso), today = new Date(), before = new Date();
    if (isNaN(date.getTime())) return "Sin fecha";
    before.setDate(before.getDate() - 1);
    if (dayKey(date) === dayKey(today)) return "Hoy";
    if (dayKey(date) === dayKey(before)) return "Ayer";
    return capital(new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", year: date.getFullYear() === today.getFullYear() ? undefined : "numeric" }).format(date));
  }
  function moment(iso) {
    var name = dayName(iso);
    return (name === "Hoy" || name === "Ayer" ? name.toLowerCase() : "el " + name.toLowerCase()) + " a las " + when(iso, clock);
  }
  function when(iso, format) {
    var date = new Date(iso);
    return isNaN(date.getTime()) ? str(iso) : (format || stamp).format(date);
  }
  function lasted(ms) {
    if (typeof ms !== "number" || !(ms >= 0)) return "";
    if (ms < 1000) return "menos de 1 s";
    var s = Math.round(ms / 1000);
    if (s < 60) return s + " s";
    return Math.floor(s / 60) + " min" + (s % 60 ? " " + (s % 60) + " s" : "");
  }
  function pounds(pence) {
    if (typeof pence !== "number") return "";
    var value = Math.abs(pence);
    var whole = String(Math.trunc(value / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return (pence < 0 ? "-" : "") + "£" + whole + "." + String(value % 100).padStart(2, "0");
  }
  function size(mb) { return (mb / 1024).toLocaleString("es-ES", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " GB"; }
  function facts(pairs) {
    var list = h("dl", { class: "facts" });
    pairs.forEach(function (pair) {
      if (pair) list.append(h("dt", null, pair[0]), h("dd", null, pair[1]));
    });
    return list;
  }
  function td(cls, label, content) {
    return h("td", { class: cls, role: "cell" }, label && content ? h("span", { class: "lbl", "aria-hidden": "true" }, label + " ") : null, content);
  }
  // The roles are written out because the phone layout changes how a table is displayed, and that drops them.
  function table(caption, heads, cls) {
    var body = h("tbody", { role: "rowgroup" });
    var row = h("tr", { role: "row" });
    heads.forEach(function (head) {
      row.append(h("th", { role: "columnheader", scope: "col", class: head.charAt(0) === ">" ? "end" : null }, head.replace(">", "")));
    });
    return { body: body, node: h("table", { role: "table", class: cls || null, "aria-label": caption }, h("thead", { role: "rowgroup" }, row), body) };
  }

  // --------------------------------------------------------------- requests
  var misses = 0, known = false;
  function reached(ok) {
    misses = ok ? 0 : misses + 1;
    // One miss can be the PC waking up.
    $("lost").hidden = misses < 2;
    // What it was doing then is no longer known.
    $("now").hidden = misses >= 2 || !known;
  }
  function call(path, body) {
    var control = new AbortController();
    var timer = setTimeout(function () { control.abort(); }, 20000);
    var options = { signal: control.signal, credentials: "same-origin", cache: "no-store" };
    if (body !== undefined) {
      options.method = "POST";
      options.headers = { "Content-Type": "application/json" };
      options.body = JSON.stringify(body);
    }
    return fetch(path, options).then(function (response) {
      if (response.status === 403) throw { code: "lost" };
      return response.json().then(function (value) {
        reached(true);
        if (!response.ok) throw { code: value.error };
        return value;
      });
    }).catch(function (error) {
      var code = error && error.code;
      if (typeof code !== "string") code = "lost";
      if (code === "lost") reached(false);
      throw { code: code };
    }).finally(function () { clearTimeout(timer); });
  }
  function problem(code) {
    if (code === "history_key") return "No se puede abrir la clave del historial, así que no se guarda nada nuevo ni se ve lo anterior. El lector sigue trabajando. No se ha borrado nada: está en la carpeta de datos, en «historial».";
    return code === "lost" ? "El lector no responde." : "No se pudo hacer. Vuelve a intentarlo.";
  }

  // ----------------------------------------------------------------- dialog
  // ask({title, body, ok, run}) resolves once run() has worked; cancelling does nothing.
  function ask(options, done) {
    var back = document.activeElement;
    var error = h("p", { class: "bad", role: "alert", hidden: true });
    var box = h("dialog", { "aria-labelledby": "ask-title", "aria-describedby": "ask-body" });
    var cancel = button("Cancelar", "", function () { box.close(); });
    var ok = button(options.ok, "danger", function () {
      ok.disabled = cancel.disabled = true;
      error.hidden = true;
      options.run().then(function () { worked = true; box.close(); }, function (reason) {
        ok.disabled = cancel.disabled = false;
        error.textContent = problem(reason.code);
        error.hidden = false;
        ok.focus();
      });
    });
    var worked = false;
    box.append(h("h2", { id: "ask-title" }, options.title), h("p", { id: "ask-body", class: "muted" }, options.body), error, h("div", { class: "actions" }, cancel, ok));
    box.addEventListener("cancel", function (event) { if (cancel.disabled) event.preventDefault(); });
    box.addEventListener("close", function () {
      box.remove();
      if (worked) done();
      else if (back && back.isConnected) back.focus();
    });
    document.body.append(box);
    box.showModal();
    cancel.focus();
  }

  // ----------------------------------------------------------------- status
  var MARKS = {
    ok: "M5 12.5l4.5 4.5L19 7.5", work: "M6 6.5h12M6 12h12M6 17.5h7", off: "M9 6v12M15 6v12",
    wait: "M12 6v6.5l4 2.5", bad: "M12 5.5v8M12 18v.1"
  };
  var ENGINE_ES = ["el modelo no está listo", "El lector lo sigue intentando solo."];
  // One line for what happens, another for what to do about it.
  function nowOf(status) {
    var app = obj(status.app), engine = obj(status.engine), jobs = arr(status.jobs).map(obj);
    var why = engine.reason ? look(REASONS, engine.reason, ENGINE_ES)[0] : "";
    if (jobs.length) {
      var job = jobs.find(function (item) { return item.page && item.pages; }) || jobs[0];
      var same = jobs.filter(function (item) { return item.kind === job.kind; }).length;
      var words = look(KINDS, job.kind, { now: "Trabajando", several: "Trabajando" });
      var began = Date.parse(job.since), parts = [];
      if (job.page && job.pages) parts.push("página " + job.page + " de " + job.pages);
      if (!isNaN(began)) parts.push("lleva " + lasted(Math.max(0, Date.now() - began)));
      var text = parts.length ? capital(parts.join(" · ")) + "." : "";
      if (jobs.length > same) text += " También atiende " + plural(jobs.length - same, "trabajo más", "trabajos más") + ".";
      if (status.paused) text += " Cuando termine, queda en pausa.";
      else if (why) text += " Espera: " + why + ".";
      else if (app.ok === false) text += " No hay conexión con LedgerHarbour: lo entregará cuando vuelva.";
      return { tone: "work", title: same > 1 ? words.several.replace("#", same) : words.now, text: text.trim(), page: job.page, pages: job.pages };
    }
    if (status.paused) return { tone: "off", title: "En pausa", text: "Lo que subas espera en LedgerHarbour hasta que lo reanudes. " + (engine.state === "stopped" ? "La tarjeta gráfica está libre." : "Soltando la tarjeta gráfica…") };
    if (app.ok === false) {
      if (/^(401|403|404)$/.test(app.failure)) return { tone: "bad", title: "LedgerHarbour no acepta a este lector", text: "La clave o la dirección no coinciden y no se arregla solo. Hay que revisar la configuración del lector." };
      return { tone: "bad", title: "Sin conexión con LedgerHarbour", text: "Comprueba que este PC tiene internet. El lector lo sigue intentando solo." };
    }
    // Nothing is lost, but it does not go away by itself.
    if (/^documents_/.test(engine.reason)) return { tone: "bad", title: "Windows no deja abrir documentos", text: look(ENGINE_HELP, engine.reason, "Revisa el antivirus.") + " El lector vuelve a probar solo cada 2 minutos; mientras tanto, lo que subas espera en LedgerHarbour." };
    if (engine.reason) return { tone: "wait", title: engine.reason === "vram" || engine.reason === "slow" ? "Esperando a la tarjeta gráfica" : capital(why), text: look(ENGINE_HELP, engine.reason, ENGINE_ES[1]) };
    if (engine.state !== "ready") return { tone: "work", title: "Preparando el modelo", text: "En cuanto esté, empieza a leer lo que espera en LedgerHarbour." };
    return { tone: "ok", title: "Listo, sin nada que leer", text: "Lo que subas a LedgerHarbour se lee aquí solo." };
  }
  var statusSeq = 0, statusShown = 0;
  function drawStatus(status) {
    var now = nowOf(status), pages = now.page && now.pages;
    known = true;
    $("now").hidden = misses >= 2;
    $("now").setAttribute("data-tone", now.tone);
    if ($("now-mark").getAttribute("d") !== MARKS[now.tone]) $("now-mark").setAttribute("d", MARKS[now.tone]);
    say($("history-title"), now.title);
    say($("now-said"), now.title);
    say($("now-text"), now.text);
    $("now-pages").hidden = !pages;
    if (pages) { $("now-pages").max = now.pages; $("now-pages").value = now.page - 1; }
    say($("pause"), status.paused ? "Reanudar" : "Pausar");
    $("pause").setAttribute("data-paused", status.paused ? "1" : "");
    $("pause").classList.toggle("primary", !!status.paused);
    drawNotices(status);
  }
  // Changed files are told everywhere until they have been tested; after that, only next to the models.
  function drawNotices(status) {
    var texts = arr(status.models).map(obj).filter(function (model) { return model.state !== "tested" || view === "models"; }).map(function (model) {
      return look(NOTICES, model.state, "El archivo de # ha cambiado.").replace("#", function () { return name(str(model.name)); });
    });
    if (status.auditWaiting) texts.push("No se puede escribir en el historial de auditoría. Comprueba que el disco tiene sitio y no cierres el lector.");
    var box = $("model-notice-text"), sig = JSON.stringify(texts);
    if (box.getAttribute("data-sig") !== sig) {
      box.setAttribute("data-sig", sig);
      box.replaceChildren.apply(box, texts.map(function (text) { return h("p", null, text); }));
    }
    $("model-notice").hidden = !texts.length;
  }
  // An answer that was asked for before another one already shown is old.
  function showStatus(work) {
    var seq = ++statusSeq;
    return work.then(function (status) {
      if (seq < statusShown) return;
      statusShown = seq;
      drawStatus(status);
    });
  }
  function refreshStatus() { return showStatus(call("api/status")).catch(function () {}); }
  $("pause").addEventListener("click", function () {
    var trigger = $("pause");
    if (trigger.getAttribute("aria-disabled")) return;
    trigger.setAttribute("aria-disabled", "true");
    $("pause-error").hidden = true;
    showStatus(call("api/pause", { paused: !trigger.getAttribute("data-paused") })).catch(function (error) {
      say($("pause-error"), problem(error.code));
      $("pause-error").hidden = false;
    }).then(function () { trigger.removeAttribute("aria-disabled"); });
  });

  // ----------------------------------------------------------- history list
  var list = { rows: [], next: null, total: 0, loaded: false, failed: false, seq: 0, busy: false };
  var filters = { kind: "", result: "", text: "" };
  var rowNodes = new Map(), dayNodes = new Map();

  function filtering() { return !!(filters.kind || filters.result || filters.text); }
  function legacy(entry) { return !entry.summary && !entry.model; }
  function resultOf(entry) {
    var why = look(FAILURES, entry.failure, ["no se anotó el motivo"])[0];
    var warnings = entry.summary && entry.summary.warnings;
    if (entry.solved) return { cls: "muted", text: "No salió, pero al repetirlo sí" };
    if (entry.result === "failed") return { cls: "bad", text: "No se pudo: " + why };
    if (entry.result === "not_delivered") return { cls: "bad", text: "No llegó a LedgerHarbour" };
    var done = look(KINDS, entry.kind, { done: "Hecho" }).done;
    return warnings ? { cls: "warn", text: done + ", con " + plural(warnings, "aviso", "avisos") } : { cls: "muted", text: done };
  }
  function kindName(entry) { return look(KINDS, entry.kind, { one: "Trabajo" }).one; }
  function rowOf(entry) {
    var sum = entry.summary, title = sum && str(sum.title), extra = [];
    if (sum && sum.pages) extra.push(plural(sum.pages, "página", "páginas"));
    if (sum && typeof sum.rows === "number") extra.push(entry.kind === "statement_read" ? plural(sum.rows, "movimiento", "movimientos") : plural(sum.rows, "línea", "líneas"));
    var res = h("span", { class: "res" });
    var row = h("li", null, h("a", { class: title ? "job" : "job bare", href: "#/historial/" + encodeURIComponent(entry.id) },
      h("span", { class: "what" }, title || kindName(entry)),
      h("span", { class: "kind small muted" }, title ? kindName(entry) : null, extra.length ? h("span", { class: "extra" }, " · " + extra.join(" · ")) : null),
      res,
      h("span", { class: "amt" }, sum ? str(sum.amount) : ""),
      h("span", { class: "time num muted" }, when(entry.finishedAt, clock)),
      h("span", { class: "lasts small muted" }, lasted(entry.ms)),
      h("span", { class: "go", "aria-hidden": "true" }, "›")));
    return { node: row, res: res };
  }
  // Puts the nodes in order inside the box. The ones already in place are not touched, so they keep the focus.
  function place(box, nodes) {
    var at = box.firstElementChild;
    nodes.forEach(function (node) {
      if (node === at) at = at.nextElementSibling;
      else box.insertBefore(node, at);
    });
  }
  function drawList() {
    var wanted = new Set(list.rows.map(function (entry) { return entry.id; })), days = new Map();
    list.rows.forEach(function (entry) {
      var key = dayKey(new Date(entry.finishedAt)), row = rowNodes.get(entry.id), result = resultOf(entry);
      if (!row) rowNodes.set(entry.id, (row = rowOf(entry)));
      say(row.res, result.text);
      row.res.className = "res " + result.cls;
      if (!days.has(key)) days.set(key, { name: dayName(entry.finishedAt), rows: [] });
      days.get(key).rows.push(row.node);
    });
    // Leaving rows go first, so the ones that stay are never moved.
    rowNodes.forEach(function (row, id) { if (!wanted.has(id)) { row.node.remove(); rowNodes.delete(id); } });
    dayNodes.forEach(function (day, key) { if (!days.has(key)) { day.node.remove(); dayNodes.delete(key); } });
    var sections = [];
    days.forEach(function (day, key) {
      var shown = dayNodes.get(key);
      if (!shown) {
        var id = "day-" + key;
        shown = { title: h("h2", { id: id }), rows: h("ul") };
        shown.node = h("section", { "aria-labelledby": id }, shown.title, shown.rows);
        dayNodes.set(key, shown);
      }
      say(shown.title, day.name);
      place(shown.rows, day.rows);
      sections.push(shown.node);
    });
    place($("jobs"), sections);
    var some = list.rows.length > 0;
    $("jobs").hidden = !some;
    $("filters").hidden = !some && !filtering();
    $("keeps").hidden = !some && !filtering();
    $("more").hidden = !list.next;
    $("more").disabled = list.busy;
    say($("more"), list.busy ? "Cargando…" : "Cargar más");
    $("list-error").hidden = !list.failed;
    $("empty").hidden = some || !list.loaded || list.failed;
    $("empty-all").hidden = filtering();
    $("empty-filter").hidden = !filtering();
    say($("count"), !list.loaded ? (list.failed ? "" : "Cargando…")
      : filtering() ? (some ? plural(list.total, "resultado", "resultados") + "." : "") : "");
    say($("today"), todayText());
  }
  function todayText() {
    var today = obj(list.today);
    if (!today.total) return "";
    return "Hoy: " + plural(today.total, "terminado", "terminados") + ", " + (today.problems ? plural(today.problems, "con problemas", "con problemas") : "todo bien") + ".";
  }
  function listPath(before) {
    var query = new URLSearchParams({ limit: "50" });
    Object.keys(filters).forEach(function (key) { if (filters[key]) query.set(key, filters[key]); });
    if (before) query.set("before", before);
    return "api/history?" + query;
  }
  // First page again; the older ones already loaded stay below it.
  function refreshList(restart) {
    var seq = restart ? ++list.seq : list.seq;
    if (!restart && list.busy) return Promise.resolve();
    return call(listPath()).then(function (page) {
      if (seq !== list.seq) return;
      var last = page.entries.length ? page.entries[page.entries.length - 1].id : null;
      var at = restart || !page.next ? -1 : list.rows.findIndex(function (entry) { return entry.id === last; });
      if (at < 0) { list.rows = page.entries; list.next = page.next; }
      else {
        if (at === list.rows.length - 1) list.next = page.next;
        list.rows = page.entries.concat(list.rows.slice(at + 1));
      }
      list.total = page.total;
      list.today = page.today;
      list.loaded = true;
      list.failed = false;
      drawList();
    }, function (error) {
      if (seq !== list.seq) return;
      // What was read stays on screen; the notice above already says the reader is gone.
      if (restart || !list.loaded) { say($("list-problem"), error && error.code === "history_key" ? problem(error.code) : "No se pudo cargar el historial."); list.failed = true; list.loaded = false; list.rows = []; list.next = null; }
      drawList();
    });
  }
  function applyFilters() {
    var next = { kind: $("f-kind").value, result: $("f-problems").getAttribute("aria-pressed") === "true" ? "problems" : "", text: $("f-text").value.trim() };
    if (next.kind === filters.kind && next.result === filters.result && next.text === filters.text) return;
    filters = next;
    list.busy = false;
    refreshList(true);
  }
  $("more").addEventListener("click", function () {
    var seq = list.seq, count = list.rows.length;
    list.busy = true;
    drawList();
    call(listPath(list.next)).then(function (page) {
      if (seq !== list.seq) return;
      var known = new Set(list.rows.map(function (entry) { return entry.id; }));
      list.rows = list.rows.concat(page.entries.filter(function (entry) { return !known.has(entry.id); }));
      list.next = page.next;
      list.total = page.total;
      list.busy = false;
      drawList();
      // The keyboard goes on from the first new row.
      var first = list.rows[count] && rowNodes.get(list.rows[count].id);
      if (first) first.node.querySelector("a").focus({ preventScroll: true });
    }, function (error) {
      if (seq !== list.seq) return;
      list.busy = false;
      drawList();
      say($("count"), problem(error.code));
    });
  });
  $("retry").addEventListener("click", function () { refreshList(true); });
  $("f-kind").addEventListener("change", applyFilters);
  $("f-problems").addEventListener("click", function () {
    $("f-problems").setAttribute("aria-pressed", String($("f-problems").getAttribute("aria-pressed") !== "true"));
    applyFilters();
  });
  var typing;
  $("f-text").addEventListener("input", function () { clearTimeout(typing); typing = setTimeout(applyFilters, 300); });
  $("filters").addEventListener("submit", function (event) { event.preventDefault(); applyFilters(); });
  $("unfilter").addEventListener("click", function () {
    $("f-kind").value = $("f-text").value = "";
    $("f-problems").setAttribute("aria-pressed", "false");
    applyFilters();
    $("f-text").focus();
  });
  var ONLY_COPY = "Solo se borra la copia guardada en este PC. En LedgerHarbour no cambia nada. No se puede deshacer.";
  $("clear").addEventListener("click", function () {
    ask({
      title: "¿Borrar todo el historial?",
      body: (filtering() ? "Se borran todos los trabajos, también los que el filtro no muestra. " : "") + ONLY_COPY,
      ok: "Borrar todo",
      run: function () { return call("api/history/clear", { confirm: true }); }
    }, function () { refreshList(true); $("history-title").focus(); });
  });

  // ---------------------------------------------------------------- detail
  function warningNote(texts) {
    return texts.length ? h("span", { class: "block small warn" }, texts.join(". ")) : null;
  }
  function warningText(code) { return look(WARNINGS, code, "Revisa este dato"); }
  function general(texts) {
    var unique = Array.from(new Set(texts));
    return unique.length ? h("div", { class: "notice warning" }, h("div", null, unique.map(function (text) { return h("p", null, text); }))) : null;
  }
  // What a newer reader adds; older records do not say, and then there is no row.
  function secondReader(output) {
    return typeof output.independentReading === "boolean" ? ["Segundo lector", output.independentReading ? "Encontró todos los datos en la imagen" : "No pudo confirmar todos los datos"] : null;
  }
  function invoiceView(output) {
    var usual = /^(gbp|£|)$/i.test(str(obj(output.fields).currencyReference));
    var shown = output.paper ? obj(output.paper) : null;
    var fields = obj(output.fields), lines = arr(output.lines), left = arr(output.warnings).map(obj);
    function take(field) {
      var mine = left.filter(function (w) { return w.field === field; });
      left = left.filter(function (w) { return w.field !== field; });
      return Array.from(new Set(mine.map(function (w) { return warningText(w.code); })));
    }
    function fact(label, value, field) {
      return [label, [(value instanceof Node ? value : str(value)) || h("span", { class: "muted" }, "No leído"), warningNote(take(field))]];
    }
    var currency = fact("Moneda", fields.currencyReference, "currencyReference");
    var who = facts([
      fact("Proveedor", fields.supplier, "supplier"),
      fact("Número de factura", fields.invoiceNumber, "invoiceNumber"),
      fact("Fecha", fields.invoiceDate, "invoiceDate"),
      fact("Vencimiento", fields.dueDate, "dueDate"),
      fact("Número de GST", output.supplierGstNumber, "supplierGstNumber")
    ]);
    var amounts = facts([
      fact("Total", str(fields.total) && h("span", { class: "total" }, str(fields.total)), "total"),
      fact("Subtotal", fields.subtotal, "subtotal"),
      fact("GST", fields.taxAmount, "taxAmount"),
      // Said only when it is not the usual one, or in doubt.
      usual && !currency[1][1] ? null : currency,
      shown ? ["Documento", look(PAPERS, shown.kind, "No está claro")] : null,
      shown ? ["Pago según el papel", look(PAYMENTS, shown.payment, "No está claro")] : null
    ]);
    var rows = table("Líneas de la factura", ["Descripción", ">Cantidad", ">Neto", ">GST"]);
    lines.forEach(function (raw, i) {
      var line = obj(raw);
      function cell(cls, label, value, key) { return td(cls, label, [str(value) || "—", warningNote(take("lines[" + i + "]." + key))]); }
      rows.body.append(h("tr", { role: "row" },
        cell("m1", "", line.description, "description"), cell("m3 end", "Cantidad", line.quantity, "quantity"),
        cell("m2 end", "", line.net, "net"), cell("m4 end", "GST", line.gst, "gst")));
    });
    var paper = left.map(function (w) {
      if (w.field === "lines" && w.code === "sum_mismatch") return "Las líneas no cuadran con los importes de la factura.";
      if (w.field === "document" && w.code === "readers_disagree") return "Dos lecturas del documento no coinciden. Comprueba cada dato.";
      return warningText(w.code) + ".";
    });
    var near = arr(output.warnings).length - left.length;
    if (near) paper.push(plural(near, "aviso está marcado", "avisos están marcados") + " junto a su dato.");
    return [
      general(paper),
      h("section", { class: "section", "aria-label": "Datos leídos" }, h("h2", null, "Datos leídos"), h("div", { class: "cols" }, who, amounts)),
      h("section", { class: "section", "aria-label": "Líneas" }, h("h2", null, "Líneas"), lines.length ? rows.node : h("p", { class: "muted" }, "No se leyó ninguna línea."))
    ];
  }
  function statementView(output) {
    var pages = arr(output.pages).map(obj), warnings = arr(output.warnings).map(obj);
    function notes(page, line) {
      return Array.from(new Set(warnings.filter(function (w) { return w.page === page && w.line === line; }).map(function (w) {
        return line === null && w.code === "not_in_document" ? "Compara esta página con el documento" : warningText(w.code);
      })));
    }
    var flagged = Array.from(new Set(warnings.map(function (w) { return w.page; }))).sort(function (a, b) { return a - b; });
    var start = str(output.periodStart), end = str(output.periodEnd);
    return [
      flagged.length ? general([plural(warnings.length, "aviso", "avisos") + (flagged.length === 1 ? " en la página " : " en las páginas ") + flagged.join(", ").replace(/, (\d+)$/, " y $1") + ". Están marcados junto a cada movimiento."]) : null,
      h("section", { class: "section", "aria-label": "Datos leídos" }, h("h2", null, "Datos leídos"), facts([
        ["Banco", str(output.bankName) || "No leído"],
        ["Cuenta", str(output.accountNumber) || "No leída"],
        ["Periodo", start || end ? (start || "?") + " – " + (end || "?") : "No leído"],
        ["Saldo inicial", str(output.openingBalance) || "No leído"],
        ["Saldo final", str(output.closingBalance) || "No leído"]
      ]))
    ].concat(pages.map(function (page) {
      var lines = arr(page.lines), title = "Página " + str(page.page);
      var rows = table("Movimientos de la página " + str(page.page), ["Fecha", "Descripción", ">Importe", ">Saldo"]);
      lines.forEach(function (raw, i) {
        var line = obj(raw);
        rows.body.append(h("tr", { role: "row" },
          td("m3 nowrap", "", str(line.date)), td("m1", "", [str(line.description) || "—", warningNote(notes(page.page, i))]),
          td("m2 end", "", str(line.amount)), td("m4 end", "Saldo", str(line.balance))));
      });
      return h("section", { class: "section", "aria-label": title },
        h("h2", null, title),
        h("p", { class: "muted" }, "Saldo inicial " + (str(page.openingBalance) || "no leído") + " · Saldo final " + (str(page.closingBalance) || "no leído")),
        warningNote(notes(page.page, null)),
        lines.length ? rows.node : h("p", { class: "muted" }, "Sin movimientos leídos."));
    }));
  }
  function proposalView(output, input) {
    var line = obj(input.line), options = arr(input.options).map(obj);
    var chosen = options.find(function (option) { return option.id === output.optionId; });
    var out = [
      h("section", { class: "section", "aria-label": "Propuesta" }, h("h2", null, "Propuesta"), facts([
        ["Categoría", chosen ? h("span", { class: "total" }, str(chosen.label) || "Sin nombre") : "La opción ya no se puede mostrar"],
        ["Motivo", str(output.reason) || "—"],
        output.externalPending ? ["Pendiente", "Hay una consulta externa sin respuesta"] : null
      ])),
      h("section", { class: "section", "aria-label": "Movimiento" }, h("h2", null, "Movimiento"), facts([
        ["Descripción", str(line.description) || "—"], ["Fecha", when(line.date, day)], ["Importe", h("span", { class: "num" }, pounds(line.amountPence) || "—")],
        str(input.ownerText) ? ["Lo que escribiste", str(input.ownerText)] : null
      ]))
    ];
    if (options.length) out.push(h("details", null, h("summary", null, "Ver las opciones que tenía (" + options.length + ")"),
      h("ul", null, options.map(function (option) { return h("li", null, str(option.label) || "Sin nombre", option === chosen ? h("strong", null, " (elegida)") : null); }))));
    return out;
  }
  // Who read it and how: only for whoever asks.
  function howView(record, output) {
    var kind = record.kind;
    return h("details", { class: "section" }, h("summary", null, "Cómo se leyó"), facts([
      ["Modelo", str(record.model) || "No se anotó"],
      ["Empezó", when(record.startedAt)],
      ["Tardó", lasted(record.ms)],
      record.attempt > 1 ? ["Intento", String(record.attempt)] : null,
      kind === "invoice_read" && output ? ["Se leyó de", output.textLayer ? "El texto del PDF" : "La imagen (foto o escaneado)"] : null,
      kind === "statement_read" && output && typeof output.textEvidence === "boolean" ? ["Texto del PDF", output.textEvidence ? "Contiene todos los datos leídos" : "No contiene todos los datos leídos"] : null,
      output ? secondReader(output) : null,
      kind === "line_proposal" && output ? ["Decidido por", look(SOURCES, output.source, "Desconocido")] : null,
      kind === "line_proposal" && output && str(output.ruleText) ? ["Regla", str(output.ruleText)] : null,
      kind === "line_proposal" && output && has(AGREEMENTS, output.agreement) ? ["Confirmación", AGREEMENTS[output.agreement]] : null
    ]));
  }
  function detailView(record) {
    var named = record.summary && str(record.summary.title), result = resultOf(record);
    var parts = [
      h("div", { class: "head" },
        h("h1", { tabindex: "-1" }, named || kindName(record)),
        h("p", { class: "lead" }, named ? kindName(record) + " · " : null, h("span", { class: result.cls === "muted" ? null : result.cls }, result.text), " · " + moment(record.finishedAt)))
    ];
    if (record.solved) parts.push(h("div", { class: "notice" }, h("div", null, "No hace falta hacer nada: otro intento de este mismo trabajo salió bien.")));
    else if (record.result === "failed") parts.push(h("div", { class: "notice" }, h("div", null, look(FAILURES, record.failure, ["", "Vuelve a intentarlo desde LedgerHarbour."])[1])));
    else if (record.result === "not_delivered") parts.push(h("div", { class: "notice" }, h("div", null, "LedgerHarbour no recogió este resultado: tardó demasiado, o el trabajo se retiró o se repitió. Si allí falta el dato, vuelve a pedirlo desde LedgerHarbour.")));
    if (record.output && typeof record.output === "object") {
      var output = obj(record.output);
      parts = parts.concat(record.kind === "invoice_read" ? invoiceView(output) : record.kind === "statement_read" ? statementView(output) : proposalView(output, obj(record.input)));
    } else if (legacy(record)) parts.push(h("p", { class: "prose" }, "Este trabajo es anterior al historial. Solo se conservan su tipo, su fecha y su resultado: lo que se leyó no se guardó en este PC."));
    else if (record.result !== "failed") parts.push(h("p", { class: "prose" }, "De este trabajo no hay contenido guardado."));
    if (!legacy(record)) parts.push(howView(record, record.output && typeof record.output === "object" ? obj(record.output) : null));
    parts.push(h("div", null, h("div", { class: "remove" }, button("Borrar este registro", "quiet", function () {
      ask({
        title: "¿Borrar este registro?", body: ONLY_COPY, ok: "Borrar",
        run: function () { return call("api/history/remove", { id: record.id }).catch(function (error) { if (error.code !== "not_found") throw error; }); }
      }, function () {
        list.rows = list.rows.filter(function (entry) { return entry.id !== record.id; });
        location.hash = "#/historial";
      });
    }))));
    return parts;
  }
  var detailSeq = 0;
  function openDetail(id) {
    var seq = ++detailSeq, box = $("detail-body");
    box.replaceChildren(h("p", { role: "status" }, "Cargando…"));
    call("api/history/item?" + new URLSearchParams({ id: id })).then(function (record) {
      if (seq !== detailSeq) return;
      box.replaceChildren.apply(box, detailView(record).filter(Boolean));
      box.querySelector("h1").focus({ preventScroll: true });
      document.title = box.querySelector("h1").textContent + " · Lector de LedgerHarbour";
    }).catch(function (error) {
      if (seq !== detailSeq) return;
      var gone = error.code === "not_found" || error.code === "bad_request";
      box.replaceChildren(h("h1", { tabindex: "-1" }, gone ? "Este registro ya no está" : "No se pudo abrir el registro"),
        h("p", null, gone ? "Se borró o pasaron los 90 días que se guarda." : problem(error.code)),
        gone ? "" : h("div", null, button("Reintentar", "", function () { openDetail(id); })));
      box.querySelector("h1").focus();
    });
  }

  // ---------------------------------------------------------------- models
  var models = null, asked = {}, choosers = {};
  var modelsTable = table("Modelos encontrados", ["Modelo", ">Tamaño", "Fotos", "Prueba"]);
  $("models-list").append(modelsTable.node);
  KIND_ORDER.forEach(function (kind) {
    var effect = h("p", { id: "effect-" + kind, class: "prose" });
    var select = h("select", { "aria-describedby": "effect-" + kind });
    var state = h("span", { class: "state" });
    var error = h("p", { class: "bad", role: "alert", hidden: true });
    var use = button("Usar este modelo", "primary", function () {
      var id = select.value;
      if (use.getAttribute("aria-disabled")) return;
      use.setAttribute("aria-disabled", "true");
      error.hidden = true;
      choose(kind, id).then(function () {
        chooser.dirty = false;
        return refreshModels();
      }).then(function () {
        chooser.row.open = false;
        head.focus();
      }).catch(function (reason) {
        error.textContent = look(CHOOSE_ERRORS, reason.code, problem(reason.code));
        error.hidden = false;
      }).then(function () { drawChoice(kind); });
    });
    var chooser = choosers[kind] = { select: select, use: use, state: state, effect: effect, dirty: false, sig: "" };
    select.addEventListener("change", function () { chooser.dirty = true; error.hidden = true; drawChoice(kind); });
    select.addEventListener("blur", function () { drawChoice(kind); });
    var head = h("summary", null, h("span", { class: "kind" }, KINDS[kind].many), state, h("span", { class: "open" }, "Cambiar"));
    chooser.row = h("details", { class: "choice" }, head, h("div", { class: "change" }, h("label", null, "Modelo", select), effect, use, error));
    $("choices").append(chooser.row);
  });
  function choose(kind, id) {
    return call("api/models/choose", { kind: kind, modelId: id }).then(function () { asked[kind] = id; });
  }
  // What changes for the person if this model does this kind of job.
  function effectText(kind, id, choice) {
    var model = modelById(id);
    if (!model) return "";
    if (id === choice.modelId) return "Es el que se usa ahora.";
    var others = models.choices.filter(function (item) { return item.kind !== kind && item.modelId !== id; }).map(function (item) { return look(KINDS, item.kind, { many: "" }).many.toLowerCase(); });
    var text = model.test.state === "ok" ? "Se usará desde el próximo documento." : "Primero se prueba, entre un documento y otro. Hasta que pase la prueba sigue " + modelName(choice.modelId) + ".";
    if (others.length) text += " Será distinto del de " + others.join(" y ") + ": en la tarjeta gráfica solo cabe uno, y cambiar de uno a otro tarda.";
    if (others.length && kind === "line_proposal") text += " LedgerHarbour espera una categoría 40 segundos como mucho; si el cambio tarda más, no habrá propuesta.";
    return text + (model.isDefault ? "" : " La prueba no mide si lee bien: revisa sus primeras lecturas.");
  }
  function recommended() { return models.models.find(function (model) { return model.isDefault; }); }
  function drawAdvice() {
    var best = recommended();
    var other = best ? models.choices.filter(function (choice) { return (choice.pendingModelId || choice.modelId) !== best.id; }) : [];
    $("advice").hidden = !best;
    if (!best) return;
    say($("advice-text"), other.length
      ? "Lo recomendado es usar " + name(best.name) + " para todo: es el que viene configurado en este lector, y con el mismo para todo se espera menos entre documentos."
      : "Usas el modelo recomendado para todo. No hace falta cambiar nada.");
    $("advice-use").hidden = !other.length;
  }
  $("advice-use").addEventListener("click", function () {
    var trigger = $("advice-use"), best = recommended();
    if (trigger.getAttribute("aria-disabled") || !best) return;
    trigger.setAttribute("aria-disabled", "true");
    $("advice-error").hidden = true;
    models.choices.filter(function (choice) { return (choice.pendingModelId || choice.modelId) !== best.id; }).reduce(function (before, choice) {
      return before.then(function () { return choose(choice.kind, best.id); });
    }, Promise.resolve()).catch(function (error) {
      say($("advice-error"), look(CHOOSE_ERRORS, error.code, problem(error.code)));
      $("advice-error").hidden = false;
    }).then(refreshModels).then(function () {
      trigger.removeAttribute("aria-disabled");
      if (trigger.hidden) $("models-title").focus();
    });
  });
  function modelById(id) { return models.models.find(function (model) { return model.id === id; }); }
  function modelName(id) { var model = modelById(id); return model ? name(model.name) : "un modelo que ya no está en este PC"; }
  function drawChoice(kind) {
    if (!models) return;
    var ui = choosers[kind], needsImages = kind !== "line_proposal";
    var choice = models.choices.find(function (item) { return item.kind === kind; });
    // This reader may be set up without some kind of job.
    ui.row.hidden = !choice;
    if (!choice) return;
    var pending = choice.pendingModelId && choice.pendingModelId !== choice.modelId ? choice.pendingModelId : null;
    var names = models.models.map(function (model) { return model.name; });
    var options = models.models.map(function (model) {
      var twin = names.indexOf(model.name) !== names.lastIndexOf(model.name);
      return { id: model.id, off: needsImages && !model.images,
        text: model.name + (twin ? " (" + model.source + ")" : "") + (model.isDefault ? " · recomendado" : "") + (needsImages && !model.images ? " · no sirve: no lee fotos" : "") };
    });
    if (!modelById(choice.modelId)) options.unshift({ id: choice.modelId, off: true, text: "El modelo en uso no está en este PC" });
    var sig = JSON.stringify(options);
    var target = pending || choice.modelId;
    // An open list is left alone; it catches up when the person leaves it.
    if (document.activeElement !== ui.select || !ui.select.options.length) {
      if (sig !== ui.sig) {
        var kept = ui.select.value;
        ui.select.replaceChildren.apply(ui.select, options.map(function (option) { return h("option", { value: option.id, disabled: option.off }, option.text); }));
        ui.sig = sig;
        if (ui.dirty && options.some(function (option) { return option.id === kept && !option.off; })) ui.select.value = kept;
        else ui.dirty = false;
      }
      if (!ui.dirty && ui.select.value !== target) ui.select.value = target;
    }
    if (ui.select.value === target) ui.dirty = false;
    // Not «disabled»: that would throw the keyboard out of the button it has just pressed.
    if (ui.select.value === target) ui.use.setAttribute("aria-disabled", "true");
    else ui.use.removeAttribute("aria-disabled");
    say(ui.effect, effectText(kind, ui.select.value, choice));
    var text, bad = false;
    var tried = pending || (asked[kind] && asked[kind] !== choice.modelId ? asked[kind] : null);
    var test = tried && modelById(tried) ? modelById(tried).test : null;
    var still = " Mientras tanto se usa " + modelName(choice.modelId) + ".";
    if (test && test.state === "failed") {
      var why = look(REASONS, test.reason, ["motivo desconocido", "Elige otro modelo."]);
      text = "La prueba de " + modelName(tried) + " falló: " + why[0] + ". " + why[1] + " Se sigue usando " + modelName(choice.modelId) + ".";
      bad = true;
    } else if (pending && test && test.state === "running") text = "Probando " + modelName(pending) + "." + still;
    else if (pending) text = modelName(pending) + " espera su prueba, que se hace entre trabajos y con sitio libre en la tarjeta." + still;
    else if (modelById(choice.modelId)) text = modelById(choice.modelId).name + (modelById(choice.modelId).isDefault ? " · recomendado" : "");
    else { text = "El modelo en uso ya no está en este PC. Elige otro."; bad = true; }
    say(ui.state, text);
    ui.state.className = bad ? "state bad" : "state";
  }
  function testText(test) {
    if (test.state === "queued") return "En cola";
    if (test.state === "running") return "Probando ahora";
    if (test.state === "ok") return "Correcta" + (typeof test.tokensPerSecond === "number" ? ", " + Math.round(test.tokensPerSecond).toLocaleString("es-ES") + " tokens/s" : "");
    if (test.state === "failed") { var why = look(REASONS, test.reason, ["motivo desconocido", ""]); return "Falló: " + why[0] + ". " + why[1]; }
    return "Sin probar. Se prueba al elegirlo.";
  }
  var modelsSig = "";
  function drawModels() {
    KIND_ORDER.forEach(drawChoice);
    drawAdvice();
    say($("found-title"), "Modelos en este PC (" + models.models.length + ")");
    if (!models.models.length) $("found").open = true;
    $("models-ready").hidden = false;
    $("models-none").hidden = models.models.length > 0;
    modelsTable.node.hidden = !models.models.length;
    var sig = JSON.stringify([models.models, models.loadedId]);
    if (sig === modelsSig) return;
    modelsSig = sig;
    modelsTable.body.replaceChildren.apply(modelsTable.body, models.models.map(function (model) {
      var notes = [str(model.source)];
      if (model.isDefault) notes.push("recomendado");
      if (model.id === models.loadedId) notes.push("en marcha ahora");
      return h("tr", { role: "row" },
        td("m1", "", [str(model.name), h("span", { class: "block small muted" }, notes.join(" · "))]),
        td("m2 end", "", size(model.sizeMb)), td("m5 nowrap", "", model.images ? "Lee fotos" : "Solo texto"),
        td("m6", "Prueba:", h("span", { class: model.test.state === "failed" ? "bad" : null }, testText(model.test))));
    }));
  }
  function refreshModels() {
    return call("api/models").then(function (view) {
      models = view;
      $("models-error").hidden = true;
      $("models-loading").hidden = true;
      drawModels();
    }, function () {
      $("models-loading").hidden = true;
      $("models-error").hidden = !!models;
    });
  }
  $("models-retry").addEventListener("click", refreshModels);
  $("rescan").addEventListener("click", function () {
    var trigger = $("rescan");
    if (trigger.getAttribute("aria-disabled")) return;
    trigger.setAttribute("aria-disabled", "true");
    say($("rescan-state"), "Buscando…");
    call("api/models/rescan", {}).then(refreshModels).then(function () {
      say($("rescan-state"), models ? plural(models.models.length, "modelo encontrado", "modelos encontrados") + "." : "");
    }, function (error) { say($("rescan-state"), problem(error.code)); }).then(function () { trigger.removeAttribute("aria-disabled"); });
  });

  // ----------------------------------------------------------------- audit
  // Not refreshed by itself: a row someone is reading must not move or close.
  var audit = { next: null, seq: 0 };
  function auditRange() {
    var query = new URLSearchParams();
    if ($("a-from").value) query.set("from", $("a-from").value);
    if ($("a-to").value) query.set("to", $("a-to").value);
    return query;
  }
  function drawAuditState(state) {
    var box = $("audit-state");
    box.className = "notice" + (state.ok ? (state.waiting ? " warning" : "") : " error");
    box.replaceChildren(h("div", null,
      h("p", null, h("strong", null, "Estado del historial: "), str(state.title) + "."),
      state.waiting ? h("p", null, "Hay anotaciones que no se han podido escribir y esperan en memoria. Comprueba que el disco tiene sitio y no cierres el lector.") : null,
      arr(state.problems).map(function (text) { return h("p", null, str(text)); }),
      arr(state.notes).map(function (text) { return h("p", { class: "small" }, str(text)); })));
    box.hidden = false;
  }
  function auditRow(item) {
    return h("details", null,
      h("summary", null, h("span", { class: "num" }, when(item.at)), h("strong", null, str(item.title)), h("span", { class: "muted" }, str(item.summary))),
      h("ul", null, arr(item.lines).map(function (line) { return h("li", null, str(line)); }),
        h("li", { class: "small muted" }, "Anotación " + item.seq + ". " + str(item.reader) + ". Huella de la anotación: " + str(item.hash))));
  }
  function refreshAudit(before) {
    var seq = ++audit.seq, query = auditRange();
    if (before) query.set("before", String(before));
    $("audit-more").disabled = true;
    $("audit-error").hidden = true;
    return call("api/audit?" + query).then(function (page) {
      if (seq !== audit.seq) return;
      var rows = arr(page.items).map(auditRow), box = $("audit-list");
      if (before) box.append.apply(box, rows);
      else box.replaceChildren.apply(box, rows);
      audit.next = page.next;
      $("audit-more").hidden = !page.next;
      $("audit-more").disabled = false;
      say($("audit-count"), page.total ? plural(page.total, "anotación", "anotaciones") : "No hay anotaciones en esas fechas.");
      drawAuditState(obj(page.state));
      if (before && rows.length) rows[0].querySelector("summary").focus({ preventScroll: true });
    }, function (error) {
      if (seq !== audit.seq) return;
      $("audit-more").disabled = false;
      say($("audit-problem"), error.code === "not_found" ? "Este lector no guarda el historial de auditoría." : problem(error.code));
      $("audit-error").hidden = false;
      say($("audit-count"), "");
    });
  }
  $("audit-range").addEventListener("submit", function (event) { event.preventDefault(); refreshAudit(); });
  $("a-from").addEventListener("change", function () { refreshAudit(); });
  $("a-to").addEventListener("change", function () { refreshAudit(); });
  $("audit-more").addEventListener("click", function () { refreshAudit(audit.next); });
  $("audit-retry").addEventListener("click", function () { refreshAudit(); });
  $("audit-csv").addEventListener("click", function () {
    var link = h("a", { href: "api/audit/csv?" + auditRange(), download: "auditoria-ledgerharbour.csv" });
    document.body.append(link);
    link.click();
    link.remove();
  });

  // ---------------------------------------------------------------- routes
  var view = "", listScroll = 0;
  function route(first) {
    var hash = location.hash, id = null;
    if (hash.indexOf("#/historial/") === 0) { try { id = decodeURIComponent(hash.slice(12)); } catch { id = ""; } }
    var next = hash === "#/modelos" ? "models" : hash === "#/auditoria" ? "audit" : id ? "detail" : "history";
    if (view === "history" && next !== "history") listScroll = lastScroll;
    var from = view;
    view = next;
    detailSeq++;
    $("history").hidden = view !== "history";
    $("detail").hidden = view !== "detail";
    $("models").hidden = view !== "models";
    $("audit").hidden = view !== "audit";
    $("nav-history").toggleAttribute("aria-current", false);
    $("nav-models").toggleAttribute("aria-current", false);
    $("nav-audit").toggleAttribute("aria-current", false);
    $(view === "models" ? "nav-models" : view === "audit" ? "nav-audit" : "nav-history").setAttribute("aria-current", view === "detail" ? "true" : "page");
    document.title = (view === "models" ? "Modelos" : view === "audit" ? "Auditoría" : "Historial") + " · Lector de LedgerHarbour";
    if (view === "detail") { scrollTo(0, 0); openDetail(id); }
    if (view === "history") {
      drawList();
      refreshList(!list.loaded);
      if (from === "detail") scrollTo(0, listScroll);
      else if (!first) scrollTo(0, 0);
      if (!first) $("history-title").focus({ preventScroll: true });
    }
    if (view === "audit") {
      refreshAudit();
      if (!first) { scrollTo(0, 0); $("audit-title").focus({ preventScroll: true }); }
    }
    if (view === "models") {
      refreshModels();
      if (!first) { scrollTo(0, 0); $("models-title").focus({ preventScroll: true }); }
    }
  }
  // The browser may move the page before hashchange: the last position seen on the list is what counts.
  var lastScroll = 0;
  addEventListener("scroll", function () { if (view === "history" && !/^#\/(historial\/|modelos|auditoria)/.test(location.hash)) lastScroll = scrollY; }, { passive: true });
  addEventListener("hashchange", function () { route(false); });

  // Its address would count as a view, so it only moves the focus.
  $("skip").addEventListener("click", function (event) { event.preventDefault(); $("main").focus(); });

  var ticks = 0, polling = false;
  function poll() {
    if (document.hidden || polling) return;
    polling = true;
    var work = [refreshStatus()];
    if (view === "models") work.push(refreshModels());
    if (view === "history" && !list.failed && ticks++ % 2 === 1) work.push(refreshList(false));
    Promise.allSettled(work).then(function () { polling = false; });
  }
  // First, so that what the reader does now shows before anything else.
  refreshStatus();
  route(true);
  setInterval(poll, 3000);
  document.addEventListener("visibilitychange", poll);
})();
`;

const HTML = String.raw`<a id="skip" class="skip" href="#main">Ir al contenido</a>
<header><div class="wrap bar">
  <div class="brand">LedgerHarbour <span>· Lector de este PC</span></div>
  <nav aria-label="Secciones"><a id="nav-history" href="#/historial">Historial</a><a id="nav-models" href="#/modelos">Modelos</a><a id="nav-audit" href="#/auditoria">Auditoría</a></nav>
</div></header>
<div class="wrap"><div id="lost" class="notice error" role="alert" hidden><div><strong>El lector no responde.</strong> Puede que se haya cerrado o reiniciado. Abre esta página otra vez desde el icono de LedgerHarbour, junto al reloj: «Historial y modelos…».</div></div>
<div id="model-notice" class="notice warning" role="status" hidden><div id="model-notice-text"></div></div></div>
<main id="main" class="wrap" tabindex="-1">
  <div id="history" class="view" hidden>
    <div id="now" class="now" hidden>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path id="now-mark" d=""/></svg>
      <div>
        <h1 id="history-title" tabindex="-1">Lector de este PC</h1>
        <p id="now-text" class="prose muted num"></p>
        <progress id="now-pages" aria-label="Páginas leídas" hidden></progress>
        <p id="today" class="num"></p>
        <p id="pause-error" class="bad" role="alert" hidden></p>
      </div>
      <button id="pause" type="button">Pausar</button>
    </div>
    <p id="now-said" class="sr" role="status"></p>
    <form id="filters" class="filters" role="search" aria-label="Buscar en el historial" hidden>
      <label><span class="sr">Buscar</span><input id="f-text" type="search" maxlength="200" autocomplete="off" spellcheck="false" placeholder="Buscar proveedor, importe o modelo"></label>
      <label><span class="sr">Tipo</span><select id="f-kind"><option value="">Todos los tipos</option><option value="invoice_read">Facturas</option><option value="statement_read">Extractos</option><option value="line_proposal">Movimientos</option></select></label>
      <button id="f-problems" type="button" aria-pressed="false">Con problemas</button>
    </form>
    <div>
      <p id="count" class="muted" role="status">Cargando…</p>
      <div id="jobs"></div>
      <div id="empty" class="empty" hidden>
        <p id="empty-all" class="prose">Aquí aparecerá lo que lea este PC, con lo que sacó de cada documento.</p>
        <div id="empty-filter"><p>Nada coincide con lo que buscas.</p><p><button id="unfilter" type="button">Ver todo</button></p></div>
      </div>
      <div id="list-error" class="notice error" role="alert" hidden><div id="list-problem">No se pudo cargar el historial.</div><button id="retry" type="button">Reintentar</button></div>
    </div>
    <button id="more" class="more" type="button" hidden>Cargar más</button>
    <div id="keeps" class="foot" hidden>
      <p class="muted small">Se guarda cifrado en este PC y se borra solo a los 90 días.</p>
      <button id="clear" type="button" class="quiet">Borrar todo el historial</button>
    </div>
  </div>
  <div id="detail" class="view" hidden>
    <div><a class="back" href="#/historial">← Historial</a></div>
    <div id="detail-body" class="view"></div>
  </div>
  <div id="audit" class="view" hidden>
    <div class="head">
      <h1 id="audit-title" tabindex="-1">Auditoría</h1>
      <p class="prose">Qué se hizo con cada documento, qué modelos lo leyeron, qué datos privados se taparon y qué salió de este PC.</p>
      <p class="prose muted small">Aquí no hay nombres, importes ni texto de los documentos: solo fechas, tipos de dato, cantidades y huellas. No se borra solo ni se puede borrar desde esta página.</p>
    </div>
    <div id="audit-state" role="status" hidden></div>
    <form id="audit-range" class="range" aria-label="Fechas de la auditoría">
      <label>Desde<input id="a-from" type="date"></label>
      <label>Hasta<input id="a-to" type="date"></label>
      <button id="audit-csv" type="button">Descargar CSV de estas fechas</button>
    </form>
    <p id="audit-count" class="muted small" role="status">Cargando…</p>
    <div id="audit-error" class="notice error" role="alert" hidden><div id="audit-problem"></div><button id="audit-retry" type="button">Reintentar</button></div>
    <div id="audit-list"></div>
    <button id="audit-more" class="more" type="button" hidden>Cargar más</button>
  </div>
  <div id="models" class="view" hidden>
    <div class="head">
      <h1 id="models-title" tabindex="-1">Modelos</h1>
      <p class="prose">El programa que lee cada tipo de documento.</p>
    </div>
    <p id="models-loading" role="status">Cargando…</p>
    <div id="models-error" class="notice error" role="alert" hidden><div>No se pudieron cargar los modelos.</div><button id="models-retry" type="button">Reintentar</button></div>
    <div id="models-ready" class="view" hidden>
      <div id="advice" class="notice" hidden><div><p id="advice-text"></p><p id="advice-error" class="bad" role="alert" hidden></p></div><button id="advice-use" type="button">Usar el recomendado</button></div>
      <p id="models-none" hidden>No se encontró ningún modelo. Descarga uno con LM Studio y búscalo otra vez.</p>
      <div id="choices"></div>
      <details id="found">
        <summary id="found-title">Modelos en este PC</summary>
        <div class="view">
          <div id="models-list"></div>
          <p class="prose muted small">La prueba comprueba que el modelo carga, responde y va a buena velocidad, no si lee bien. Las facturas y los extractos necesitan uno que lea fotos. Mientras se lee un extracto largo solo se atiende lo que use su mismo modelo.</p>
          <div class="listbar"><button id="rescan" type="button">Buscar modelos otra vez</button><p id="rescan-state" class="small muted" role="status"></p></div>
        </div>
      </details>
    </div>
  </div>
</main>`;

const hash = (text: string) => "'sha256-" + createHash("sha256").update(text).digest("base64") + "'";

/** Only this style and this script run, only this server is called, and text can never become markup. */
export const PAGE_CSP = [
  "default-src 'none'",
  "script-src " + hash(JS),
  "style-src " + hash(CSS),
  "connect-src 'self'",
  "img-src data:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "require-trusted-types-for 'script'",
  "trusted-types 'none'",
].join("; ");

const ICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='15' fill='%230b7772'/%3E%3Cpath d='M9 10h14M9 16h14M9 22h9' stroke='white' stroke-width='3' stroke-linecap='round'/%3E%3C/svg%3E";

/** The whole page. It holds no data: everything arrives later through the API. */
export const PAGE_HTML = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Historial · Lector de LedgerHarbour</title>
<link rel="icon" href="${ICON}">
<style>${CSS}</style>
</head>
<body>
${HTML}
<script>${JS}</script>
</body>
</html>
`;
/** For the tests. */
export const PAGE_SCRIPT = JS;

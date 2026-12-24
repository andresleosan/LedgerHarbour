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

.notice { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 1rem; padding: 0.75rem 1rem; border-radius: 10px; background: var(--sunken); }
.notice > div { flex: 1 1 16rem; min-width: 0; overflow-wrap: anywhere; }
.notice.error { background: var(--danger-soft); color: var(--danger-strong); }
.notice.warning { background: var(--warning-soft); color: var(--warning); }
#lost { margin-top: 1rem; }

.filters { display: grid; grid-template-columns: 12rem 12rem minmax(0, 1fr); gap: 0.75rem; }
.listbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem 1rem; min-height: 2.75rem; }
.more { justify-self: center; }
#clear { margin-right: -1rem; }
.remove { margin-left: -1rem; }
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
.jobs a { font-weight: 600; text-decoration: none; }
.jobs a:hover { text-decoration: underline; }
.jobs td.c-model { max-width: 14rem; }

.facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 0.375rem 1.5rem; }
.cols .facts { grid-template-columns: 9.5rem minmax(0, 1fr); }
.facts dt { color: var(--muted); }
.facts dd { overflow-wrap: anywhere; }
.section { display: grid; gap: 0.75rem; padding-top: 1.25rem; border-top: 1px solid var(--border); }
.section > * { min-width: 0; }
.section tr:last-child td { border-bottom: 0; }
.cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 3rem; align-items: start; }
details summary { display: inline-flex; align-items: center; min-height: 2.75rem; color: var(--brand-strong); font-weight: 600; cursor: pointer; }
details ul { padding-left: 1.25rem; }
.back { display: inline-flex; align-items: center; min-height: 2.75rem; font-weight: 600; text-decoration: none; }
.back:hover { text-decoration: underline; }

.choice { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 0.5rem 0.75rem; padding: 1.25rem 0; border-top: 1px solid var(--border); }
.choice label { font-size: 1.125rem; }
.choice p { grid-column: 1 / -1; max-width: 44rem; overflow-wrap: anywhere; }

.range { display: flex; flex-wrap: wrap; align-items: end; gap: 0.75rem; }
.range label { flex: 0 1 12rem; }
#audit-list details { border-top: 1px solid var(--border); }
#audit-list summary { display: grid; grid-template-columns: 11.5rem minmax(0, 14rem) minmax(0, 1fr); gap: 0.125rem 1rem; padding: 0.625rem 0; font-weight: 400; color: var(--ink); }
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
  .filters { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .filters label:last-child { grid-column: 1 / -1; }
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
  .jobs td.c-model { max-width: none; }
  .lbl { display: inline; }
  .choice { grid-template-columns: minmax(0, 1fr); }
  #audit-list summary { grid-template-columns: minmax(0, 1fr); }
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
    invoice_read: { one: "Factura", many: "Facturas", now: "leyendo una factura" },
    statement_read: { one: "Extracto", many: "Extractos", now: "leyendo un extracto" },
    line_proposal: { one: "Propuesta de categoría", many: "Propuestas de categoría", now: "proponiendo una categoría" }
  };
  var KIND_ORDER = ["invoice_read", "statement_read", "line_proposal"];
  var FAILURES = {
    refused: ["el modelo no quiso responder", "Prueba con otro modelo para este tipo de trabajo."],
    cut_off: ["la respuesta quedó cortada", "Suele pasar con documentos muy largos. Prueba a subirlo en partes o con otro modelo."],
    invalid_answer: ["la respuesta del modelo no se entendía", "Vuelve a intentarlo desde LedgerHarbour. Si se repite, elige otro modelo."],
    model_unavailable: ["el modelo no estaba disponible", "Comprueba en «Modelos» que el modelo elegido funciona y que la tarjeta gráfica está libre."],
    unreadable: ["el documento no se pudo leer", "Comprueba que el archivo se abre bien y que la foto está nítida."],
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
  var NOTICES = {
    missing: "falta un archivo en este PC. El lector sigue con lo que pueda cargar. Descárgalo otra vez.",
    changed: "su archivo no es el que se usaba. Se prueba antes de usarse. Si no lo has actualizado tú, descárgalo otra vez.",
    tested: "su archivo no es el que se usaba. La prueba de carga fue bien. Revisa sus primeras lecturas."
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
    needs_images: "Ese modelo no lee imágenes y no sirve para este tipo de trabajo.",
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
  var misses = 0;
  function reached(ok) {
    misses = ok ? 0 : misses + 1;
    // One miss can be the PC waking up.
    $("lost").hidden = misses < 2;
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

  // ------------------------------------------------------------- status line
  function nowText(status) {
    var app = obj(status.app), engine = obj(status.engine);
    var jobs = arr(status.jobs).map(function (job) {
      return look(KINDS, job.kind, { now: "trabajando" }).now + (job.page && job.pages ? ", página " + job.page + " de " + job.pages : "");
    });
    var paused = status.paused ? "en pausa, no toma trabajos nuevos" : "";
    var held = engine.reason ? ", esperando porque " + look(REASONS, engine.reason, ["el motor no está listo"])[0] : "";
    if (jobs.length) return jobs.join("; ") + held + (paused ? " (" + paused + ")" : "") + ".";
    if (paused) return paused + ".";
    if (app.ok === false) return "sin conexión con LedgerHarbour" + (app.lastContactAt ? " desde el " + when(app.lastContactAt) : "") + ". Se sigue intentando.";
    if (engine.reason) return "esperando, porque " + look(REASONS, engine.reason, ["el motor no está listo"])[0] + ".";
    if (engine.state === "starting") return "cargando el modelo.";
    if (engine.state !== "ready") return "ningún trabajo en marcha. El modelo no está cargado.";
    return "ningún trabajo en marcha. El lector está listo.";
  }
  // Changed files are told everywhere until they have been tested; after that, only next to the models.
  function drawNotices(status) {
    var texts = arr(status.models).map(obj).filter(function (model) { return model.state !== "tested" || view === "models"; }).map(function (model) {
      return name(str(model.name)) + ": " + look(NOTICES, model.state, "ha cambiado.") + (model.at ? " Cambió el " + when(model.at) + "." : "");
    });
    say($("model-notice-text"), texts.join(" "));
    $("model-notice").hidden = !texts.length;
  }
  function refreshStatus() {
    return call("api/status").then(function (status) { say($("now"), capital(nowText(status))); drawNotices(status); }, function () {
      if (misses >= 2) say($("now"), "No se sabe: el lector no responde.");
    });
  }

  // ----------------------------------------------------------- history list
  var list = { rows: [], next: null, total: 0, loaded: false, failed: false, seq: 0, busy: false };
  var filters = { kind: "", result: "", text: "" };
  var rowNodes = new Map();
  var jobsTable = table("Trabajos", ["Fecha", "Documento", ">Importe", "Modelo", ">Duración", "Resultado"], "jobs");
  $("jobs").append(jobsTable.node);

  function filtering() { return !!(filters.kind || filters.result || filters.text); }
  function legacy(entry) { return !entry.summary && !entry.model; }
  function resultText(entry) {
    if (entry.result === "failed") return "Falló: " + look(FAILURES, entry.failure, ["motivo desconocido"])[0];
    if (entry.result === "not_delivered") return "No entregado";
    return "Correcto";
  }
  function kindName(entry) { return look(KINDS, entry.kind, { one: "Trabajo" }).one; }
  function rowOf(entry) {
    var sum = entry.summary;
    var extra = [];
    if (sum && str(sum.title)) extra.push(kindName(entry));
    if (sum && sum.pages) extra.push(plural(sum.pages, "página", "páginas"));
    if (sum && typeof sum.rows === "number") extra.push(entry.kind === "statement_read" ? plural(sum.rows, "movimiento", "movimientos") : plural(sum.rows, "línea", "líneas"));
    if (legacy(entry)) extra.push("Sin contenido guardado");
    var warnings = sum && sum.warnings ? plural(sum.warnings, "aviso", "avisos") : "";
    return h("tr", { role: "row" },
      td("m3 nowrap", "", when(entry.startedAt)),
      td("m1", "", [
        h("a", { href: "#/historial/" + encodeURIComponent(entry.id) }, (sum && str(sum.title)) || kindName(entry)),
        extra.length ? h("span", { class: "block small muted" }, extra.join(" · ")) : null
      ]),
      td("m2 end", "", sum ? str(sum.amount) : ""),
      td("m6 c-model", "", str(entry.model)),
      td("m4 end", "", lasted(entry.ms)),
      td("m5", "", [
        h("span", { class: entry.result === "ok" ? null : "bad" }, resultText(entry)),
        warnings ? h("span", { class: "block small warn" }, warnings) : null
      ]));
  }
  function drawList() {
    var body = jobsTable.body;
    var wanted = new Set(list.rows.map(function (entry) { return entry.id; }));
    // Leaving rows go first, so the ones that stay are never moved and keep the focus.
    rowNodes.forEach(function (node, id) { if (!wanted.has(id)) { node.remove(); rowNodes.delete(id); } });
    var at = body.firstChild;
    list.rows.forEach(function (entry) {
      var node = rowNodes.get(entry.id);
      if (!node) rowNodes.set(entry.id, (node = rowOf(entry)));
      if (node === at) at = at.nextSibling;
      else body.insertBefore(node, at);
    });
    var some = list.rows.length > 0;
    jobsTable.node.hidden = !some;
    $("more").hidden = !list.next;
    $("more").disabled = list.busy;
    say($("more"), list.busy ? "Cargando…" : "Cargar más");
    $("list-error").hidden = !list.failed;
    $("empty").hidden = some || !list.loaded || list.failed;
    $("empty-all").hidden = filtering();
    $("empty-filter").hidden = !filtering();
    $("clear").hidden = !some && !filtering();
    say($("count"), !list.loaded ? (list.failed ? "" : "Cargando…")
      : some ? plural(list.total, "trabajo", "trabajos") + (filtering() ? (list.total === 1 ? " coincide" : " coinciden") : "") : filtering() ? "Ninguno coincide" : "");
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
    var next = { kind: $("f-kind").value, result: $("f-result").value, text: $("f-text").value.trim() };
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
      if (first) first.querySelector("a").focus({ preventScroll: true });
    }, function (error) {
      if (seq !== list.seq) return;
      list.busy = false;
      drawList();
      say($("count"), problem(error.code));
    });
  });
  $("retry").addEventListener("click", function () { refreshList(true); });
  $("f-kind").addEventListener("change", applyFilters);
  $("f-result").addEventListener("change", applyFilters);
  var typing;
  $("f-text").addEventListener("input", function () { clearTimeout(typing); typing = setTimeout(applyFilters, 300); });
  $("filters").addEventListener("submit", function (event) { event.preventDefault(); applyFilters(); });
  $("unfilter").addEventListener("click", function () {
    $("f-kind").value = $("f-result").value = $("f-text").value = "";
    applyFilters();
    $("f-kind").focus();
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
    var shown = output.paper ? obj(output.paper) : null;
    var fields = obj(output.fields), lines = arr(output.lines), left = arr(output.warnings).map(obj);
    function take(field) {
      var mine = left.filter(function (w) { return w.field === field; });
      left = left.filter(function (w) { return w.field !== field; });
      return Array.from(new Set(mine.map(function (w) { return warningText(w.code); })));
    }
    function fact(label, value, field) {
      return [label, [str(value) || h("span", { class: "muted" }, "No leído"), warningNote(take(field))]];
    }
    var who = facts([
      fact("Proveedor", fields.supplier, "supplier"),
      fact("Número de GST", output.supplierGstNumber, "supplierGstNumber"),
      fact("Número de factura", fields.invoiceNumber, "invoiceNumber"),
      fact("Fecha", fields.invoiceDate, "invoiceDate"),
      fact("Vencimiento", fields.dueDate, "dueDate")
    ]);
    var amounts = facts([
      fact("Subtotal", fields.subtotal, "subtotal"),
      fact("GST", fields.taxAmount, "taxAmount"),
      fact("Total", fields.total, "total"),
      fact("Moneda", fields.currencyReference, "currencyReference"),
      shown ? ["Documento", look(PAPERS, shown.kind, "No está claro")] : null,
      shown ? ["Pago según el papel", look(PAYMENTS, shown.payment, "No está claro")] : null,
      ["Origen", output.textLayer ? "Texto del PDF" : "Imagen (foto o escaneado)"],
      secondReader(output)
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
        ["Saldo final", str(output.closingBalance) || "No leído"],
        typeof output.textEvidence === "boolean" ? ["Texto del PDF", output.textEvidence ? "Contiene todos los datos leídos" : "No contiene todos los datos leídos"] : null,
        secondReader(output)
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
      h("section", { class: "section", "aria-label": "Movimiento" }, h("h2", null, "Movimiento"), facts([
        ["Descripción", str(line.description) || "—"], ["Fecha", when(line.date, day)], ["Importe", pounds(line.amountPence) || "—"],
        str(input.ownerText) ? ["Lo que escribiste", str(input.ownerText)] : null
      ])),
      h("section", { class: "section", "aria-label": "Propuesta" }, h("h2", null, "Propuesta"), facts([
        ["Opción elegida", chosen ? h("strong", null, str(chosen.label) || "Sin nombre") : "La opción ya no se puede mostrar"],
        ["Motivo", str(output.reason) || "—"],
        str(output.ruleText) ? ["Regla", str(output.ruleText)] : null,
        ["Decidido por", look(SOURCES, output.source, "Desconocido")],
        has(AGREEMENTS, output.agreement) ? ["Confirmación", AGREEMENTS[output.agreement]] : null,
        output.externalPending ? ["Pendiente", "Hay una consulta externa sin respuesta"] : null
      ]))
    ];
    if (options.length) out.push(h("details", null, h("summary", null, "Ver las opciones que tenía (" + options.length + ")"),
      h("ul", null, options.map(function (option) { return h("li", null, str(option.label) || "Sin nombre", option === chosen ? h("strong", null, " (elegida)") : null); }))));
    return out;
  }
  function detailView(record) {
    var title = (record.summary && str(record.summary.title)) || kindName(record);
    var parts = [
      h("div", { class: "head" }, h("h1", { tabindex: "-1" }, title)),
      facts([
        record.summary && str(record.summary.title) ? ["Tipo", kindName(record)] : null,
        ["Fecha", when(record.startedAt)],
        ["Duración", lasted(record.ms)],
        ["Modelo", str(record.model) || "No se anotó"],
        record.attempt > 1 ? ["Intento", String(record.attempt)] : null,
        ["Resultado", h("span", { class: record.result === "ok" ? null : "bad" }, resultText(record))]
      ])
    ];
    if (record.result === "failed") parts.push(h("div", { class: "notice" }, h("div", null, look(FAILURES, record.failure, ["", "Vuelve a intentarlo desde LedgerHarbour."])[1])));
    if (record.result === "not_delivered") parts.push(h("div", { class: "notice" }, h("div", null, "LedgerHarbour no aceptó este resultado o ya había dado el trabajo a otro lector. Allí no se guardó nada de este intento.")));
    if (record.output && typeof record.output === "object") {
      var output = obj(record.output);
      parts = parts.concat(record.kind === "invoice_read" ? invoiceView(output) : record.kind === "statement_read" ? statementView(output) : proposalView(output, obj(record.input)));
    } else if (legacy(record)) parts.push(h("p", { class: "prose" }, "Este trabajo es anterior al historial. Solo se conservan su tipo, su fecha y su resultado: lo que se leyó no se guardó en este PC."));
    else if (record.result !== "failed") parts.push(h("p", { class: "prose" }, "De este trabajo no hay contenido guardado."));
    parts.push(h("div", { class: "section" }, h("div", { class: "remove" }, button("Borrar este registro", "quiet", function () {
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
  var modelsTable = table("Modelos encontrados", ["Modelo", ">Tamaño", "Imágenes", "Prueba"]);
  $("models-list").append(modelsTable.node);
  KIND_ORDER.forEach(function (kind) {
    var select = h("select", { "aria-describedby": "state-" + kind });
    var state = h("p", { id: "state-" + kind });
    var error = h("p", { class: "bad", role: "alert", hidden: true });
    var use = button("Usar este modelo", "primary", function () {
      var id = select.value;
      if (use.getAttribute("aria-disabled")) return;
      use.setAttribute("aria-disabled", "true");
      error.hidden = true;
      call("api/models/choose", { kind: kind, modelId: id }).then(function () {
        asked[kind] = id;
        chooser.dirty = false;
        return refreshModels();
      }).catch(function (reason) {
        error.textContent = look(CHOOSE_ERRORS, reason.code, problem(reason.code));
        error.hidden = false;
      }).then(function () { drawChoice(kind); });
    });
    var chooser = choosers[kind] = { select: select, use: use, state: state, error: error, dirty: false, sig: "" };
    select.addEventListener("change", function () { chooser.dirty = true; error.hidden = true; drawChoice(kind); });
    select.addEventListener("blur", function () { drawChoice(kind); });
    chooser.row = h("div", { class: "choice" }, h("label", null, KINDS[kind].many, select), use, state, error);
    $("choices").append(chooser.row);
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
        text: model.name + (twin ? " (" + model.source + ")" : "") + " · " + size(model.sizeMb) + " · " + (model.images ? "lee imágenes" : needsImages ? "no sirve: no lee imágenes" : "no lee imágenes") };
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
    else text = capital(modelById(choice.modelId) ? "en uso: " + modelById(choice.modelId).name + "." : "el modelo en uso ya no está en este PC. Elige otro.");
    say(ui.state, text);
    ui.state.className = bad ? "small bad" : "small muted";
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
    $("models-ready").hidden = false;
    $("models-none").hidden = models.models.length > 0;
    modelsTable.node.hidden = !models.models.length;
    var sig = JSON.stringify([models.models, models.loadedId]);
    if (sig === modelsSig) return;
    modelsSig = sig;
    modelsTable.body.replaceChildren.apply(modelsTable.body, models.models.map(function (model) {
      var notes = [str(model.source)];
      if (model.isDefault) notes.push("predeterminado");
      if (model.id === models.loadedId) notes.push("cargado ahora en la tarjeta");
      return h("tr", { role: "row" },
        td("m1", "", [str(model.name), h("span", { class: "block small muted" }, notes.join(" · "))]),
        td("m2 end", "", size(model.sizeMb)), td("m5 nowrap", "", model.images ? "Lee imágenes" : "Solo texto"),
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
  route(true);
  refreshStatus();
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
    <div class="head">
      <h1 id="history-title" tabindex="-1">Historial</h1>
      <p><strong>Ahora:</strong> <span id="now">Consultando…</span></p>
      <p class="muted small prose">Lo que lee este PC se guarda aquí cifrado durante 90 días y después se borra solo.</p>
    </div>
    <form id="filters" class="filters" role="search" aria-label="Filtrar el historial">
      <label>Tipo<select id="f-kind"><option value="">Todos</option><option value="invoice_read">Facturas</option><option value="statement_read">Extractos</option><option value="line_proposal">Propuestas de categoría</option></select></label>
      <label>Resultado<select id="f-result"><option value="">Todos</option><option value="ok">Correctos</option><option value="failed">Fallidos</option><option value="not_delivered">No entregados</option></select></label>
      <label>Buscar<input id="f-text" type="search" maxlength="200" autocomplete="off" spellcheck="false" placeholder="Proveedor, importe o modelo"></label>
    </form>
    <div>
      <div class="listbar"><p id="count" class="muted small" role="status">Cargando…</p><button id="clear" type="button" class="quiet" hidden>Borrar todo el historial</button></div>
      <div id="jobs"></div>
      <div id="empty" class="empty" hidden>
        <p id="empty-all" class="prose">Todavía no hay trabajos. Aquí aparecerán las facturas, los extractos y las propuestas de categoría que haga este PC.</p>
        <div id="empty-filter"><p>Ningún trabajo coincide con el filtro.</p><p><button id="unfilter" type="button">Quitar el filtro</button></p></div>
      </div>
      <div id="list-error" class="notice error" role="alert" hidden><div id="list-problem">No se pudo cargar el historial.</div><button id="retry" type="button">Reintentar</button></div>
    </div>
    <button id="more" class="more" type="button" hidden>Cargar más</button>
  </div>
  <div id="detail" class="view" hidden>
    <div><a class="back" href="#/historial">← Volver al historial</a></div>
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
      <div>
        <p class="prose">Elige qué modelo hace cada tipo de trabajo. Un modelo nuevo se prueba antes de usarse.</p>
        <p class="prose muted small">En la tarjeta gráfica solo cabe un modelo a la vez. Si eliges modelos distintos, hay que esperar cada vez que se cambia de uno a otro. LedgerHarbour espera una propuesta de categoría 40 segundos como mucho: si el cambio tarda más, esa propuesta se queda sin respuesta. Mientras se lee un extracto largo solo se atienden facturas y propuestas que usen su mismo modelo.</p>
        <p class="prose muted small">La prueba comprueba que el modelo carga, responde y va a buena velocidad. No comprueba si lee bien: revisa sus primeras lecturas.</p>
        <p class="prose muted small">Las facturas y los extractos pueden llegar en foto o escaneados. Por eso necesitan un modelo que lea imágenes.</p>
      </div>
    </div>
    <p id="models-loading" role="status">Cargando…</p>
    <div id="models-error" class="notice error" role="alert" hidden><div>No se pudieron cargar los modelos.</div><button id="models-retry" type="button">Reintentar</button></div>
    <div id="models-ready" class="view" hidden>
      <div id="choices"></div>
      <section class="section" aria-labelledby="found-title">
        <h2 id="found-title">Modelos en este PC</h2>
        <p id="models-none" hidden>No se encontró ningún modelo. Descarga uno con LM Studio y búscalo otra vez.</p>
        <div id="models-list"></div>
        <div class="listbar"><button id="rescan" type="button">Buscar modelos otra vez</button><p id="rescan-state" class="small muted" role="status"></p></div>
      </section>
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

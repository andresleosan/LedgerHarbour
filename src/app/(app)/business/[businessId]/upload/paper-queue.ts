/**
 * The papers one browser tab is sending and following: up to three uploads at once, one question for all the readings, and
 * no button to press when the server asks to slow down or the connection drops. It lives outside React, so moving to another
 * page of the app does not stop an upload. After a reload only the papers' ids are remembered (never a name or a content).
 */
import type { InvoiceReadings, InvoiceReadingView } from "@/modules/invoices/invoice-reading";
import type { PendingInvoice, PendingInvoices } from "@/modules/invoices/pending-invoices";

import { handFile } from "../movements/import/handed-file";
import { fingerprintOf, isCsv, MAX_FILE_BYTES, shrinkPhoto } from "./upload-file";

export const UPLOADS_AT_ONCE = 3;
/** Fingerprints asked about together, so the first papers leave before the last ones are looked at. */
const CHECK_AT_ONCE = 10;
const IDS_AT_ONCE = 100;
const POLL_MS = 3000;
const LIMIT_WAIT_S = 60;
/** Lost connections with the browser saying it is online, before a paper is given back to the owner. */
const MAX_LOST = 5;
const SIGNING_OUT = "lh:signing-out";

/** A paper of the business that is this same file (POST /documents/check, or a refused duplicate). */
export interface ExistingPaper { documentId: string; invoiceId: string | null; statementReadingId: string | null; checksum?: string; uploadedAt?: string; replaceable?: boolean; /** The owner threw its invoice away: it can be brought back. */ discarded?: boolean; /** Approved and voided afterwards: it can be reviewed again. */ voided?: boolean }
export interface PaperError { code: string; pages?: number; maxPages?: number }
/** What an invoice just read says: `pending` while it waits for the owner. */
export interface PaperInvoice { id: string; supplier: string | null; total: string | null; currencyReference: string | null; pending: PendingInvoice | null; /** Thrown away before approving it, or cancelled afterwards: it is not in the books. */ gone?: "discarded" | "voided" }
export interface PaperStatement { id: string; status: string }

export interface Paper {
  key: string;
  name: string;
  /**
   * "waiting": to be sent. "sending": on its way. "reading": stored, its reading is followed (or done). "statement": a bank
   * statement. "kept": only filed. "duplicate": it was already there. "refused": not stored, or could not be sent.
   */
  step: "waiting" | "sending" | "reading" | "statement" | "kept" | "duplicate" | "refused";
  file?: File;
  previewUrl?: string;
  /** Looked at on this device: fits, and is not one the business already has. */
  checked?: boolean;
  checksum?: string;
  other?: { type: string; year: string };
  /** The owner said it is an invoice, so it is not looked at as a statement. */
  asInvoice?: boolean;
  documentId?: string;
  reading?: InvoiceReadingView;
  invoice?: PaperInvoice;
  /** null: it looks like a statement and nothing was stored. */
  statement?: PaperStatement | null;
  /** A bank's CSV: it stays here, unsent, until the owner takes it to the import. */
  csv?: boolean;
  existing?: ExistingPaper;
  error?: PaperError;
  /** The last thing asked of it could not be done. */
  failedAction?: boolean;
  busy?: boolean;
  lost?: number;
  /** Sent before without hearing the answer, so the server may already have it. */
  resent?: boolean;
}

/** Everything stops for a moment and goes on by itself. */
export interface Hold { reason: "limit" | "offline"; until: number }
export interface QueueState { papers: readonly Paper[]; hold: Hold | null; /** The session ended: nothing is asked or sent until somebody comes back signed in. */ signedOut?: boolean }
export const EMPTY_QUEUE: QueueState = { papers: [], hold: null };

type UploadAnswer =
  | { looksLike: "bank_statement"; document?: { id: string }; statement?: { id: string; status: string } | null }
  | { id: string; looksLike?: undefined; reading?: InvoiceReadingView };

export const isReadingOn = (paper: Paper) => paper.step === "reading" && (!paper.reading || ["queued", "reading", "basic"].includes(paper.reading.state));
const isStatementOn = (paper: Paper) => paper.step === "statement" && (paper.statement?.status === "reading" || paper.statement?.status === "confirming");
const isInLine = (paper: Paper) => paper.step === "waiting" || paper.step === "sending";
/** The server does not have it yet: closing the tab now would lose it. */
export const isLeaving = (paper: Paper) => isInLine(paper) && !paper.documentId;
export const isMoving = (paper: Paper) => isInLine(paper) || isReadingOn(paper) || isStatementOn(paper);
/** The one there was is out of the books, so uploading its paper again is a way to bring it back. */
export const comesBack = (existing: ExistingPaper | undefined) => Boolean(existing?.discarded || existing?.voided);
/** Nothing is left to do with it. */
export const isSettled = (paper: Paper) => paper.step === "kept" || (paper.step === "duplicate" && !comesBack(paper.existing)) || (paper.step === "statement" && paper.statement?.status === "confirmed")
  || (paper.step === "reading" && paper.reading?.state === "ready" && (paper.reading.autoApproved || (Boolean(paper.invoice) && !paper.invoice!.pending)));

const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const online = () => globalThis.navigator?.onLine !== false;
const visible = () => typeof document === "undefined" || document.visibilityState !== "hidden";

export class PaperQueue {
  private state: QueueState = EMPTY_QUEUE;
  private readonly listeners = new Set<() => void>();
  private nextKey = 0;
  private sending = 0;
  private preparing = false;
  private asking = false;
  private pollTimer: ReturnType<typeof setTimeout> | undefined;
  private holdTimer: ReturnType<typeof setTimeout> | undefined;
  private saved = "";

  /** `remember`: keep the ids for a reload of the same tab. */
  constructor(private readonly businessId: string, private readonly options: { remember?: boolean } = {}) {
    if (typeof window === "undefined") return;
    window.addEventListener("online", this.onOnline);
    window.addEventListener("focus", this.resume);
    window.addEventListener("beforeunload", this.onLeaving);
    document.addEventListener("visibilitychange", this.onVisible);
    if (options.remember) this.restore();
  }

  stop(): void {
    clearTimeout(this.pollTimer);
    clearTimeout(this.holdTimer);
    window.removeEventListener("online", this.onOnline);
    window.removeEventListener("focus", this.resume);
    window.removeEventListener("beforeunload", this.onLeaving);
    document.removeEventListener("visibilitychange", this.onVisible);
    this.state.papers.forEach(dropPreview);
    this.state = EMPTY_QUEUE;
    this.listeners.clear();
  }

  // ---- The store.
  readonly getState = (): QueueState => this.state;
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) this.askIn(0);
    return () => {
      this.listeners.delete(listener);
      // Nobody is looking: the uploads go on, the questions stop.
      if (this.listeners.size === 0) clearTimeout(this.pollTimer);
    };
  };

  private change(next: Partial<QueueState>): void {
    this.state = { ...this.state, ...next };
    this.save();
    this.listeners.forEach((listener) => listener());
  }
  private find(key: string): Paper | undefined { return this.state.papers.find((paper) => paper.key === key); }
  private update(key: string, change: Partial<Paper>): void {
    this.change({ papers: this.state.papers.map((paper) => (paper.key === key ? { ...paper, ...change } : paper)) });
  }

  private get storageKey(): string { return `lh:papers:${this.businessId}`; }
  private save(): void {
    if (!this.options.remember) return;
    const ids = this.state.papers.filter((paper) => paper.documentId && !isSettled(paper) && paper.step !== "refused")
      .map((paper) => (paper.statement ? [paper.documentId, paper.statement.id] : [paper.documentId]));
    const text = JSON.stringify(ids);
    if (text === this.saved) return;
    this.saved = text;
    try { if (ids.length > 0) window.sessionStorage.setItem(this.storageKey, text); else window.sessionStorage.removeItem(this.storageKey); } catch { /* nothing kept */ }
  }
  private restore(): void {
    let ids: unknown = null;
    try { ids = JSON.parse(window.sessionStorage.getItem(this.storageKey) ?? "null"); } catch { ids = null; }
    if (!Array.isArray(ids)) return;
    const papers = ids.filter((entry): entry is string[] => Array.isArray(entry) && entry.length > 0 && entry.every((id) => typeof id === "string"))
      .map(([documentId, statementId]): Paper => ({ key: `k${this.nextKey++}`, name: "", documentId, ...(statementId ? { step: "statement", statement: { id: statementId, status: "reading" } } : { step: "reading" }) }));
    if (papers.length === 0) return;
    this.change({ papers });
    void this.nameThem();
  }
  /** The names are not kept in the browser: the server is asked for them. */
  private async nameThem(): Promise<void> {
    const list = await this.json<{ documents?: { id: string; originalFileName: string }[] }>(`/api/businesses/${this.businessId}/documents`);
    const names = new Map((list?.documents ?? []).map((document) => [document.id, document.originalFileName]));
    if (names.size > 0) this.change({ papers: this.state.papers.map((paper) => ({ ...paper, name: paper.name || names.get(paper.documentId ?? "") || "" })) });
  }

  // ---- What the screens ask.
  add(files: readonly File[], other?: Paper["other"]): void {
    if (files.length === 0) return;
    const added = files.map((file): Paper => ({
      key: `k${this.nextKey++}`, name: file.name, file, step: "waiting", ...(other ? { other } : {}),
      ...(file.type.startsWith("image/") && typeof URL.createObjectURL === "function" ? { previewUrl: URL.createObjectURL(file) } : {}),
    }));
    this.change({ papers: [...this.state.papers, ...added] });
    void this.prepare();
  }
  /** Papers stored earlier, to follow their reading here. */
  follow(papers: readonly StoredPaper[]): void {
    const known = new Set(this.state.papers.map((paper) => paper.documentId));
    const added = papers.filter((paper) => !known.has(paper.id)).map(paperStored);
    if (added.length === 0) return;
    this.change({ papers: [...this.state.papers, ...added] });
    void this.ask(added.map((paper) => paper.key)).then((ms) => this.askIn(ms));
  }
  /** Back on the screen: what is finished goes, and what waited for the owner is looked at again. */
  async tidy(): Promise<void> {
    this.resume();
    this.drop(isSettled);
    await this.ask(this.state.papers.filter((paper) => (paper.reading && !isReadingOn(paper)) || paper.step === "statement").map((paper) => paper.key));
    // Approved, discarded or filled in elsewhere. One the reader filed by itself meanwhile is still told once.
    this.drop((paper) => isSettled(paper) && !paper.reading?.autoApproved);
  }
  private drop(gone: (paper: Paper) => boolean): void {
    if (!this.state.papers.some(gone)) return;
    this.state.papers.filter(gone).forEach(dropPreview);
    this.change({ papers: this.state.papers.filter((paper) => !gone(paper)) });
  }
  /** Takes it off this list only. */
  remove(key: string): void {
    const paper = this.find(key);
    if (!paper || paper.step === "sending") return;
    dropPreview(paper);
    this.change({ papers: this.state.papers.filter((candidate) => candidate.key !== key) });
  }
  /** Stops its reading, when it waits for one, and takes it off the list; the file stays in Documents. */
  async discard(key: string): Promise<void> {
    const paper = this.find(key);
    if (!paper) return;
    if (!paper.documentId || !isReadingOn(paper)) { this.remove(key); return; }
    await this.act(key, async () => {
      const response = await fetch(`/api/documents/${paper.documentId}/reading`, { method: "DELETE" });
      if (response.ok) { this.remove(key); return true; }
      return response.status === 409;
    });
  }
  /** Sends it again, or has it read again when the server already has it. */
  async retry(key: string, reader?: "basic"): Promise<void> {
    const paper = this.find(key);
    if (!paper) return;
    if (!paper.documentId) { this.update(key, { step: "waiting", error: undefined, lost: 0 }); void this.prepare(); return; }
    // A refusal (too many tries, no basic reader…) shows up in the paper's own state.
    await this.act(key, async () => {
      const response = await fetch(`/api/documents/${paper.documentId}/process`, post(reader ? { reader } : {}));
      return response.ok || [409, 422, 502, 503].includes(response.status);
    });
  }
  /** It looked like a statement and it is an invoice. */
  async asInvoice(key: string): Promise<void> {
    const paper = this.find(key);
    if (!paper) return;
    // The one there was, when what was dropped again is the same file.
    const documentId = paper.documentId ?? paper.existing?.documentId;
    if (!documentId) { this.update(key, { step: "waiting", asInvoice: true, statement: undefined }); void this.prepare(); return; }
    await this.act(key, async () => {
      const response = await fetch(`/api/documents/${documentId}/as-invoice`, post({}));
      if (!response.ok) return false;
      const { reading } = await response.json() as { reading?: InvoiceReadingView };
      this.update(key, { step: "reading", documentId, existing: undefined, statement: undefined, reading, asInvoice: true });
      return true;
    });
  }
  /** The owner filed it as something else from its menu. */
  refiled(key: string, as: "kept" | { statementId: string | null }): void {
    this.update(key, { reading: undefined, invoice: undefined, ...(as === "kept" ? { step: "kept" } : { step: "statement", statement: as.statementId ? { id: as.statementId, status: "reading" } : null }) });
    this.askIn(0);
  }
  /** An empty invoice to fill in by hand; the reading still waiting is stopped first. Its id, or null when it could not be made. */
  async byHand(key: string): Promise<string | null> {
    const paper = this.find(key);
    if (!paper?.documentId) return null;
    let invoiceId: string | null = null;
    await this.act(key, async () => {
      if (isReadingOn(paper)) await fetch(`/api/documents/${paper.documentId}/reading`, { method: "DELETE" });
      const response = await fetch(`/api/documents/${paper.documentId}/manual-invoice`, post({}));
      if (response.ok) ({ invoiceId } = await response.json() as { invoiceId: string });
      return response.ok;
    });
    return invoiceId;
  }
  /** Asked again after something was done with it here. */
  async look(key: string): Promise<void> { await this.ask([key]); }
  private async act(key: string, run: () => Promise<boolean>): Promise<void> {
    this.update(key, { busy: true, failedAction: false });
    const done = await run().catch(() => false);
    if (!this.find(key)) return;
    this.update(key, { busy: false, failedAction: !done });
    await this.ask([key]);
  }

  /** Leaves this list for the import page, which opens with it. */
  toImport(key: string): void {
    const file = this.find(key)?.file;
    if (file) handFile(this.businessId, file);
    this.remove(key);
  }

  // ---- Before sending: does it fit, and is it there already?
  private async prepare(): Promise<void> {
    if (this.preparing) return;
    this.preparing = true;
    try {
      for (;;) {
        const batch = this.state.papers.filter((paper) => paper.step === "waiting" && !paper.checked).slice(0, CHECK_AT_ONCE).map((paper) => paper.key);
        if (batch.length === 0) return;
        for (const key of batch) await this.lookAt(key);
        const waiting = batch.map((key) => this.find(key)).filter((paper): paper is Paper => paper?.step === "waiting");
        const known = await this.alreadyThere(waiting.flatMap((paper) => paper.checksum ?? []));
        for (const { key, checksum } of waiting) {
          const existing = checksum ? known.get(checksum) : undefined;
          if (this.find(key)?.step === "waiting") this.update(key, existing ? { step: "duplicate", existing } : { checked: true });
        }
        this.pump();
      }
    } finally { this.preparing = false; }
  }
  private async lookAt(key: string): Promise<void> {
    const paper = this.find(key);
    if (!paper?.file) return;
    if (paper.file.size === 0) { this.refuse(key, { code: "EMPTY_DOCUMENT" }); return; }
    if (!paper.other && isCsv(paper.file)) { this.update(key, { step: "statement", statement: null, csv: true }); return; }
    let file = paper.file;
    if (file.size > MAX_FILE_BYTES) {
      const smaller = await shrinkPhoto(file);
      if (!smaller) { this.refuse(key, { code: "DOCUMENT_TOO_LARGE" }); return; }
      file = smaller;
    }
    try {
      const checksum = await fingerprintOf(file) ?? undefined;
      const twin = checksum ? this.state.papers.find((other) => other.key !== key && other.checksum === checksum && !["refused", "duplicate"].includes(other.step)) : undefined;
      // One that could not be read is read afresh; any other twin in this list is the same paper twice.
      if (twin && twin.reading?.state !== "failed") {
        const existing = twin.documentId ? { documentId: twin.documentId, invoiceId: twin.reading?.invoiceId ?? null, statementReadingId: twin.statement?.id ?? null } : undefined;
        this.update(key, { step: "duplicate", file, checksum, existing });
        return;
      }
      if (twin) this.remove(twin.key);
      this.update(key, { file, checksum });
    } catch {
      this.refuse(key, { code: "FILE_UNREADABLE" });
    }
  }
  /** Only a help: if it cannot be asked, the upload finds out. */
  private async alreadyThere(checksums: string[]): Promise<Map<string, ExistingPaper>> {
    if (checksums.length === 0 || !online()) return new Map();
    const answer = await this.json<{ duplicates?: ExistingPaper[] }>(`/api/businesses/${this.businessId}/documents/check`, post({ checksums }));
    return new Map((answer?.duplicates ?? []).filter((paper) => !paper.replaceable && paper.checksum).map((paper) => [paper.checksum!, paper]));
  }

  // ---- Sending.
  private pump(): void {
    while (!this.state.hold && !this.state.signedOut && this.sending < UPLOADS_AT_ONCE) {
      const next = this.state.papers.find((paper) => paper.step === "waiting" && paper.checked);
      if (!next) return;
      this.sending += 1;
      this.update(next.key, { step: "sending" });
      void this.send(next.key).catch(() => this.lose(next.key)).finally(() => { this.sending -= 1; this.pump(); });
    }
  }
  private async send(key: string): Promise<void> {
    const { file, other, asInvoice, documentId } = this.find(key)!;
    if (!documentId) {
      const form = new FormData();
      form.set("file", file!);
      if (other) { form.set("documentType", other.type); form.set("documentYear", other.year); }
      else if (asInvoice) form.set("asInvoice", "1");
      else form.set("detectStatement", "start");
      const response = await fetch(`/api/businesses/${this.businessId}/documents`, { method: "POST", body: form });
      if (!response.ok) { await this.answerRefusal(key, response); return; }
      const stored = await response.json() as UploadAnswer;
      if (stored.looksLike) {
        this.update(key, { step: "statement", documentId: stored.document?.id, statement: stored.statement ? { id: stored.statement.id, status: stored.statement.status } : null });
        this.askIn(POLL_MS);
        return;
      }
      if (other) { this.update(key, { step: "kept", documentId: stored.id }); return; }
      // Sent again after a failed reading, it is the same document: its old line goes.
      this.drop((other) => other.key !== key && other.documentId === stored.id);
      this.update(key, { documentId: stored.id });
      if (stored.reading && stored.reading.state !== "idle") {
        this.update(key, { step: "reading", reading: stored.reading });
        this.askIn(POLL_MS);
        return;
      }
    }
    // No reader took it with the upload: it is sent to be read, and whatever comes of it is in its own state.
    const processed = await fetch(`/api/documents/${this.find(key)!.documentId}/process`, post({}));
    if (processed.status === 429 || processed.status === 401) { await this.answerRefusal(key, processed); return; }
    const reading = processed.ok ? (await processed.json().catch(() => null) as { reading?: InvoiceReadingView } | null)?.reading : undefined;
    this.update(key, { step: "reading", reading });
    this.askIn(reading ? POLL_MS : 0);
  }
  private async answerRefusal(key: string, response: Response): Promise<void> {
    if (response.status === 401) { this.update(key, { step: "waiting" }); this.signOut(); return; }
    const body = await response.json().catch(() => null) as { error?: { code?: string; retryAfterSeconds?: number; pages?: number; maxPages?: number; existing?: ExistingPaper } } | null;
    const { code = "UPLOAD_FAILED", existing, pages, maxPages } = body?.error ?? {};
    if (response.status === 429 && code === "RATE_LIMITED") {
      this.update(key, { step: "waiting" });
      this.hold("limit", body?.error?.retryAfterSeconds ?? (Number(response.headers.get("Retry-After")) || LIMIT_WAIT_S));
      return;
    }
    if (code === "BUSINESS_DAILY_LIMIT") {
      // The rest would travel only to hear the same.
      for (const paper of this.state.papers) if (paper.key === key || (paper.step === "waiting" && !paper.other)) this.refuse(paper.key, { code });
      return;
    }
    if (code === "DOCUMENT_DUPLICATE_CHECKSUM") {
      // The answer to its first journey was lost: the one already there is this one.
      if (this.find(key)?.resent && this.find(key)!.other && existing && !existing.invoiceId && !existing.statementReadingId) { this.update(key, { step: "kept", documentId: existing.documentId }); return; }
      if (this.find(key)?.resent && existing && !existing.statementReadingId && !comesBack(existing)) { this.update(key, { step: "reading", documentId: existing.documentId }); this.askIn(0); return; }
      this.update(key, { step: "duplicate", existing });
      return;
    }
    this.refuse(key, { code, pages, maxPages });
  }
  private refuse(key: string, error: PaperError): void { this.update(key, { step: "refused", checked: false, error }); }

  /** The request never got an answer: it goes back to the line and everything waits a little. */
  private lose(key: string): void {
    const paper = this.find(key);
    if (!paper) return;
    const lost = (paper.lost ?? 0) + (online() ? 1 : 0);
    if (lost >= MAX_LOST) { this.refuse(key, { code: "UPLOAD_FAILED" }); return; }
    this.update(key, { step: "waiting", lost, resent: true });
    this.hold("offline", Math.min(30, 2 ** (lost + 1)));
  }
  private hold(reason: Hold["reason"], seconds: number): void {
    const until = Math.max(Date.now() + seconds * 1000, this.state.hold?.until ?? 0);
    this.change({ hold: { reason, until } });
    clearTimeout(this.holdTimer);
    this.holdTimer = setTimeout(() => {
      // Still without a connection: the browser says when it is back.
      if (reason === "offline" && !online()) { this.hold(reason, seconds); return; }
      this.goOn();
    }, until - Date.now());
  }
  private goOn(): void {
    clearTimeout(this.holdTimer);
    if (this.state.hold) this.change({ hold: null });
    this.pump();
  }
  /** Nothing is lost: what was on its way waits with its file, and the readings go on in the server. */
  private signOut(): void {
    clearTimeout(this.pollTimer);
    if (!this.state.signedOut) this.change({ signedOut: true });
  }
  /** Somebody looks at the page again, perhaps signed in from another tab; if not, the first answer says so. */
  private readonly resume = () => { if (this.state.signedOut) { this.change({ signedOut: false }); this.pump(); this.askIn(0); } };
  private readonly onOnline = () => { if (this.state.hold?.reason === "offline") this.goOn(); this.askIn(0); };
  private readonly onVisible = () => { if (visible()) { this.resume(); this.askIn(0); } else clearTimeout(this.pollTimer); };
  private readonly onLeaving = (event: BeforeUnloadEvent) => { if (this.state.papers.some(isLeaving)) { event.preventDefault(); event.returnValue = ""; } };

  // ---- Following: one timer and one question for every paper.
  private askIn(ms: number): void {
    clearTimeout(this.pollTimer);
    if (this.state.signedOut || this.listeners.size === 0 || !visible() || !this.state.papers.some((paper) => isReadingOn(paper) || isStatementOn(paper))) return;
    this.pollTimer = setTimeout(() => void this.poll(), ms);
  }
  private async poll(): Promise<void> {
    if (this.asking) { this.askIn(500); return; }
    this.asking = true;
    let after: number;
    try { after = await this.ask(this.state.papers.filter((paper) => isReadingOn(paper) || isStatementOn(paper)).map((paper) => paper.key)); }
    finally { this.asking = false; }
    this.askIn(after);
  }
  /** Asks where these papers stand; returns when to ask again. */
  private async ask(keys: readonly string[]): Promise<number> {
    const papers = keys.map((key) => this.find(key)).filter((paper): paper is Paper => Boolean(paper));
    const reading = papers.filter((paper) => paper.step === "reading" && paper.documentId);
    let after = Infinity;
    const missing = new Set<string>();
    const views = new Map<string, InvoiceReadingView>();
    for (let from = 0; from < reading.length; from += IDS_AT_ONCE) {
      const answer = await this.json<InvoiceReadings>(`/api/businesses/${this.businessId}/readings?ids=${reading.slice(from, from + IDS_AT_ONCE).map((paper) => paper.documentId).join(",")}`);
      after = Math.min(after, answer?.pollAfterMs ?? (answer ? Infinity : POLL_MS));
      answer?.missing.forEach((id) => missing.add(id));
      answer?.readings.forEach((view) => views.set(view.documentId, view));
    }
    const read = reading.flatMap((paper) => { const view = views.get(paper.documentId!); return view?.state === "ready" ? [{ key: paper.key, reading: view }] : []; });
    // What it says is known before it is shown as read, so its row changes once.
    const invoices = read.length > 0 ? await this.describe(read) : new Map<string, PaperInvoice>();
    const statements = new Map<string, PaperStatement>();
    for (const paper of papers) {
      if (paper.step !== "statement" || !paper.statement) continue;
      const view = await this.json<PaperStatement>(`/api/businesses/${this.businessId}/statement-readings/${paper.statement!.id}`);
      if (view) statements.set(paper.key, { id: view.id, status: view.status });
      if (isStatementOn(paper)) after = Math.min(after, POLL_MS);
    }
    const next = this.state.papers.flatMap((paper) => {
      // A statement the owner threw away has nothing left to say here.
      if (statements.get(paper.key)?.status === "discarded") { dropPreview(paper); return []; }
      if (paper.step === "statement" && statements.has(paper.key)) return [{ ...paper, statement: statements.get(paper.key)! }];
      if (paper.step !== "reading" || !paper.documentId) return [paper];
      if (missing.has(paper.documentId)) { dropPreview(paper); return []; }
      const view = views.get(paper.documentId);
      return [view ? { ...paper, reading: view, invoice: invoices.get(paper.key) ?? paper.invoice } : paper];
    });
    if (views.size > 0 || missing.size > 0 || statements.size > 0) this.change({ papers: next });
    return Number.isFinite(after) ? after : POLL_MS;
  }
  /** What the invoices just read say, all the waiting ones with one question. */
  private async describe(read: readonly { key: string; reading: InvoiceReadingView }[]): Promise<Map<string, PaperInvoice>> {
    const found = new Map<string, PaperInvoice>();
    const waiting = read.some(({ reading }) => !reading.autoApproved) ? await this.json<PendingInvoices>(`/api/businesses/${this.businessId}/invoices/pending`) : null;
    for (const { key, reading } of read) {
      const pending = waiting?.invoices.find((invoice) => invoice.id === reading.invoiceId);
      if (pending) { found.set(key, { id: pending.id, supplier: pending.supplier, total: pending.total, currencyReference: pending.currencyReference, pending }); continue; }
      if (!reading.invoiceId || (!reading.autoApproved && !waiting)) continue;
      const review = await this.json<{ invoice: Pick<PaperInvoice, "id" | "supplier" | "total" | "currencyReference"> & { reviewState: string; voidedAt?: string | null } }>(`/api/invoices/${reading.invoiceId}/review`);
      // One that still waits but did not fit in the list is left without its details.
      if (review && (review.invoice.reviewState === "approved" || review.invoice.voidedAt)) {
        const { id, supplier, total, currencyReference } = review.invoice;
        found.set(key, { id, supplier, total, currencyReference, pending: null, ...(review.invoice.voidedAt ? { gone: review.invoice.reviewState === "approved" ? "voided" as const : "discarded" as const } : {}) });
      }
    }
    return found;
  }
  private async json<T>(url: string, init: RequestInit = { cache: "no-store" }): Promise<T | null> {
    try {
      const response = await fetch(url, init);
      if (response.status === 401) this.signOut();
      return response.ok ? await response.json() as T : null;
    } catch { return null; }
  }
}

function dropPreview(paper: Paper): void { if (paper.previewUrl) URL.revokeObjectURL(paper.previewUrl); }

/** A paper the server already has, with what the page knew of its reading. */
export interface StoredPaper { id: string; name: string; reading?: InvoiceReadingView }
export const paperStored = ({ id, name, reading }: StoredPaper): Paper => ({ key: id, name, documentId: id, step: "reading", reading });

const queues = new Map<string, PaperQueue>();
/** The tab's queue of one business. The papers are forgotten when the person signs out. */
export function queueFor(businessId: string): PaperQueue {
  let queue = queues.get(businessId);
  if (!queue) {
    if (queues.size === 0) window.addEventListener(SIGNING_OUT, forget, { once: true });
    queues.set(businessId, queue = new PaperQueue(businessId, { remember: true }));
  }
  return queue;
}
function forget(): void {
  queues.forEach((queue, businessId) => { queue.stop(); try { window.sessionStorage.removeItem(`lh:papers:${businessId}`); } catch { /* nothing kept */ } });
  queues.clear();
}

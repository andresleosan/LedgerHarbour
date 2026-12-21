"use client";

import { useCallback, useEffect, useState } from "react";

import { messages } from "@/i18n/config";
import type { ReaderPrivacyView } from "@/modules/worker/privacy";
import { Badge, Button, ErrorState, LoadingState, Notice, PageHeader, useToast } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import type { PageAccess } from "../_lib/page-access";
import s from "../_lib/settings.module.css";

type Status = { enabled: boolean; online: boolean };
type Mode = ReaderPrivacyView["mode"];

/**
 * LH-082: the local reader as the business sees it: whether it is switched on, and whether it may ask an outside model about a
 * doubtful line («Local privado» by default; «Híbrido» only when the server allows it). The capture work's ReaderStatus card
 * can stand in for the status card once it lands.
 */
export default function ReaderView({ businessId, access }: { businessId: string; access: PageAccess | null }) {
  const { locale } = useUrlLocale();
  const copy = messages[locale].readerSettings;
  const toast = useToast();
  const api = `/api/businesses/${businessId}`;
  const [status, setStatus] = useState<Status | null | "error">(null);
  const [privacy, setPrivacy] = useState<ReaderPrivacyView | null | "error">(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setStatus(null);
    try {
      const response = await fetch(`${api}/reader-status`, { cache: "no-store" });
      setStatus(response.ok ? await response.json() as Status : "error");
    } catch {
      setStatus("error");
    }
  }, [api]);

  const loadPrivacy = useCallback(async () => {
    setPrivacy(null);
    try {
      const response = await fetch(`${api}/reader-privacy`, { cache: "no-store" });
      setPrivacy(response.ok ? await response.json() as ReaderPrivacyView : "error");
    } catch {
      setPrivacy("error");
    }
  }, [api]);

  useEffect(() => { void loadStatus(); void loadPrivacy(); }, [loadStatus, loadPrivacy]);

  const choose = async (mode: Mode) => {
    if (privacy === null || privacy === "error" || mode === privacy.mode) return;
    setSaving(true); setSaveError(null);
    try {
      const response = await fetch(`${api}/reader-privacy`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode }) });
      if (!response.ok) { setSaveError(copy.saveError); return; }
      setPrivacy(await response.json() as ReaderPrivacyView);
      toast.show({ message: copy.saved });
    } catch {
      setSaveError(copy.saveError);
    } finally {
      setSaving(false);
    }
  };

  const state = status === null || status === "error" ? null : !status.enabled ? "notSetUp" : status.online ? "online" : "offline";
  const tone = state === "online" ? "positive" : state === "offline" ? "warning" : "neutral";
  const canChange = privacy !== null && privacy !== "error" && privacy.canChange && access?.canEdit !== false;

  return (
    <div className={s.page}>
      <PageHeader title={copy.title} description={copy.description} />

      <section className="lh-card" aria-labelledby="reader-status-title">
        <div className={s.section}>
          <h2 id="reader-status-title">{copy.statusTitle}</h2>
          {status === null ? <LoadingState label={copy.statusLoading} rows={1} /> : null}
          {status === "error" ? <Notice tone="error">{copy.statusError}</Notice> : null}
          {state ? (
            <div className={s.stack} role="status">
              <div><Badge tone={tone}>{copy.status[state]}</Badge></div>
              <p className={s.line}>{copy.statusText[state]}</p>
            </div>
          ) : null}
          <div><Button variant="secondary" disabled={status === null} onClick={() => void loadStatus()}>{copy.checkAgain}</Button></div>
        </div>
      </section>

      <section className="lh-card" aria-labelledby="reader-privacy-title">
        <div className={s.section}>
          <h2 id="reader-privacy-title">{copy.privacyTitle}</h2>
          {privacy === null ? <LoadingState label={copy.privacyTitle} rows={2} /> : null}
          {privacy === "error" ? <ErrorState title={copy.loadError} body={copy.loadErrorBody} retry={{ label: copy.retry, onClick: () => void loadPrivacy() }} /> : null}
          {privacy !== null && privacy !== "error" ? (
            <div className={s.stack}>
              {/* Native radios, so the hybrid choice can be shown switched off; the classes are the segmented choice's. */}
              <fieldset className="lh-segmented" aria-describedby="reader-privacy-help">
                <legend>{copy.privacyLegend}</legend>
                <div className="lh-segmented-options">
                  {(["local", "hybrid"] as const).map((mode) => (
                    <label className="lh-segment" key={mode}>
                      <input type="radio" name="reader-privacy" value={mode} checked={privacy.mode === mode}
                        disabled={saving || !canChange || (mode === "hybrid" && !privacy.hybridAllowed)}
                        onChange={() => void choose(mode)} />
                      {copy[mode]}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div id="reader-privacy-help" className={s.stack}>
                <p className={s.hint}><strong>{copy.local}.</strong> {copy.localHelp}</p>
                <p className={s.hint}><strong>{copy.hybrid}.</strong> {copy.hybridHelp}</p>
              </div>
              {!privacy.hybridAllowed ? <Notice tone="info">{copy.hybridNotAllowed}</Notice> : null}
              {!canChange ? <Notice tone="info">{copy.readOnly}</Notice> : null}
              {saveError ? <Notice tone="error">{saveError}</Notice> : null}
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}

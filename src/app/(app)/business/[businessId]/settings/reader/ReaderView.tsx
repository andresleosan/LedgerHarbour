"use client";

import { useCallback, useEffect, useState } from "react";

import { messages } from "@/i18n/config";
import type { ReaderAutoAcceptView } from "@/modules/worker/auto-accept-setting";
import type { ReaderPrivacyView } from "@/modules/worker/privacy";
import { Badge, Button, ChoiceCards, ErrorState, LoadingState, Notice, PageHeader, useToast } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import type { PageAccess } from "../_lib/page-access";
import s from "../_lib/settings.module.css";

type Status = { enabled: boolean; online: boolean };
type Mode = ReaderPrivacyView["mode"];
type AutoMode = ReaderAutoAcceptView["mode"];

/** LH-082: the local reader as the business sees it: whether it is on, whether an outside model may help it, and whether what it checked enters the books by itself. */
export default function ReaderView({ businessId, access }: { businessId: string; access: PageAccess | null }) {
  const { locale } = useUrlLocale();
  const copy = messages[locale].readerSettings;
  const toast = useToast();
  const api = `/api/businesses/${businessId}`;
  const [status, setStatus] = useState<Status | null | "error">(null);
  const [privacy, setPrivacy] = useState<ReaderPrivacyView | null | "error">(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [auto, setAuto] = useState<ReaderAutoAcceptView | null | "error">(null);
  const [autoSaving, setAutoSaving] = useState(false);
  const [autoError, setAutoError] = useState<string | null>(null);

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

  const loadAuto = useCallback(async () => {
    setAuto(null);
    try {
      const response = await fetch(`${api}/reader-auto-accept`, { cache: "no-store" });
      setAuto(response.ok ? await response.json() as ReaderAutoAcceptView : "error");
    } catch {
      setAuto("error");
    }
  }, [api]);

  useEffect(() => { void loadStatus(); void loadPrivacy(); void loadAuto(); }, [loadStatus, loadPrivacy, loadAuto]);

  const chooseAuto = async (mode: AutoMode) => {
    if (auto === null || auto === "error" || mode === auto.mode) return;
    setAutoSaving(true); setAutoError(null);
    try {
      const response = await fetch(`${api}/reader-auto-accept`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode }) });
      if (!response.ok) { setAutoError(copy.saveError); return; }
      const saved = await response.json() as ReaderAutoAcceptView;
      setAuto(saved);
      toast.show({ message: saved.mode === "on" ? copy.autoSaved : copy.autoSavedOff });
    } catch {
      setAutoError(copy.saveError);
    } finally {
      setAutoSaving(false);
    }
  };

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
  const canChangeAuto = auto !== null && auto !== "error" && auto.canChange && access?.canEdit !== false;

  const more = (items: readonly string[]) => (
    <details className="lh-disclosure">
      <summary>{copy.moreInfo}</summary>
      <ul className={s.infoList}>{items.map((item) => <li key={item}>{item}</li>)}</ul>
    </details>
  );
  const failed = (retry: () => Promise<void>) => <ErrorState title={copy.loadError} body={copy.loadErrorBody} retry={{ label: copy.retry, onClick: () => void retry() }} />;

  return (
    <div className={s.page}>
      <PageHeader title={copy.title} description={copy.description} />

      <div className={s.statusLine}>
        {status === null ? <LoadingState label={copy.statusLoading} rows={1} /> : null}
        {status === "error" ? <Notice tone="error">{copy.statusError}</Notice> : null}
        {state ? <p className={s.statusText} role="status"><Badge tone={tone}>{copy.status[state]}</Badge> <span>{copy.statusText[state]}</span></p> : null}
        {status === "error" || state === "offline" ? <Button variant="quiet" onClick={() => void loadStatus()}>{copy.checkAgain}</Button> : null}
      </div>

      <section className="lh-card" aria-labelledby="reader-privacy-title">
        <div className={s.section}>
          <h2 id="reader-privacy-title">{copy.privacyTitle}</h2>
          {privacy === null ? <LoadingState label={copy.privacyTitle} rows={2} /> : null}
          {privacy === "error" ? failed(loadPrivacy) : null}
          {privacy !== null && privacy !== "error" ? (
            <>
              {privacy.hybridAllowed && privacy.mode === "local" && canChange ? (
                <Notice tone="info" title={copy.suggestTitle} action={<Button variant="primary" busy={saving} onClick={() => void choose("hybrid")}>{copy.suggestAction}</Button>}>{copy.suggestBody}</Notice>
              ) : null}
              <ChoiceCards
                name="reader-privacy"
                labelledBy="reader-privacy-title"
                value={privacy.mode}
                disabled={saving || !canChange}
                error={saveError}
                onChange={(mode) => void choose(mode as Mode)}
                options={[
                  { value: "hybrid", label: copy.hybrid, badge: privacy.hybridAllowed ? copy.hybridBadge : undefined, description: copy.hybridHelp, disabled: !privacy.hybridAllowed },
                  { value: "local", label: copy.local, description: copy.localHelp },
                ]}
              />
              {!privacy.hybridAllowed ? <p className={s.hint}>{copy.hybridNotAllowed}</p> : null}
              {!canChange ? <p className={s.hint}>{copy.readOnly}</p> : null}
              {more(copy.privacyMore)}
            </>
          ) : null}
        </div>
      </section>

      {/* LH-082 (AUT-4): whether a reading with no doubts enters the books without waiting for the owner. */}
      <section className="lh-card" aria-labelledby="reader-auto-title">
        <div className={s.section}>
          <h2 id="reader-auto-title">{copy.autoTitle}</h2>
          {auto === null ? <LoadingState label={copy.autoTitle} rows={2} /> : null}
          {auto === "error" ? failed(loadAuto) : null}
          {auto !== null && auto !== "error" ? (
            <>
              <ChoiceCards
                name="reader-auto-accept"
                labelledBy="reader-auto-title"
                value={auto.mode}
                disabled={autoSaving || !canChangeAuto}
                error={autoError}
                onChange={(mode) => void chooseAuto(mode as AutoMode)}
                options={[
                  { value: "on", label: copy.autoOn, badge: copy.autoBadge, description: copy.autoOnHelp },
                  { value: "off", label: copy.autoOff, description: copy.autoOffHelp },
                ]}
              />
              {!canChangeAuto ? <p className={s.hint}>{copy.readOnly}</p> : null}
              {more(copy.autoMore)}
            </>
          ) : null}
        </div>
      </section>
    </div>
  );
}

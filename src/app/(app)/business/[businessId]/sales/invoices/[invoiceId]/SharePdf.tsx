"use client";

import { useEffect, useState } from "react";

import { Button, ButtonLink } from "@/ui/primitives";

/** The way to send an invoice: on a phone its PDF goes to the phone's own sharing; anywhere else, or when that fails, it opens. */
export function SharePdf({ url, number, shareLabel, openLabel, opensNewTab }: { url: string; number: string; shareLabel: string; openLabel: string; opensNewTab: string }) {
  const [file, setFile] = useState<File | null>(null);

  // Fetched before the tap: Safari refuses to share when the tap has to wait for the network.
  useEffect(() => {
    if (!window.matchMedia("(pointer: coarse)").matches || typeof navigator.canShare !== "function") return undefined;
    let current = true;
    fetch(url)
      .then((response) => { if (!response.ok) throw new Error(); return response.blob(); })
      .then((blob) => {
        const pdf = new File([blob], `${number}.pdf`, { type: "application/pdf" });
        if (current && navigator.canShare({ files: [pdf] })) setFile(pdf);
      })
      .catch(() => undefined);
    return () => { current = false; setFile(null); };
  }, [url, number]);

  return (
    <div className="lh-actions">
      {file ? <Button variant="primary" onClick={() => { navigator.share({ files: [file] }).catch(() => undefined); }}>{shareLabel}</Button> : null}
      <ButtonLink variant={file ? "secondary" : "primary"} href={url} target="_blank" rel="noopener">{openLabel}<span className="sr-only"> ({opensNewTab})</span></ButtonLink>
    </div>
  );
}

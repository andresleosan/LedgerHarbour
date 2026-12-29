"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** The page a person waits on asks again when they come back to it, and every minute while it is on screen. */
export default function WaitingRefresh() {
  const router = useRouter();
  useEffect(() => {
    const ask = () => { if (document.visibilityState === "visible") router.refresh(); };
    const timer = window.setInterval(ask, 60_000);
    document.addEventListener("visibilitychange", ask);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", ask); };
  }, [router]);
  return null;
}

"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import { EMPTY_QUEUE, PaperQueue, paperStored, queueFor, type QueueState, type StoredPaper } from "./paper-queue";

const never = () => () => undefined;
const empty = () => EMPTY_QUEUE;

/** The tab's queue of uploads, tidied each time its page opens; null until the page is alive. */
export function useUploadQueue(businessId: string): { queue: PaperQueue | null; state: QueueState } {
  const [queue, setQueue] = useState<PaperQueue | null>(null);
  useEffect(() => { const found = queueFor(businessId); void found.tidy(); setQueue(found); }, [businessId]);
  return { queue, state: useSyncExternalStore(queue?.subscribe ?? never, queue?.getState ?? empty, empty) };
}

/** Papers another page listed, followed while it is open. */
export function useFollowedPapers(businessId: string, papers: readonly StoredPaper[]): { queue: PaperQueue | null; state: QueueState } {
  const [queue, setQueue] = useState<PaperQueue | null>(null);
  const [first] = useState<QueueState>(() => ({ papers: papers.map(paperStored), hold: null }));
  useEffect(() => { const made = new PaperQueue(businessId); setQueue(made); return () => made.stop(); }, [businessId]);
  useEffect(() => { queue?.follow(papers); }, [queue, papers]);
  const state = useSyncExternalStore(queue?.subscribe ?? never, queue?.getState ?? empty, empty);
  return { queue, state: queue && state !== EMPTY_QUEUE ? state : first };
}

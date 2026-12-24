"use client";

import { useEffect, useRef, useState } from "react";

const hasFiles = (transfer: DataTransfer | null) => Boolean(transfer?.types.includes("Files"));

/** Files dropped anywhere on the page, or a picture pasted into it. Returns whether some are being dragged over it now. */
export function usePageFiles(onFiles: (files: File[]) => void, pastedName: string, enabled = true): boolean {
  const [dragging, setDragging] = useState(false);
  const latest = useRef({ onFiles, pastedName });
  useEffect(() => { latest.current = { onFiles, pastedName }; });
  useEffect(() => {
    if (!enabled) return undefined;
    // Entering a child leaves its parent: the files are gone when every element entered has been left.
    let depth = 0;
    const set = (next: number) => { depth = Math.max(0, next); setDragging(depth > 0); };
    const enter = (event: DragEvent) => { if (hasFiles(event.dataTransfer)) { event.preventDefault(); set(depth + 1); } };
    const leave = (event: DragEvent) => { if (hasFiles(event.dataTransfer)) set(event.relatedTarget === null ? 0 : depth - 1); };
    const over = (event: DragEvent) => { if (hasFiles(event.dataTransfer)) event.preventDefault(); };
    const drop = (event: DragEvent) => {
      if (!hasFiles(event.dataTransfer)) return;
      event.preventDefault();
      set(0);
      latest.current.onFiles(Array.from(event.dataTransfer!.files));
    };
    const paste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length === 0) return;
      event.preventDefault();
      // A screenshot always arrives as "image.png": two of them would look the same.
      latest.current.onFiles(files.map((file) => (/^image\.\w+$/i.test(file.name) ? new File([file], `${latest.current.pastedName} ${new Date().toLocaleTimeString("en-GB")}.${file.name.split(".").pop()}`, { type: file.type }) : file)));
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    window.addEventListener("paste", paste);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
      window.removeEventListener("paste", paste);
    };
  }, [enabled]);
  return dragging;
}

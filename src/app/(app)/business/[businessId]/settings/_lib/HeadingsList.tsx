"use client";

import { useState } from "react";

import { messages } from "@/i18n/config";
import type { AccountHeading } from "@/modules/accounting/heading-service";
import { isStandardHeading } from "@/modules/accounting/standard-heading";
import { Badge, Notice, Row, RowMore, Rows, useToast } from "@/ui/primitives";
import { useUrlLocale } from "@/ui/useUrlLocale";

import { InlineRename } from "./InlineRename";

type Copy = typeof messages.en.workbookSettings;
type HeadingChange = { displayName?: string; isActive?: boolean };
type RowErrorPlace = "rename" | "action";

const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (match, key: string) => key in values ? values[key] : match);

export function headingErrorFor(code: string | undefined, copy: Copy): string {
  if (code === "INVALID_HEADING" || code === "INVALID_HEADING_REQUEST") return copy.invalidNameError;
  if (code === "HEADING_BLOCKED") return copy.blockedError;
  if (code === "HEADING_NOT_FOUND") return copy.notFoundError;
  if (code === "HEADING_REPOSITORY_CONFLICT") return copy.conflictError;
  if (code === "INSUFFICIENT_CAPABILITY") return copy.accessError;
  if (code === "INACTIVE_BUSINESS") return copy.inactiveError;
  return copy.headingError;
}

export interface HeadingsListProps {
  businessId: string;
  headings: AccountHeading[];
  label: string;
  readOnly: boolean;
  onSaved(heading: AccountHeading): void;
  /** The server said this person may not change them. */
  onDenied(): void;
}

/** Categories, one line each, with renaming and using or not using them behind «⋯». */
export function HeadingsList({ businessId, headings, label, readOnly, onSaved, onDenied }: HeadingsListProps) {
  const { locale } = useUrlLocale();
  const copy = messages[locale].workbookSettings;
  const toast = useToast();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, { place: RowErrorPlace; message: string }>>({});

  const setRowError = (id: string, place: RowErrorPlace, message: string) => setRowErrors((current) => ({ ...current, [id]: { place, message } }));
  const clearRowError = (id: string) => setRowErrors((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)));

  const save = async (heading: AccountHeading, change: HeadingChange, place: RowErrorPlace, done: (saved: AccountHeading) => string, undo?: () => void) => {
    if (change.displayName !== undefined) {
      const name = change.displayName.trim();
      if (!name || name.length > 100) { setRowError(heading.id, place, copy.invalidNameError); return; }
      if (name === heading.displayName) { setEditingId(null); clearRowError(heading.id); return; }
      change = { displayName: name };
    }
    setBusy(heading.id); clearRowError(heading.id);
    try {
      const response = await fetch(`/api/businesses/${businessId}/headings/${heading.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) });
      const payload = await response.json() as AccountHeading & { error?: { code?: string } };
      if (!response.ok) {
        if (response.status === 403) onDenied();
        setRowError(heading.id, place, headingErrorFor(payload.error?.code, copy));
        return;
      }
      onSaved(payload);
      if (change.displayName !== undefined) setEditingId(null);
      toast.show({ message: done(payload), ...(undo ? { action: { label: messages[locale].ui.common.undo, run: undo } } : {}) });
    } catch {
      setRowError(heading.id, place, headingErrorFor(undefined, copy));
    } finally {
      setBusy(null);
    }
  };

  const resume = (heading: AccountHeading) => void save(heading, { isActive: true }, "action", (saved) => fill(copy.headingActivated, { name: saved.displayName }));
  const stop = (heading: AccountHeading) => void save(heading, { isActive: false }, "action", (saved) => fill(copy.headingDeactivated, { name: saved.displayName }), () => resume(heading));

  const renderHeading = (heading: AccountHeading) => {
    const error = rowErrors[heading.id];
    const trailing = heading.templateValue.length - heading.templateValue.trimEnd().length;
    const moreId = `heading-${heading.id}-more`;
    const editing = editingId === heading.id;
    const inWorkbook = heading.templateValue !== heading.displayName && !isStandardHeading(heading)
      ? `${fill(copy.templateLabel, { value: heading.templateValue.trim() ? heading.templateValue.trimEnd() : copy.emptyValue })}${heading.templateValue.trim() && trailing > 0 ? ` ${copy.trailingSpace}` : ""}` : null;
    return (
      <Row
        key={heading.id}
        title={heading.displayName}
        detail={[inWorkbook, heading.blockedReason ? copy.blocked[heading.blockedReason] : null].filter(Boolean).join(" · ") || undefined}
        badge={heading.blockedReason ? <Badge tone="negative">{copy.blockedBadge}</Badge> : undefined}
        action={!readOnly && !editing ? (
          <RowMore
            id={moreId}
            name={heading.displayName}
            disabled={busy === heading.id}
            actions={[
              { label: copy.rename, onSelect: () => { clearRowError(heading.id); setEditingId(heading.id); } },
              ...(heading.blockedReason ? [] : [heading.isActive ? { label: copy.deactivate, onSelect: () => stop(heading) } : { label: copy.activate, onSelect: () => resume(heading) }]),
            ]}
          />
        ) : undefined}
        below={editing ? (
          <InlineRename
            label={fill(copy.newName, { name: heading.displayName })}
            initial={heading.displayName}
            maxLength={100}
            busy={busy === heading.id}
            error={error?.place === "rename" ? error.message : null}
            saveLabel={copy.save}
            cancelLabel={copy.cancel}
            triggerId={moreId}
            onSave={(name) => void save(heading, { displayName: name }, "rename", (saved) => fill(copy.renamed, { name: saved.displayName }))}
            onCancel={() => { setEditingId(null); clearRowError(heading.id); }}
          />
        ) : error?.place === "action" ? <Notice tone="error">{error.message}</Notice> : undefined}
      />
    );
  };

  return <Rows label={label}>{headings.map(renderHeading)}</Rows>;
}

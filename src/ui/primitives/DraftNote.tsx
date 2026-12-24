"use client";

import { Button } from "./Button";
import { useUiText } from "./use-ui-text";

/** Above a form that came back with what was being typed (`readDraft`): says so, and empties it with one tap. */
export function DraftNote({ onClear }: { onClear(): void }) {
  const { ui } = useUiText();
  return (
    <div className="lh-draft-note" role="status">
      <span>{ui.draft.kept}</span>
      <Button variant="quiet" onClick={onClear}>{ui.draft.clear}</Button>
    </div>
  );
}

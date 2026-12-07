/** Focuses the first control a submit handler marked invalid and scrolls it into view. */
export function focusFirstInvalid(form: HTMLFormElement): void {
  const control = form.querySelector<HTMLElement>('[aria-invalid="true"]');
  if (!control) return;
  control.focus();
  control.scrollIntoView({ block: "center" });
}

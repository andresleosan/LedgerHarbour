/** The control pressed last. Safari does not give the focus to a button that is clicked, so the page has to remember it. */
let pressed: HTMLElement | null = null;
if (typeof document !== "undefined") {
  document.addEventListener("click", (event) => { pressed = event.target instanceof Element ? event.target.closest<HTMLElement>("button, a[href], summary") : null; }, true);
}

const nowhere = () => document.activeElement === null || document.activeElement === document.body;

/** Opens a dialog and returns how to give the focus back once it is closed, where the browser does not do it by itself. */
export function openDialog(dialog: HTMLDialogElement): () => void {
  const opener = nowhere() ? pressed : null;
  dialog.showModal();
  // Just closed, the dialog may still hold the focus of the button that closed it.
  return () => { if (opener?.isConnected && (nowhere() || dialog.contains(document.activeElement))) opener.focus({ preventScroll: true }); };
}

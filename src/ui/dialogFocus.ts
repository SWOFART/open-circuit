/**
 * The press on the backdrop of a modal dialog. By default it moves the focus out of the dialog,
 * after which the dialog's own Tab trap no longer sees the keys; cancelling the press keeps the
 * focus where it was.
 */
export function holdFocusOnBackdrop(event: {
  readonly target: unknown;
  readonly currentTarget: unknown;
  preventDefault(): void;
}): void {
  if (event.target === event.currentTarget) event.preventDefault();
}

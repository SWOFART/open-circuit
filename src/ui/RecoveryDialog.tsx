import type { RecoveryStartup } from "../store/recoveryFlow";
import { Dialog } from "./Dialog";

type Pending = Exclude<RecoveryStartup, { kind: "none" }>;

export interface RecoveryDialogProps {
  readonly recovery: Pending;
  readonly disabled: boolean;
  /** Why the last attempt failed, to show in the dialog; null when it did not. */
  readonly error: string | null;
  readonly onRestore: () => void;
  readonly onDiscard: () => void;
}

/** A moment as the person who wrote the file reads it: the date and the time, short. */
export function formatRecoveryTime(
  milliseconds: number,
  locale?: string,
  timeZone?: string,
): string {
  return new Date(milliseconds).toLocaleString(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    ...(timeZone ? { timeZone } : {}),
  });
}

/**
 * The offer at start (stage 16 contract, section 9): when the recovery file was written, which
 * project it came from, and the choices Restore and Discard. Escape is not a choice and the
 * dialog waits. A file that cannot be read is offered for deletion with the reason.
 */
export function RecoveryDialog({
  recovery,
  disabled,
  error,
  onRestore,
  onDiscard,
}: RecoveryDialogProps) {
  const offer = recovery.kind === "offer";
  return (
    <Dialog
      role="alertdialog"
      titleId="recovery-dialog-title"
      title={offer ? "Recover unsaved work?" : "A recovery file cannot be used"}
      descriptionId="recovery-dialog-description"
      actions={
        offer
          ? [
              {
                kind: "other",
                label: "Discard",
                disabled,
                onClick: onDiscard,
              },
              {
                kind: "default",
                label: "Restore",
                disabled,
                onClick: onRestore,
              },
            ]
          : [
              {
                kind: "default",
                label: "Delete it",
                disabled,
                onClick: onDiscard,
              },
            ]
      }
    >
      {recovery.kind === "offer" ? (
        <p id="recovery-dialog-description">
          The program closed before your changes were saved. A copy was written
          on {formatRecoveryTime(recovery.writtenAtMs)}, from{" "}
          {recovery.sourcePath
            ? `the project ${recovery.sourcePath}`
            : "a document that was never saved"}
          . Restoring opens it as a new, unsaved document; your project file is
          not touched.
        </p>
      ) : (
        <p id="recovery-dialog-description">
          A recovery file was found but cannot be restored: {recovery.reason}{" "}
          Delete it to start clean.
        </p>
      )}
      {error && (
        <p className="panel-error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}

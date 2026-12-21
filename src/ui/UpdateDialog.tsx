import { Dialog, type DialogAction } from "./Dialog";

/** What the update dialog shows. */
export type UpdateView =
  | { readonly kind: "checking" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "upToDate" }
  | {
      readonly kind: "available";
      readonly version: string;
      readonly currentVersion: string;
      readonly notes: string | null;
    }
  | { readonly kind: "installing" }
  | { readonly kind: "failed"; readonly message: string };

export interface UpdateDialogProps {
  readonly view: UpdateView;
  /** The drawing has changes that are not saved; installing closes the application. */
  readonly dirty: boolean;
  /** Install, after saving first when `save` is set. */
  readonly onInstall: (save: boolean) => void;
  /** Later: nothing is installed. Also closes the dialog of a check that found nothing. */
  readonly onClose: () => void;
}

/**
 * The update dialog (docs/contracts/stage-18-distribution.md section 6). Nothing is installed
 * without the user choosing Install; an install with unsaved changes asks to save first, because
 * the application closes when the installer runs.
 */
export function UpdateDialog({
  view,
  dirty,
  onInstall,
  onClose,
}: UpdateDialogProps) {
  const close: DialogAction = {
    kind: "default",
    label: "Close",
    onClick: onClose,
  };

  let actions: readonly DialogAction[];
  let body: React.ReactNode;
  switch (view.kind) {
    case "checking":
      actions = [{ kind: "cancel", label: "Close", onClick: onClose }];
      body = <p id="update-dialog-description">Checking for updates…</p>;
      break;
    case "unavailable":
      actions = [close];
      body = (
        <p id="update-dialog-description">
          Updates are available only in the installed application.
        </p>
      );
      break;
    case "upToDate":
      actions = [close];
      body = (
        <p id="update-dialog-description">
          This is the newest version of Open Circuit.
        </p>
      );
      break;
    case "failed":
      actions = [close];
      body = (
        <p id="update-dialog-description" role="alert">
          {view.message}
        </p>
      );
      break;
    case "installing":
      actions = [
        {
          kind: "default",
          label: "Installing…",
          onClick: () => {},
          disabled: true,
        },
      ];
      body = (
        <p id="update-dialog-description">
          Downloading and checking the update. The application closes when the
          installer starts.
        </p>
      );
      break;
    case "available":
      actions = dirty
        ? [
            {
              kind: "other",
              label: "Install without saving",
              onClick: () => onInstall(false),
            },
            { kind: "cancel", label: "Later", onClick: onClose },
            {
              kind: "default",
              label: "Save and install",
              onClick: () => onInstall(true),
            },
          ]
        : [
            { kind: "cancel", label: "Later", onClick: onClose },
            {
              kind: "default",
              label: "Install",
              onClick: () => onInstall(false),
            },
          ];
      body = (
        <>
          <p id="update-dialog-description">
            Version {view.version} is available. You have version{" "}
            {view.currentVersion}.
          </p>
          {view.notes !== null && view.notes.trim() !== "" && (
            <pre className="update-notes">{view.notes}</pre>
          )}
          <p>
            {dirty
              ? "You have unsaved changes. The application closes to install the update."
              : "The application closes to install the update."}
          </p>
        </>
      );
      break;
  }

  return (
    <Dialog
      role={view.kind === "available" ? "alertdialog" : "dialog"}
      titleId="update-dialog-title"
      title="Updates"
      descriptionId="update-dialog-description"
      className="update-dialog"
      onEscape={view.kind === "installing" ? undefined : onClose}
      actions={actions}
    >
      {body}
    </Dialog>
  );
}

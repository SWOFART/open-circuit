import type { UnsavedChoice } from "../store/projectWorkflow";
import { Dialog } from "./Dialog";

interface UnsavedChangesDialogProps {
  readonly closing: boolean;
  readonly disabled: boolean;
  readonly onChoice: (choice: UnsavedChoice) => void;
}

export function UnsavedChangesDialog({
  closing,
  disabled,
  onChoice,
}: UnsavedChangesDialogProps) {
  return (
    <Dialog
      role="alertdialog"
      titleId="unsaved-dialog-title"
      title="Unsaved changes"
      descriptionId="unsaved-dialog-description"
      onEscape={disabled ? undefined : () => onChoice("cancel")}
      actions={[
        {
          kind: "other",
          label: "Discard",
          disabled,
          onClick: () => onChoice("discard"),
        },
        {
          kind: "cancel",
          label: "Cancel",
          disabled,
          onClick: () => onChoice("cancel"),
        },
        {
          kind: "default",
          label: "Save",
          disabled,
          onClick: () => onChoice("save"),
        },
      ]}
    >
      <p id="unsaved-dialog-description">
        {closing
          ? "Save your changes before closing the window?"
          : "Save your changes before continuing?"}
      </p>
    </Dialog>
  );
}

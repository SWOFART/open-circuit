import { useEffect, useRef, type ReactNode } from "react";
import { matchShortcut } from "../editor/shortcuts";
import { holdFocusOnBackdrop } from "./dialogFocus";

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface DialogAction {
  readonly label: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  /**
   * The action's place in the fixed order (docs/contracts/stage-19-interface-design.md section 4):
   * the other actions first, then Cancel, then the default action last, which is marked and has
   * the focus when the dialog opens.
   */
  readonly kind: "other" | "cancel" | "default";
}

/** The actions in the order the dialog shows them. */
export function orderedActions(
  actions: readonly DialogAction[],
): readonly DialogAction[] {
  const rank = { other: 0, cancel: 1, default: 2 } as const;
  return [...actions].sort((left, right) => rank[left.kind] - rank[right.kind]);
}

export interface DialogProps {
  /** An alert dialog asks for a decision; an ordinary one shows information. */
  readonly role: "dialog" | "alertdialog";
  readonly titleId: string;
  readonly title: ReactNode;
  readonly descriptionId?: string;
  readonly className?: string;
  readonly actions: readonly DialogAction[];
  /** What Escape does; absent when Escape is not a choice and the dialog waits. */
  readonly onEscape?: () => void;
  readonly children?: ReactNode;
}

/**
 * A modal dialog in the one layout of the interface: the title, the body, then the buttons at the
 * bottom right in the fixed order. The focus is held inside (Tab and Shift+Tab wrap round, a press
 * on the backdrop does not take it out), it starts on the default action, and it returns to what
 * had it when the dialog closes. No key reaches the application behind the dialog.
 */
export function Dialog({
  role,
  titleId,
  title,
  descriptionId,
  className,
  actions,
  onEscape,
  children,
}: DialogProps) {
  const dialog = useRef<HTMLElement>(null);

  useEffect(() => {
    const opener =
      typeof document === "undefined" ? null : document.activeElement;
    const start =
      dialog.current?.querySelector<HTMLElement>(
        ".dialog-default:not([disabled])",
      ) ?? dialog.current?.querySelector<HTMLElement>(FOCUSABLE);
    start?.focus();
    return () => {
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  const onKeyDown = (event: React.KeyboardEvent): void => {
    event.stopPropagation();
    // The keys are the table's (src/editor/shortcuts.ts): Escape closes, Tab moves the focus.
    const binding = matchShortcut(event, "dialog", undefined, true);
    if (binding === "dialog.close") {
      if (onEscape) {
        event.preventDefault();
        onEscape();
      }
      return;
    }
    if (binding !== "dialog.focus") return;
    const focusable = [
      ...(dialog.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []),
    ];
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;
    const inside = dialog.current?.contains(document.activeElement) ?? false;
    if (event.shiftKey && (document.activeElement === first || !inside)) {
      event.preventDefault();
      last.focus();
    } else if (
      !event.shiftKey &&
      (document.activeElement === last || !inside)
    ) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="project-dialog-backdrop" onMouseDown={holdFocusOnBackdrop}>
      <section
        ref={dialog}
        className={className ? `project-dialog ${className}` : "project-dialog"}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId}>{title}</h2>
        {children}
        <div className="project-dialog-actions">
          {orderedActions(actions).map((action) => (
            <button
              key={action.label}
              type="button"
              className={
                action.kind === "default"
                  ? "toolbar-button dialog-default"
                  : "toolbar-button"
              }
              disabled={action.disabled}
              onClick={action.onClick}
            >
              {action.label}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

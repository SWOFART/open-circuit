import type { ReactNode } from "react";
import { Icon, type IconName } from "./icons";

export interface IconButtonProps {
  readonly icon: IconName;
  /** The command's name: the accessible name and the start of the tooltip. */
  readonly label: string;
  /** The key that runs the same command, as the shortcut table names it. */
  readonly shortcut?: string;
  /** A sentence that says more about the command, after the name in the tooltip. */
  readonly description?: string;
  readonly disabled?: boolean;
  /** Why the button is disabled; replaces the tooltip while it is. */
  readonly reason?: string | null;
  /** A toggle: its state, shown by `aria-pressed` and by the pressed surface. */
  readonly pressed?: boolean;
  readonly expanded?: boolean;
  readonly controls?: string;
  readonly hasPopup?: "dialog" | "menu";
  readonly onClick: () => void;
  readonly children?: ReactNode;
}

/** The tooltip text of a command: its name, its key in parentheses, and what it does. */
export function commandTooltip(
  label: string,
  shortcut?: string,
  description?: string,
): string {
  const name = shortcut ? `${label} (${shortcut})` : label;
  return description ? `${name}. ${description}` : name;
}

/**
 * A square toolbar button that shows an icon (docs/contracts/stage-19-interface-design.md
 * section 4): its name is its accessible name and its tooltip, with the shortcut.
 */
export function IconButton({
  icon,
  label,
  shortcut,
  description,
  disabled = false,
  reason = null,
  pressed,
  expanded,
  controls,
  hasPopup,
  onClick,
  children,
}: IconButtonProps) {
  const unavailable = disabled && reason !== null && reason !== undefined;
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={label}
      title={
        unavailable ? reason : commandTooltip(label, shortcut, description)
      }
      disabled={disabled}
      aria-pressed={pressed}
      aria-expanded={expanded}
      aria-controls={controls}
      aria-haspopup={hasPopup}
      onClick={onClick}
    >
      <Icon name={icon} />
      {children}
    </button>
  );
}

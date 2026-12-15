import {
  SHORTCUT_GROUPS,
  shortcutKeys,
  shortcutsInGroup,
  type Platform,
} from "../editor/shortcuts";
import { message } from "./messages";
import { Dialog } from "./Dialog";

export interface ShortcutWindowProps {
  /** The platform whose key names are shown (Cmd on a Mac, Ctrl elsewhere). */
  readonly platform: Platform;
  readonly onClose: () => void;
}

/**
 * The window of every keyboard shortcut (stage 16 contract, section 10). It is generated from the
 * same table the key handlers read, so a binding that works is listed and a listed binding works.
 * It is a modal dialog: labelled, with a focus trap, closed by Escape and by its button, and it
 * returns the focus to what opened it. Every key is kept from the application behind it.
 */
export function ShortcutWindow({ platform, onClose }: ShortcutWindowProps) {
  return (
    <Dialog
      role="dialog"
      className="shortcut-window"
      titleId="shortcut-window-title"
      title={message("shortcuts.title")}
      onEscape={onClose}
      actions={[
        {
          kind: "default",
          label: message("shortcuts.close"),
          onClick: onClose,
        },
      ]}
    >
      <div
        className="shortcut-groups"
        tabIndex={0}
        role="region"
        aria-label={message("shortcuts.groupsLabel")}
      >
        {SHORTCUT_GROUPS.map((group) => {
          const entries = shortcutsInGroup(group);
          return entries.length === 0 ? null : (
            <section key={group} aria-labelledby={`shortcut-group-${group}`}>
              <h3 id={`shortcut-group-${group}`}>
                {message(`shortcuts.group.${group}`)}
              </h3>
              <dl>
                {entries.map((entry) => (
                  <div key={entry.id} className="shortcut-entry">
                    <dt>{message(entry.description)}</dt>
                    <dd>
                      {shortcutKeys(entry, platform).map((keys, index) => (
                        <span key={keys}>
                          {index > 0 && message("shortcuts.or")}
                          <kbd>{keys}</kbd>
                        </span>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          );
        })}
      </div>
    </Dialog>
  );
}

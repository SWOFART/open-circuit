import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "./icons";

/**
 * The menu bar of the main window (docs/contracts/stage-19-interface-design.md section 2.1). It
 * follows the WAI-ARIA menubar pattern: F10, or Alt pressed and released alone, moves the focus to
 * it; the arrow keys move between the menus and their items; Enter or Space runs an item; Escape
 * closes the menu and gives the focus back to where it was.
 */

export type MenuEntry =
  | {
      readonly kind: "item";
      readonly id: string;
      readonly label: string;
      /** The key that runs the same command, as the shortcut table names it. */
      readonly shortcut?: string;
      readonly disabled?: boolean;
      /** Why the item is disabled, shown as its tooltip. */
      readonly reason?: string;
      /** A checkable item: true or false is its state; absent for a plain command. */
      readonly checked?: boolean;
      /** A choice among the items of its group (a radio item), with `checked`. */
      readonly radio?: boolean;
      readonly onSelect: () => void;
    }
  | { readonly kind: "separator" }
  | { readonly kind: "group"; readonly label: string };

export interface Menu {
  readonly id: string;
  readonly label: string;
  readonly entries: readonly MenuEntry[];
}

type ItemEntry = Extract<MenuEntry, { kind: "item" }>;

/** The indices of the entries of a menu that can be run, in order. */
export function enabledItems(menu: Menu): number[] {
  return menu.entries.flatMap((entry, index) =>
    entry.kind === "item" && !entry.disabled ? [index] : [],
  );
}

/**
 * The entry that a navigation key moves to among the enabled ones: the next or previous one,
 * wrapping round, or the first or last; null when the menu has none.
 */
export function stepItem(
  items: readonly number[],
  current: number | null,
  key: "ArrowDown" | "ArrowUp" | "Home" | "End",
): number | null {
  if (items.length === 0) return null;
  const position = current === null ? -1 : items.indexOf(current);
  switch (key) {
    case "ArrowDown":
      return items[(position + 1) % items.length]!;
    case "ArrowUp":
      return position < 0
        ? items[items.length - 1]!
        : items[(position - 1 + items.length) % items.length]!;
    case "Home":
      return items[0]!;
    case "End":
      return items[items.length - 1]!;
  }
}

/**
 * Whether Alt was pressed and released alone, which moves the focus to the menu bar as on
 * Windows: "pressed" after an Alt keydown with no other modifier held, "tapped" when that Alt is
 * released with nothing pressed in between. Any other key, a held Shift, Ctrl or Meta (Alt+Shift
 * switches the keyboard layout on Windows, and AltGr arrives as Ctrl+Alt), or an auto-repeat
 * cancels it.
 */
export type AltTap = "idle" | "pressed" | "tapped";

export function altTap(
  state: AltTap,
  phase: "down" | "up",
  event: Pick<
    globalThis.KeyboardEvent,
    "key" | "shiftKey" | "ctrlKey" | "metaKey" | "repeat"
  >,
): AltTap {
  const otherModifier = event.shiftKey || event.ctrlKey || event.metaKey;
  if (phase === "down") {
    if (event.key !== "Alt") return "idle";
    if (event.repeat) return state;
    return otherModifier ? "idle" : "pressed";
  }
  return event.key === "Alt" && state === "pressed" && !otherModifier
    ? "tapped"
    : "idle";
}

/** The ARIA role of an item: a command, a checkable item or a choice among several. */
export function itemRole(
  entry: ItemEntry,
): "menuitem" | "menuitemcheckbox" | "menuitemradio" {
  return entry.checked === undefined
    ? "menuitem"
    : entry.radio
      ? "menuitemradio"
      : "menuitemcheckbox";
}

export function MenuBar({ menus }: { readonly menus: readonly Menu[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const titleRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const returnFocus = useRef<HTMLElement | null>(null);

  const close = (restore: boolean) => {
    setOpen(null);
    setActive(null);
    if (restore) {
      returnFocus.current?.focus?.();
      returnFocus.current = null;
    }
  };

  const openMenu = (index: number, item: "first" | "last" | null) => {
    if (
      returnFocus.current === null &&
      typeof document !== "undefined" &&
      !barRef.current?.contains(document.activeElement)
    ) {
      returnFocus.current = document.activeElement as HTMLElement | null;
    }
    setOpen(index);
    const items = enabledItems(menus[index]!);
    setActive(
      item === null || items.length === 0
        ? null
        : item === "first"
          ? items[0]!
          : items[items.length - 1]!,
    );
  };

  // The focus follows the active item of the open menu.
  useEffect(() => {
    if (open !== null && active !== null) {
      itemRefs.current[active]?.focus();
    }
  }, [open, active]);

  // F10, or Alt pressed and released alone, moves the focus to the menu bar; a click elsewhere
  // closes a menu. The listeners are added once and read the current state through refs, so a
  // render between the press and the release of Alt does not lose the tap.
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    let alt: AltTap = "idle";
    const modalOpen = () =>
      document.querySelector('[aria-modal="true"]') !== null;
    const focusBar = () => {
      returnFocus.current = document.activeElement as HTMLElement | null;
      titleRefs.current[0]?.focus();
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      alt = altTap(alt, "down", event);
      if (
        event.key === "F10" &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        !modalOpen()
      ) {
        event.preventDefault();
        focusBar();
      }
    };
    const onKeyUp = (event: globalThis.KeyboardEvent) => {
      const before = alt;
      alt = altTap(alt, "up", event);
      if (before === "pressed" && alt === "tapped" && !modalOpen()) {
        event.preventDefault();
        if (barRef.current?.contains(document.activeElement)) {
          closeRef.current(true);
        } else {
          focusBar();
        }
      }
      alt = "idle";
    };
    const onPointerDown = (event: PointerEvent) => {
      alt = "idle";
      if (!barRef.current?.contains(event.target as Node)) {
        setOpen(null);
        setActive(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, []);

  const run = (entry: ItemEntry) => {
    close(true);
    entry.onSelect();
  };

  const onTitleKey = (index: number, event: KeyboardEvent) => {
    const count = menus.length;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowLeft": {
        event.preventDefault();
        const next =
          (index + (event.key === "ArrowRight" ? 1 : count - 1)) % count;
        titleRefs.current[next]?.focus();
        if (open !== null) openMenu(next, "first");
        break;
      }
      case "ArrowDown":
      case "Enter":
      case " ":
        event.preventDefault();
        openMenu(index, "first");
        break;
      case "ArrowUp":
        event.preventDefault();
        openMenu(index, "last");
        break;
      case "Escape":
        event.preventDefault();
        close(true);
        break;
    }
  };

  const onItemKey = (menuIndex: number, event: KeyboardEvent) => {
    const items = enabledItems(menus[menuIndex]!);
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
      case "Home":
      case "End":
        event.preventDefault();
        setActive(stepItem(items, active, event.key));
        break;
      case "ArrowRight":
      case "ArrowLeft": {
        event.preventDefault();
        const count = menus.length;
        const next =
          (menuIndex + (event.key === "ArrowRight" ? 1 : count - 1)) % count;
        titleRefs.current[next]?.focus();
        openMenu(next, "first");
        break;
      }
      case "Escape":
        event.preventDefault();
        setOpen(null);
        setActive(null);
        titleRefs.current[menuIndex]?.focus();
        break;
      case "Tab":
        close(false);
        break;
    }
  };

  return (
    <div
      ref={barRef}
      className="menu-bar"
      role="menubar"
      aria-label="Main menu"
    >
      {menus.map((menu, menuIndex) => (
        <div key={menu.id} className="menu-bar-entry">
          <button
            ref={(element) => {
              titleRefs.current[menuIndex] = element;
            }}
            type="button"
            className="menu-bar-title"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={open === menuIndex}
            tabIndex={menuIndex === 0 ? 0 : -1}
            onPointerDown={() => {
              if (
                returnFocus.current === null &&
                !barRef.current?.contains(document.activeElement)
              ) {
                returnFocus.current =
                  document.activeElement as HTMLElement | null;
              }
            }}
            onClick={() =>
              open === menuIndex ? close(true) : openMenu(menuIndex, null)
            }
            onPointerEnter={() => {
              if (open !== null && open !== menuIndex) {
                openMenu(menuIndex, null);
              }
            }}
            onKeyDown={(event) => onTitleKey(menuIndex, event)}
          >
            {menu.label}
          </button>
          {open === menuIndex && (
            <div className="menu" role="menu" aria-label={menu.label}>
              {menu.entries.map((entry, index) => {
                if (entry.kind === "separator") {
                  return (
                    <div
                      key={index}
                      className="menu-separator"
                      role="separator"
                    />
                  );
                }
                if (entry.kind === "group") {
                  return (
                    <div key={index} className="menu-group" role="presentation">
                      {entry.label}
                    </div>
                  );
                }
                const role = itemRole(entry);
                return (
                  <button
                    key={entry.id}
                    ref={(element) => {
                      itemRefs.current[index] = element;
                    }}
                    type="button"
                    className="menu-item"
                    role={role}
                    aria-checked={entry.checked}
                    aria-disabled={entry.disabled || undefined}
                    tabIndex={-1}
                    title={entry.disabled ? entry.reason : undefined}
                    onPointerEnter={() =>
                      setActive(entry.disabled ? null : index)
                    }
                    onClick={() => {
                      if (!entry.disabled) run(entry);
                    }}
                    onKeyDown={(event) => {
                      if (
                        (event.key === "Enter" || event.key === " ") &&
                        !entry.disabled
                      ) {
                        event.preventDefault();
                        run(entry);
                        return;
                      }
                      onItemKey(menuIndex, event);
                    }}
                  >
                    <span className="menu-item-check" aria-hidden="true">
                      {entry.checked ? (
                        <Icon name={entry.radio ? "radio" : "check"} />
                      ) : null}
                    </span>
                    <span className="menu-item-label">{entry.label}</span>
                    <span className="menu-item-shortcut">
                      {entry.shortcut ?? ""}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

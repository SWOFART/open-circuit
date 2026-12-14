import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ICON_NAMES, Icon } from "./icons";
import { commandTooltip } from "./IconButton";
import {
  altTap,
  enabledItems,
  itemRole,
  MenuBar,
  stepItem,
  type Menu,
} from "./MenuBar";
import { windowTitle } from "./windowTitle";

// The menu bar, the toolbar's icons and the window title of the Stage 19 contract
// (docs/contracts/stage-19-interface-design.md sections 2, 2.1 and 5).

const noop = () => {};

const edit: Menu = {
  id: "edit",
  label: "Edit",
  entries: [
    { kind: "item", id: "undo", label: "Undo", disabled: true, onSelect: noop },
    {
      kind: "item",
      id: "cut",
      label: "Cut",
      shortcut: "Ctrl+X",
      onSelect: noop,
    },
    { kind: "separator" },
    { kind: "group", label: "Symbol standard" },
    {
      kind: "item",
      id: "iec",
      label: "IEC 60617",
      radio: true,
      checked: true,
      onSelect: noop,
    },
    {
      kind: "item",
      id: "energized",
      label: "Energized wires",
      checked: false,
      onSelect: noop,
    },
  ],
};

describe("the menu bar", () => {
  it("is a menubar of menu titles, the first one reachable by Tab, with the menus closed", () => {
    const html = renderToStaticMarkup(
      <MenuBar menus={[{ id: "file", label: "File", entries: [] }, edit]} />,
    );

    expect(html).toContain('role="menubar"');
    expect(html).toContain('aria-label="Main menu"');
    expect(html.match(/role="menuitem"/g)).toHaveLength(2);
    expect(html.match(/aria-haspopup="menu"/g)).toHaveLength(2);
    expect(html.match(/tabindex="0"/g)).toHaveLength(1);
    expect(html).toContain(">File</button>");
    expect(html).toContain(">Edit</button>");
    expect(html).not.toContain('role="menu"');
  });

  it("moves among the enabled items only, wrapping round", () => {
    const items = enabledItems(edit);

    // Undo is disabled; the separator and the group heading are not items.
    expect(items).toEqual([1, 4, 5]);
    expect(stepItem(items, null, "ArrowDown")).toBe(1);
    expect(stepItem(items, 5, "ArrowDown")).toBe(1);
    expect(stepItem(items, 1, "ArrowUp")).toBe(5);
    expect(stepItem(items, null, "ArrowUp")).toBe(5);
    expect(stepItem(items, 4, "Home")).toBe(1);
    expect(stepItem(items, 1, "End")).toBe(5);
    expect(stepItem([], null, "ArrowDown")).toBeNull();
  });

  it("names a plain command, a checkable item and a choice by their roles", () => {
    const [, cut, , , iec, energized] = edit.entries;

    expect(itemRole(cut as never)).toBe("menuitem");
    expect(itemRole(iec as never)).toBe("menuitemradio");
    expect(itemRole(energized as never)).toBe("menuitemcheckbox");
  });
});

describe("Alt pressed and released alone", () => {
  const key = (key: string, modifiers: Partial<KeyboardEvent> = {}) => ({
    key,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    repeat: false,
    ...modifiers,
  });

  it("is a tap that moves the focus to the menu bar", () => {
    const pressed = altTap("idle", "down", key("Alt"));
    expect(pressed).toBe("pressed");
    expect(altTap(pressed, "up", key("Alt"))).toBe("tapped");
  });

  it("is not a tap with Shift held, which switches the keyboard layout on Windows", () => {
    const shiftFirst = altTap("idle", "down", key("Alt", { shiftKey: true }));
    expect(altTap(shiftFirst, "up", key("Alt", { shiftKey: true }))).toBe(
      "idle",
    );
    // Shift pressed while Alt is held cancels the tap too.
    const altFirst = altTap(
      altTap("idle", "down", key("Alt")),
      "down",
      key("Shift", { shiftKey: true }),
    );
    expect(altTap(altFirst, "up", key("Alt"))).toBe("idle");
  });

  it("is not a tap as AltGr, which arrives as Ctrl and Alt", () => {
    const altGr = altTap("idle", "down", key("Alt", { ctrlKey: true }));
    expect(altTap(altGr, "up", key("Alt", { ctrlKey: true }))).toBe("idle");
  });

  it("is not a tap when a key was pressed with it, as in an Alt chord", () => {
    const chord = altTap(altTap("idle", "down", key("Alt")), "down", key("f"));
    expect(altTap(chord, "up", key("Alt"))).toBe("idle");
  });

  it("keeps its state through the auto-repeat of a held Alt", () => {
    const held = altTap(
      altTap("idle", "down", key("Alt")),
      "down",
      key("Alt", { repeat: true }),
    );
    expect(altTap(held, "up", key("Alt"))).toBe("tapped");
  });
});

describe("the toolbar's tooltips", () => {
  it("name the command and its key, then say what it does", () => {
    expect(commandTooltip("Save", "Ctrl+S")).toBe("Save (Ctrl+S)");
    expect(commandTooltip("Fit to circuit")).toBe("Fit to circuit");
    expect(commandTooltip("Wire", undefined, "Draw an orthogonal wire")).toBe(
      "Wire. Draw an orthogonal wire",
    );
  });
});

describe("the icons", () => {
  it.each(ICON_NAMES)(
    "draws %s as a 16 px drawing hidden from assistive technology",
    (name) => {
      const html = renderToStaticMarkup(<Icon name={name} />);

      expect(html).toContain('viewBox="0 0 16 16"');
      expect(html).toContain('aria-hidden="true"');
      expect(html).toContain('stroke="currentColor"');
      expect(html).toMatch(/<(path|circle) /);
    },
  );
});

describe("the window title", () => {
  it("names the application and the project, and marks unsaved changes", () => {
    expect(windowTitle("start-stop.ocircuit", false)).toBe(
      "Open Circuit - start-stop.ocircuit",
    );
    expect(windowTitle("Project", true)).toBe("Open Circuit - Project *");
    expect(windowTitle("  ", false)).toBe("Open Circuit - Untitled");
  });
});

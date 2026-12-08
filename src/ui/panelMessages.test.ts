import { describe, expect, it } from "vitest";
import { HISTORY_LIMIT } from "../editor/historyLabel";
import { SHORTCUT_GROUPS } from "../editor/shortcuts";
import { THEME_MODES } from "../theme/preference";
import { formatMessage, message } from "./messages";

// The strings of the history, search, shortcut and theme panels are message keys, not literals
// in the components (issue 430): every key they build must exist, and say what it said before.

const known = (key: string) => message(key) !== key;

describe("the messages of the Stage 16 panels", () => {
  it("name every theme mode, shortcut group and search kind a component looks up", () => {
    for (const mode of THEME_MODES) {
      expect(known(`theme.mode.${mode}`), mode).toBe(true);
    }
    for (const group of SHORTCUT_GROUPS) {
      expect(known(`shortcuts.group.${group}`), group).toBe(true);
    }
    for (const kind of ["component", "rail", "note"]) {
      expect(known(`search.kind.${kind}`), kind).toBe(true);
    }
  });

  it("keep the group names as the table writes them", () => {
    for (const group of SHORTCUT_GROUPS) {
      expect(message(`shortcuts.group.${group}`)).toBe(group);
    }
  });

  it("fill the placeholders of a message and leave an unknown one alone", () => {
    expect(formatMessage("history.dropped", { limit: HISTORY_LIMIT })).toBe(
      `Older entries were dropped: the last ${HISTORY_LIMIT} are kept.`,
    );
    expect(formatMessage("history.dropped", {})).toContain("{limit}");
  });
});

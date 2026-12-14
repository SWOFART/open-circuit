import type { EditorStatus, EditorTool } from "../editor/interaction";
import { detectPlatform, shortcutKeys, shortcutOf } from "../editor/shortcuts";
import { DRAWER_ID } from "./drawer/PartsDrawer";
import { IconButton } from "./IconButton";
import type { IconName } from "./icons";

export interface PaletteProps {
  readonly tool: EditorTool;
  /** The parts drawer is open. */
  readonly drawerOpen: boolean;
  readonly onToggleDrawer: () => void;
  readonly disabled?: boolean;
  /**
   * Why the DC rail tool is unavailable (for example, an assignment is open); null or absent
   * when it is available. The button stays visible and says why.
   */
  readonly railUnavailable?: string | null;
  /**
   * Why the Note tool is unavailable (an assignment holds no documentation); null or absent
   * when it is available.
   */
  readonly noteUnavailable?: string | null;
  readonly onSelectTool: (tool: EditorTool) => void;
}

const DRAWING_TOOLS: readonly {
  readonly tool: EditorTool;
  readonly icon: IconName;
  readonly label: string;
  readonly description: string;
}[] = [
  {
    tool: { kind: "wire" },
    icon: "wire",
    label: "Wire",
    description: "Draw an orthogonal wire",
  },
  {
    tool: { kind: "junction" },
    icon: "junction",
    label: "Junction",
    description: "Connect two wires where they cross",
  },
  {
    tool: { kind: "reference" },
    icon: "ground",
    label: "Ground",
    description: "Place a reference (ground) marker on a pin or wire",
  },
];

/**
 * The toolbar's tools as icon buttons (docs/contracts/stage-19-interface-design.md section 2):
 * Select, the button that opens the parts drawer (which lists the catalog parts), the DC rail
 * tool, the wire, junction and reference tools, the note and the terminal.
 */
export function Palette({
  tool,
  drawerOpen,
  onToggleDrawer,
  disabled = false,
  railUnavailable = null,
  noteUnavailable = null,
  onSelectTool,
}: PaletteProps) {
  return (
    <div
      className="toolbar-group"
      role="toolbar"
      aria-label="Component palette"
    >
      <IconButton
        icon="select"
        label="Select"
        disabled={disabled}
        pressed={tool.kind === "select"}
        onClick={() => onSelectTool({ kind: "select" })}
      />
      <IconButton
        icon="parts"
        label="Parts"
        shortcut={shortcutKeys(shortcutOf("parts.drawer"), detectPlatform())[0]}
        description="Open the parts drawer"
        disabled={disabled}
        expanded={drawerOpen}
        controls={DRAWER_ID}
        onClick={onToggleDrawer}
      />
      <IconButton
        icon="rail"
        label="DC rail"
        description="Draw a vertical named DC rail. A rail is a conductor, not a source: it carries no voltage of its own."
        disabled={disabled || railUnavailable !== null}
        reason={railUnavailable}
        pressed={tool.kind === "rail"}
        onClick={() => onSelectTool({ kind: "rail" })}
      />
      {DRAWING_TOOLS.map((entry) => (
        <IconButton
          key={entry.tool.kind}
          icon={entry.icon}
          label={entry.label}
          description={entry.description}
          disabled={disabled}
          pressed={tool.kind === entry.tool.kind}
          onClick={() => onSelectTool(entry.tool)}
        />
      ))}
      <IconButton
        icon="note"
        label="Note"
        description="Place a text note on the drawing. Double-click it to edit the text."
        disabled={disabled || noteUnavailable !== null}
        reason={noteUnavailable}
        pressed={tool.kind === "note"}
        onClick={() => onSelectTool({ kind: "note" })}
      />
      <IconButton
        icon="terminal"
        label="Terminal"
        description="Place a terminal on a pin or wire"
        disabled={disabled || noteUnavailable !== null}
        reason={noteUnavailable}
        pressed={tool.kind === "terminal"}
        onClick={() => onSelectTool({ kind: "terminal" })}
      />
    </div>
  );
}

/** What the hint line says for the current tool and state. */
export function toolHint(status: EditorStatus): {
  readonly text: string;
  readonly warning: boolean;
} {
  const { tool } = status;

  switch (tool.kind) {
    case "probe":
      return {
        text: "Click a probe target on the circuit. Esc returns to Select.",
        warning: false,
      };
    case "terminal":
      return {
        text: "Click a pin or wire to place a terminal.",
        warning: false,
      };
    case "supplyTerminal":
      return {
        text: `Click to place ${tool.terminal.toUpperCase()}. Select a placed terminal first to add to its source. Esc stops placing.`,
        warning: false,
      };
    case "paste":
      return {
        text: "Click to place the pasted objects. Enter places them here, Esc cancels.",
        warning: false,
      };
    case "select":
      return {
        text: "Click an object to select it. Drag to move it. Delete removes it. Space or the middle button pans. While a simulation runs, click a switch lever or hold a push button to operate it.",
        warning: false,
      };
    case "place":
      return {
        text: "Click to place. R rotates, Esc stops placing.",
        warning: false,
      };
    case "wire":
      return {
        text: status.routing
          ? "Click for a corner. Click a pin or wire, or the last point again, to finish. Enter finishes here, Esc cancels, Shift bends vertical-first."
          : "Click to start a wire. Corners are added for you. Esc stops drawing.",
        warning: false,
      };
    case "rail":
      return {
        text: status.railStarted
          ? "Click the other end of the rail at the same x. Esc cancels this rail."
          : "Click to fix one end of a vertical DC rail; the line shown is only a preview. Esc stops drawing. A rail is a conductor only: names such as L1, N or PE carry no meaning.",
        warning: false,
      };
    case "note":
      return {
        text: "Click to place a note, then double-click it or press Enter to edit its text. Esc stops placing notes.",
        warning: false,
      };
    case "junction":
      return status.rejected === "crossing"
        ? {
            text: "A junction needs two wires crossing at a point where nothing connects them yet.",
            warning: true,
          }
        : {
            text: "Click a ring where two wires cross to connect them. Esc stops.",
            warning: false,
          };
    case "reference":
      return status.rejected === "attachment"
        ? {
            text: "A ground marker must sit on a pin or a wire, and only one per point.",
            warning: true,
          }
        : {
            text: "Click a pin or a wire to mark it as the reference. Esc stops.",
            warning: false,
          };
  }
}

import type { ComponentSpec } from "../generated/ComponentSpec";
import type { ComponentTypeId } from "../generated/ComponentTypeId";
import type { GridPoint } from "../generated/GridPoint";
import type { Schematic } from "../generated/Schematic";
import type { StableId } from "../generated/StableId";
import type { SymbolRegistry } from "../symbols";
import type { Rotation } from "./geometry";
import type { SelectionTarget } from "./hitTest";
import type { DragPreview, InteractionIntent } from "./interaction";
import { moveVertex } from "./wireRoute";
import {
  applyComponentTransform,
  followingWireEdits,
  rotateClockwise,
  type ComponentPlacement,
  type WireEdit,
} from "./transform";
import { emptyDocumentation } from "./documentation";
import type { ClipboardSchematic } from "./clipboard";
import type { HistoryLabel } from "./historyLabel";
import { moveSelection, turnSelection } from "./selectionOps";
import { parseTerminalOwnerId, type TerminalName } from "./supplyTerminals";

/**
 * A document operation requested by the canvas. The host applies it to the
 * document store, which validates it and records one history entry.
 */
export type EditorCommand =
  | {
      readonly kind: "placeComponent";
      readonly typeId: ComponentTypeId;
      readonly driverCoilId?: StableId;
      readonly position: GridPoint;
      readonly rotationDeg: Rotation;
      /** Placed mirrored; left out for an unmirrored part, as in the saved file. */
      readonly mirrored?: boolean;
    }
  | {
      readonly kind: "transformComponent";
      readonly componentId: StableId;
      readonly position: GridPoint;
      readonly rotationDeg: Rotation;
      readonly wires: readonly WireEdit[];
      /** Whether the part is mirrored afterwards; left out to keep it as it is. */
      readonly mirrored?: boolean;
    }
  /** A turn or mirror the document refuses; applying it reports `reason` and changes nothing. */
  | { readonly kind: "refuse"; readonly reason: string }
  | { readonly kind: "deleteComponent"; readonly componentId: StableId }
  /** Adds a copy, moved by `delta`, with fresh IDs, as one history entry. */
  | {
      readonly kind: "paste";
      readonly schematic: ClipboardSchematic;
      readonly delta: GridPoint;
      readonly replacementCoilId?: StableId;
    }
  | { readonly kind: "addWire"; readonly points: readonly GridPoint[] }
  | {
      readonly kind: "editWire";
      readonly wireId: StableId;
      readonly points: readonly GridPoint[];
    }
  | { readonly kind: "deleteWire"; readonly wireId: StableId }
  | { readonly kind: "addJunction"; readonly position: GridPoint }
  | {
      readonly kind: "moveJunction";
      readonly id: StableId;
      readonly position: GridPoint;
    }
  | { readonly kind: "deleteJunction"; readonly id: StableId }
  | { readonly kind: "addReferenceMarker"; readonly position: GridPoint }
  | {
      readonly kind: "moveReferenceMarker";
      readonly id: StableId;
      readonly position: GridPoint;
    }
  | { readonly kind: "deleteReferenceMarker"; readonly id: StableId }
  | { readonly kind: "addNote"; readonly position: GridPoint }
  | { readonly kind: "addTerminal"; readonly position: GridPoint }
  /** Places one supply terminal; `sourceId` is the source it joins, when one is selected. */
  | {
      readonly kind: "placeSupplyTerminal";
      readonly terminal: TerminalName;
      readonly position: GridPoint;
      readonly sourceId?: StableId;
    }
  /** Moves placed terminals of one source together; the wires on them follow. */
  | {
      readonly kind: "moveSupplyTerminals";
      readonly sourceId: StableId;
      readonly moves: readonly {
        readonly terminal: TerminalName;
        readonly position: GridPoint;
      }[];
    }
  | {
      readonly kind: "deleteSupplyTerminal";
      readonly sourceId: StableId;
      readonly terminal: TerminalName;
    }
  | { readonly kind: "deleteTerminal"; readonly id: StableId }
  | {
      readonly kind: "moveNote";
      readonly id: StableId;
      readonly position: GridPoint;
    }
  | { readonly kind: "deleteNote"; readonly id: StableId }
  | {
      readonly kind: "addRail";
      /** Left out, the smallest unused `RAIL<n>` names the new rail. */
      readonly name?: string;
      readonly x: number;
      readonly top: number;
      readonly bottom: number;
    }
  | {
      readonly kind: "editRail";
      readonly railId: StableId;
      readonly patch: {
        readonly name?: string;
        readonly x?: number;
        readonly top?: number;
        readonly bottom?: number;
      };
    }
  | { readonly kind: "deleteRail"; readonly railId: StableId }
  /**
   * Several commands applied as **one history entry**: a group move, a group delete
   * (docs/contracts/stage-16-editor-improvements.md section 3). If one fails, none is applied.
   */
  | {
      readonly kind: "batch";
      readonly commands: readonly EditorCommand[];
      /** What the history panel shows for the one entry the group records. */
      readonly label?: HistoryLabel;
    }
  | { readonly kind: "undo" }
  | { readonly kind: "redo" };

// Never stored: the placement preview is drawn, not added to the document.
const PREVIEW_ID: StableId = "00000000-0000-4000-8000-000000000000";

function transformCommand(
  schematic: Schematic,
  component: ComponentSpec,
  placement: ComponentPlacement,
  registry: SymbolRegistry,
): EditorCommand {
  return {
    kind: "transformComponent",
    componentId: component.id,
    position: placement.position,
    rotationDeg: placement.rotationDeg,
    wires: followingWireEdits(schematic, component.id, placement, registry),
  };
}

/**
 * Turns a canvas intent into a document command. Returns null when the intent
 * names an object that no longer exists or is not editable by these tools.
 */
export function commandForIntent(
  intent: InteractionIntent,
  schematic: Schematic,
  registry: SymbolRegistry,
): EditorCommand | null {
  const find = (id: StableId) =>
    schematic.components.find((component) => component.id === id);

  switch (intent.kind) {
    case "probe":
    case "turnPaste":
      return null;
    case "place":
      return {
        kind: "placeComponent",
        typeId: intent.typeId,
        position: intent.position,
        rotationDeg: intent.rotationDeg,
        ...(intent.mirrored === true ? { mirrored: true } : {}),
      };
    case "move": {
      const component = find(intent.componentId);
      return component
        ? transformCommand(
            schematic,
            component,
            {
              position: {
                x: component.position.x + intent.delta.x,
                y: component.position.y + intent.delta.y,
              },
              rotationDeg: component.rotationDeg,
            },
            registry,
          )
        : null;
    }
    case "rotate": {
      const component = find(intent.componentId);
      return component
        ? transformCommand(
            schematic,
            component,
            {
              position: component.position,
              rotationDeg: rotateClockwise(component.rotationDeg),
            },
            registry,
          )
        : null;
    }
    case "delete":
      return deleteCommand(intent.target, schematic);
    case "moveSelection": {
      const move = moveSelection(
        schematic,
        intent.targets,
        intent.delta,
        registry,
      );
      return move
        ? {
            kind: "batch",
            commands: move.commands,
            label: {
              key: "history.move",
              values: { count: intent.targets.length },
            },
          }
        : null;
    }
    case "paste":
      return {
        kind: "paste",
        schematic: intent.schematic,
        delta: intent.delta,
      };
    case "clipboard":
      // The host runs these: the system clipboard is its to read and write.
      return null;
    case "turnSelection": {
      const turned = turnSelection(
        schematic,
        intent.targets,
        intent.turn,
        registry,
      );
      if (!turned) {
        return null;
      }
      return "refusal" in turned
        ? { kind: "refuse", reason: turned.refusal }
        : {
            kind: "batch",
            commands: turned.commands,
            label: {
              key: intent.turn === "mirror" ? "history.mirror" : "history.turn",
              values: { count: intent.targets.length },
            },
          };
    }
    case "deleteSelection": {
      const commands = intent.targets
        .map((target) => deleteCommand(target, schematic))
        .filter((command): command is EditorCommand => command !== null);
      return commands.length > 0
        ? {
            kind: "batch",
            commands,
            label: {
              key: "history.deleteSelection",
              values: { count: intent.targets.length },
            },
          }
        : null;
    }
    case "addWire":
      return { kind: "addWire", points: intent.points };
    case "editWire":
      return exists(schematic.wires, intent.wireId)
        ? { kind: "editWire", wireId: intent.wireId, points: intent.points }
        : null;
    case "addRail":
      return {
        kind: "addRail",
        x: intent.x,
        top: intent.top,
        bottom: intent.bottom,
      };
    case "editRail":
      return exists(schematic.rails, intent.railId)
        ? {
            kind: "editRail",
            railId: intent.railId,
            patch: { x: intent.x, top: intent.top, bottom: intent.bottom },
          }
        : null;
    case "addJunction":
    case "addReferenceMarker":
      return { kind: intent.kind, position: intent.position };
    case "moveJunction":
      return exists(schematic.junctions, intent.id)
        ? { kind: "moveJunction", id: intent.id, position: intent.position }
        : null;
    case "moveReferenceMarker":
      return exists(schematic.referenceMarkers, intent.id)
        ? {
            kind: "moveReferenceMarker",
            id: intent.id,
            position: intent.position,
          }
        : null;
    case "placeSupplyTerminal":
      return {
        kind: "placeSupplyTerminal",
        terminal: intent.terminal,
        position: intent.position,
        ...(intent.sourceId === undefined ? {} : { sourceId: intent.sourceId }),
      };
    case "addNote":
    case "addTerminal":
      return { kind: intent.kind, position: intent.position };
    case "moveNote":
      return schematic.documentation.notes.some((note) => note.id === intent.id)
        ? { kind: "moveNote", id: intent.id, position: intent.position }
        : null;
    case "openEditor":
      // Opening an editor shows the document; it never changes it.
      return null;
    case "operate":
      // A position is operator state of the run, not an edit of the document: it has no
      // command, no undo entry, and never marks the document as modified.
      return null;
    case "undo":
    case "redo":
      return { kind: intent.kind };
  }
}

function exists(items: readonly { id: StableId }[], id: StableId): boolean {
  return items.some((item) => item.id === id);
}

/**
 * Deleting removes exactly the selected object and nothing connected to it;
 * the Engine re-derives connectivity from what remains.
 */
function deleteCommand(
  target: SelectionTarget,
  schematic: Schematic,
): EditorCommand | null {
  switch (target.kind) {
    case "component":
      return exists(schematic.components, target.id)
        ? { kind: "deleteComponent", componentId: target.id }
        : null;
    case "wire":
      return exists(schematic.wires, target.id)
        ? { kind: "deleteWire", wireId: target.id }
        : null;
    case "junction":
      return exists(schematic.junctions, target.id)
        ? { kind: "deleteJunction", id: target.id }
        : null;
    case "referenceMarker":
      return exists(schematic.referenceMarkers, target.id)
        ? { kind: "deleteReferenceMarker", id: target.id }
        : null;
    case "rail":
      return exists(schematic.rails, target.id)
        ? { kind: "deleteRail", railId: target.id }
        : null;
    case "note":
      return exists(schematic.documentation.notes, target.id)
        ? { kind: "deleteNote", id: target.id }
        : null;
    case "terminal":
      return exists(schematic.documentation.terminals, target.id)
        ? { kind: "deleteTerminal", id: target.id }
        : null;
    case "supplyTerminal": {
      const ref = parseTerminalOwnerId(target.id);
      return ref !== null && exists(schematic.components, ref.sourceId)
        ? {
            kind: "deleteSupplyTerminal",
            sourceId: ref.sourceId,
            terminal: ref.terminal,
          }
        : null;
    }
  }
}

/**
 * The schematic as it would be if the current drag were released now. A drag
 * that would be canceled on release (an invalid vertex path or marker target)
 * leaves the drawing as it is.
 */
export function dragPreviewSchematic(
  schematic: Schematic,
  drag: DragPreview,
  registry: SymbolRegistry,
): Schematic {
  switch (drag.kind) {
    case "group":
      return (
        moveSelection(schematic, drag.targets, drag.delta, registry)
          ?.schematic ?? schematic
      );
    case "component": {
      const command = commandForIntent(
        { kind: "move", componentId: drag.componentId, delta: drag.delta },
        schematic,
        registry,
      );

      return command?.kind === "transformComponent"
        ? applyComponentTransform(
            schematic,
            drag.componentId,
            command,
            command.wires,
          )
        : schematic;
    }
    case "vertex": {
      const wire = schematic.wires.find((item) => item.id === drag.wireId);
      const points = wire && moveVertex(wire.points, drag.index, drag.to);

      return points
        ? {
            ...schematic,
            wires: schematic.wires.map((item) =>
              item.id === drag.wireId ? { ...item, points } : item,
            ),
          }
        : schematic;
    }
    case "rail": {
      // A drag that the contract does not allow shows the drawing as it is; it is canceled on
      // release.
      if (!drag.valid) {
        return schematic;
      }

      return {
        ...schematic,
        rails: schematic.rails.map((item) =>
          item.id === drag.railId
            ? {
                ...item,
                start: { x: drag.x, y: drag.top },
                end: { x: drag.x, y: drag.bottom },
              }
            : item,
        ),
      };
    }
    case "note":
      return {
        ...schematic,
        documentation: {
          ...schematic.documentation,
          notes: schematic.documentation.notes.map((item) =>
            item.id === drag.id ? { ...item, position: drag.to } : item,
          ),
        },
      };
    case "marker": {
      if (!drag.valid) {
        return schematic;
      }

      const move = <T extends { id: StableId }>(items: readonly T[]): T[] =>
        items.map((item) =>
          item.id === drag.id ? { ...item, position: drag.to } : item,
        );

      return drag.marker === "junction"
        ? { ...schematic, junctions: move(schematic.junctions) }
        : {
            ...schematic,
            referenceMarkers: move(schematic.referenceMarkers),
          };
    }
  }
}

/** A one-component schematic that draws the placement preview. */
export function placementPreviewSchematic(
  typeId: ComponentTypeId,
  position: GridPoint,
  rotationDeg: Rotation,
  mirrored = false,
): Schematic {
  // Parameters are irrelevant to drawing; the placed component gets the
  // catalog defaults from the host.
  const component = {
    id: PREVIEW_ID,
    typeId,
    position,
    rotationDeg,
    ...(mirrored ? { mirrored: true } : {}),
    parameters: {},
  } as unknown as ComponentSpec;

  return {
    schemaVersion: 4,
    components: [component],
    wires: [],
    junctions: [],
    referenceMarkers: [],
    rails: [],
    documentation: emptyDocumentation(),
  };
}

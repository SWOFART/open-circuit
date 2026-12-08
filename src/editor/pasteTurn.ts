import { clipboardBounds, selectedObjects } from "./clipboard";
import { emptyDocumentation } from "./documentation";
import type { PastePlacement } from "./interaction";
import { turnSelection, type SelectionTurn } from "./selectionOps";
import type { SelectionTarget } from "./hitTest";
import type { Schematic } from "../generated/Schematic";
import type { SymbolRegistry } from "../symbols";

/**
 * A paste being placed, turned a quarter or a half, or mirrored, about the pivot of its own
 * bounds, by the same map as a selection of the same objects (stage 16 contract, section 5). The
 * preview stays where its top-left corner was; the next pointer move puts the corner under the
 * pointer again. Null when the copy is empty or the turn is refused (a quarter turn of a rail).
 */
export function turnPastePlacement(
  placement: PastePlacement,
  turn: SelectionTurn,
  registry: SymbolRegistry,
): PastePlacement | null {
  const copy = placement.schematic;
  const members: Schematic = {
    schemaVersion: 4,
    components: [...copy.components],
    wires: [...copy.wires],
    junctions: [...copy.junctions],
    referenceMarkers: [...copy.referenceMarkers],
    rails: [...copy.rails],
    documentation: { ...emptyDocumentation(), notes: [...copy.notes] },
  };
  const targets: SelectionTarget[] = [
    ...copy.components.map(({ id }) => ({ kind: "component" as const, id })),
    ...copy.wires.map(({ id }) => ({ kind: "wire" as const, id })),
    ...copy.junctions.map(({ id }) => ({ kind: "junction" as const, id })),
    ...copy.referenceMarkers.map(({ id }) => ({
      kind: "referenceMarker" as const,
      id,
    })),
    ...copy.rails.map(({ id }) => ({ kind: "rail" as const, id })),
    ...copy.notes.map(({ id }) => ({ kind: "note" as const, id })),
  ];

  const result = turnSelection(members, targets, turn, registry);
  if (!result || "refusal" in result) {
    return null;
  }

  const turned = selectedObjects(result.schematic, targets);
  const bounds = clipboardBounds(turned, registry);
  if (!bounds) {
    return null;
  }

  const corner = {
    x: placement.anchor.x + placement.delta.x,
    y: placement.anchor.y + placement.delta.y,
  };
  const anchor = { x: bounds.minX, y: bounds.minY };

  return {
    schematic: turned,
    anchor,
    delta: { x: corner.x - anchor.x, y: corner.y - anchor.y },
  };
}

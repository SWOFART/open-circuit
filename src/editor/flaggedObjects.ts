import type { Diagnostic } from "../generated/Diagnostic";
import type { StableId } from "../generated/StableId";

/**
 * The drawing objects a run's diagnostics name, which the canvas draws in the flagged colour.
 *
 * `NoGroundReference` names the pin with the lowest id of a part of the circuit that has no
 * ground marker, only because the Engine has to pick one pin as its reference: the part is no
 * more at fault than its neighbours, so it is not marked (the diagnostic stays in the list).
 */
export function flaggedObjectIds(
  diagnostics: readonly Diagnostic[],
): Set<StableId> {
  const ids = new Set<StableId>();
  for (const { code, references } of diagnostics) {
    if (code === "NoGroundReference") continue;
    for (const reference of references) {
      switch (reference.kind) {
        case "component":
        case "pin":
          ids.add(reference.componentId);
          break;
        case "wire":
          ids.add(reference.wireId);
          break;
        case "junction":
          ids.add(reference.junctionId);
          break;
        case "referenceMarker":
          ids.add(reference.referenceMarkerId);
          break;
        case "rail":
          ids.add(reference.railId);
          break;
        case "terminal":
          ids.add(reference.terminalId);
          break;
        case "note":
          ids.add(reference.noteId);
          break;
      }
    }
  }
  return ids;
}

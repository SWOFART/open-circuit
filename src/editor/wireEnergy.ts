import type { ResultLayout } from "../generated/ResultLayout";
import type { StableId } from "../generated/StableId";

// Which wires the Engine reports as energized (docs/contracts/wire-energized.md). The Engine
// reports the smoothed RMS potential of each wire against its island's reference; the editor
// only compares it with a threshold.

/** A wire is energized when its RMS potential is strictly above this many volts. */
export const ENERGIZED_POTENTIAL_VOLTS = 0.5;

/** The wires of `layout` whose reported potential in `values` is above the threshold. */
export function energizedWireIds(
  layout: ResultLayout,
  values: readonly number[],
): ReadonlySet<StableId> {
  const ids = new Set<StableId>();

  for (const slot of layout.slots) {
    if (slot.quantity !== "rmsPotential") {
      continue;
    }

    const value = values[slot.offset];

    if (value !== undefined && value > ENERGIZED_POTENTIAL_VOLTS) {
      ids.add(slot.componentId);
    }
  }

  return ids;
}

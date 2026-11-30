import type { ResultLayout } from "../generated/ResultLayout";

type Slot = ResultLayout["slots"][number];

/**
 * The slots a student reads or plots: every slot but the per-wire smoothed potentials, which
 * exist only to draw energized wires (docs/contracts/wire-energized.md section 2).
 */
export function readableSlots(layout: ResultLayout): readonly Slot[] {
  return layout.slots.filter((slot) => slot.quantity !== "rmsPotential");
}

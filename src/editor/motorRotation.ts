import type { ResultLayout } from "../generated/ResultLayout";
import type { ResultSnapshot } from "../generated/ResultSnapshot";
import type { StableId } from "../generated/StableId";

export type RotationDirection = -1 | 1;

/** Read the signed shaft velocity from its result slot, never from the circuit drawing. */
export function motorDirections(
  layout: ResultLayout,
  snapshot: ResultSnapshot,
): ReadonlyMap<StableId, RotationDirection> {
  const directions = new Map<StableId, RotationDirection>();
  for (const slot of layout.slots) {
    if (slot.quantity !== "angularVelocity") continue;
    const speed = snapshot.values[slot.offset];
    if (speed !== undefined && Number.isFinite(speed) && speed !== 0) {
      directions.set(slot.componentId, speed > 0 ? 1 : -1);
    }
  }
  return directions;
}

/** A two-second visual orbit, independent of the speed magnitude. */
export function advanceMotorAngle(
  angle: number,
  direction: RotationDirection,
  elapsedMs: number,
): number {
  return (angle + direction * (Math.PI / 1000) * elapsedMs) % (2 * Math.PI);
}

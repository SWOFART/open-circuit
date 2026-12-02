import type { ResultLayout } from "../generated/ResultLayout";
import type { ResultSnapshot } from "../generated/ResultSnapshot";
import type { StableId } from "../generated/StableId";

export type RotationDirection = -1 | 1;

/**
 * Below this speed a motor is shown as stopped, on the drawing and in the device panel (stage-10
 * equipment contract). A run-down is exponential and never reaches zero, a motor behind open
 * contacts turns at a few micro-radians per second through their finite open resistance, and a
 * motor whose terminals share one potential carries rounding noise: none of them is rotation a
 * student should see.
 */
export const STOPPED_SPEED_RADIANS_PER_SECOND = 0.1;

/** Read the signed shaft velocity from its result slot, never from the circuit drawing. */
export function motorDirections(
  layout: ResultLayout,
  snapshot: ResultSnapshot,
): ReadonlyMap<StableId, RotationDirection> {
  const directions = new Map<StableId, RotationDirection>();
  for (const slot of layout.slots) {
    if (slot.quantity !== "angularVelocity") continue;
    const speed = snapshot.values[slot.offset];
    if (
      speed !== undefined &&
      Number.isFinite(speed) &&
      Math.abs(speed) >= STOPPED_SPEED_RADIANS_PER_SECOND
    ) {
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

import type { SceneShape } from "./scene";

/** The colours a shape can take instead of its own (the symbol or wire colour). */
export interface ShapeColors {
  readonly flagged: number;
  readonly detached: number;
  readonly selected: number;
  readonly wireEnergized: number;
}

/**
 * The colour a shape is drawn in, or null for its own. A part that a diagnostic names, a marker
 * with no pin or wire, and the selection each have a colour of their own, and the red of an
 * energized wire is only ever a wire's: a part with a warning is never mistaken for one that
 * carries voltage (docs/contracts/wire-energized.md section 5).
 */
export function shapeColor(
  shape: SceneShape,
  selected: boolean,
  colors: ShapeColors,
): number | null {
  if (shape.flagged) return colors.flagged;
  if ("detached" in shape && shape.detached) return colors.detached;
  if (selected) return colors.selected;
  return shape.kind === "polyline" && shape.energized === true
    ? colors.wireEnergized
    : null;
}

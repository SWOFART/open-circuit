import { describe, expect, it } from "vitest";
import type { StableId } from "../generated/StableId";
import type { SceneShape } from "./scene";
import { shapeColor, type ShapeColors } from "./shapeColor";

const colors: ShapeColors = {
  flagged: 1,
  detached: 2,
  selected: 3,
  wireEnergized: 4,
};
const owner = { kind: "component", id: "c" as StableId } as const;

type Polyline = Extract<SceneShape, { kind: "polyline" }>;

const polyline = (
  role: Polyline["role"],
  extra: Partial<Polyline> = {},
): Polyline => ({ kind: "polyline", role, owner, points: [], ...extra });

describe("the colour of a shape", () => {
  it("draws a part with only a warning in the warning colour, not the energized one", () => {
    expect(
      shapeColor(polyline("symbol", { flagged: true }), false, colors),
    ).toBe(colors.flagged);
    expect(colors.flagged).not.toBe(colors.wireEnergized);
  });

  it("draws a flagged label, circle and wire the same way", () => {
    const shapes: SceneShape[] = [
      {
        kind: "label",
        owner,
        text: "M1",
        flagged: true,
        position: { x: 0, y: 0 },
      },
      {
        kind: "circle",
        role: "symbol",
        owner,
        center: { x: 0, y: 0 },
        radius: 1,
        flagged: true,
      },
      polyline("wire", { flagged: true, energized: true }),
    ];
    for (const shape of shapes) {
      expect(shapeColor(shape, false, colors)).toBe(colors.flagged);
    }
  });

  it("uses the energized colour for an energized wire only", () => {
    expect(
      shapeColor(polyline("wire", { energized: true }), false, colors),
    ).toBe(colors.wireEnergized);
    expect(shapeColor(polyline("symbol"), false, colors)).toBeNull();
  });

  it("lets a detached marker and the selection win over the energized colour", () => {
    expect(
      shapeColor(
        polyline("wire", { energized: true, detached: true }),
        false,
        colors,
      ),
    ).toBe(colors.detached);
    expect(
      shapeColor(polyline("wire", { energized: true }), true, colors),
    ).toBe(colors.selected);
  });
});

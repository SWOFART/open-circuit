import { describe, expect, it } from "vitest";
import type { Schematic } from "../generated/Schematic";
import { dividerSchematic } from "../store/fixtures";
import { symbols } from "../symbols";
import { buildScene } from "./scene";

// A part that stands is named on its left, a part that lies is named above it.

const R1 = "00000000-0000-4000-8000-000000000002";

const withRotation = (rotationDeg: number): Schematic => ({
  ...dividerSchematic,
  components: dividerSchematic.components.map((component) =>
    component.id === R1
      ? ({ ...component, rotationDeg } as typeof component)
      : component,
  ),
});

function nameOf(rotationDeg: number) {
  const schematic = withRotation(rotationDeg);
  const { shapes } = buildScene(schematic, symbols, {
    labels: new Map([[R1, "R1"]]),
  });
  const own = shapes.filter((shape) => shape.owner.id === R1);
  const label = own.find(
    (shape) => shape.kind === "label" && shape.text === "R1",
  );
  const xs = own.flatMap((shape) =>
    shape.kind === "polyline" ? shape.points.map((point) => point.x) : [],
  );
  const ys = own.flatMap((shape) =>
    shape.kind === "polyline" ? shape.points.map((point) => point.y) : [],
  );
  return { label: label as Extract<typeof label, { kind: "label" }>, xs, ys };
}

describe("where the designator of a part is written", () => {
  it("is above a part that lies horizontally", () => {
    for (const rotationDeg of [0, 180]) {
      const { label, ys } = nameOf(rotationDeg);
      expect(label.position.y, `${rotationDeg}`).toBeLessThan(Math.min(...ys));
    }
  });

  it("is to the left of a part that stands, clear of its drawing and level with its middle", () => {
    for (const rotationDeg of [90, 270]) {
      const { label, xs, ys } = nameOf(rotationDeg);
      const right = label.position.x + (label.halfWidth ?? 0);

      expect(right, `${rotationDeg}`).toBeLessThan(Math.min(...xs));
      expect(label.position.y, `${rotationDeg}`).toBeCloseTo(
        (Math.max(...ys) + Math.min(...ys)) / 2,
      );
    }
  });
});

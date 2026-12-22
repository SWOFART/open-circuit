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

describe("the designator of another lying part", () => {
  it.each(["push_button_no", "lamp", "contactor"] as const)(
    "of a %s stays one unit above it in every state",
    (typeId) => {
      const schematic: Schematic = {
        ...dividerSchematic,
        components: dividerSchematic.components.map((component) =>
          component.id === R1
            ? ({ ...component, typeId } as typeof component)
            : component,
        ),
      };
      const { shapes } = buildScene(schematic, symbols, {
        labels: new Map([[R1, "X1"]]),
      });
      const label = shapes.find(
        (shape) => shape.kind === "label" && shape.text === "X1",
      );
      const part = schematic.components.find((item) => item.id === R1)!;
      expect(label?.kind === "label" && label.position.y).toBe(
        part.position.y - 1,
      );
    },
  );
});

describe("the designator of an LED (issue 486)", () => {
  const schematic = (rotationDeg: number): Schematic => ({
    ...dividerSchematic,
    components: dividerSchematic.components.map((component) =>
      component.id === R1
        ? ({ ...component, typeId: "led", rotationDeg } as typeof component)
        : component,
    ),
  });

  it.each([0, 90, 180, 270])(
    "is clear of the arrows and the lit ring at %i degrees",
    (rotationDeg) => {
      for (const lit of [false, true]) {
        const { shapes } = buildScene(schematic(rotationDeg), symbols, {
          labels: new Map([[R1, "H1"]]),
          states: new Map([[R1, { kind: "led", componentId: R1, lit }]]),
        });
        const own = shapes.filter((shape) => shape.owner.id === R1);
        const label = own.find((shape) => shape.kind === "label")!;
        if (label.kind !== "label") throw new Error("no label");
        const halfWidth = label.halfWidth ?? 0.8;
        const halfHeight = label.halfHeight ?? 0.3;
        const boxes = own.flatMap((shape) => {
          if (shape.kind === "circle") {
            const { center, radius } = shape;
            return [
              [
                center.x - radius,
                center.x + radius,
                center.y - radius,
                center.y + radius,
              ],
            ];
          }
          if (shape.kind !== "polyline") return [];
          const xs = shape.points.map((point) => point.x);
          const ys = shape.points.map((point) => point.y);
          return [
            [
              Math.min(...xs),
              Math.max(...xs),
              Math.min(...ys),
              Math.max(...ys),
            ],
          ];
        });
        for (const [left, right, top, bottom] of boxes) {
          const overlaps =
            left! < label.position.x + halfWidth &&
            right! > label.position.x - halfWidth &&
            top! < label.position.y + halfHeight &&
            bottom! > label.position.y - halfHeight;
          expect(overlaps, `lit ${String(lit)}`).toBe(false);
        }
      }
    },
  );
});

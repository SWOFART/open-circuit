import { describe, expect, it } from "vitest";
import type { Schematic } from "../generated/Schematic";
import { dividerSchematic } from "../store/fixtures";
import { symbolTextPixels, symbols, type SymbolRegistry } from "../symbols";
import { drawingPage } from "./drawingPage";
import { toWorld } from "./geometry";
import { buildScene, type SceneShape } from "./scene";
import { bodyBounds } from "./transform";

// The text primitive of a symbol (issue #374): a label that moves with the part, stays upright,
// scales with the drawing, and is part of the picture only.

const R1 = "00000000-0000-4000-8000-000000000002";

const withText = (
  text = "A1",
  position = { x: 0.5, y: -1.5 },
  height?: number,
): SymbolRegistry => ({
  ...symbols,
  resistor: {
    ...symbols.resistor!,
    primitives: [
      ...symbols.resistor!.primitives,
      { kind: "text", text, position, ...(height ? { height } : {}) },
    ],
  },
});

function rotated(rotationDeg: number): Schematic {
  return {
    ...dividerSchematic,
    components: dividerSchematic.components.map((component) =>
      component.id === R1
        ? ({ ...component, rotationDeg } as typeof component)
        : component,
    ),
  };
}

const labelsOf = (shapes: readonly SceneShape[], text: string) =>
  shapes.filter(
    (shape) =>
      shape.kind === "label" && shape.text === text && shape.owner.id === R1,
  );

describe("a text primitive in a scene", () => {
  it("is one label of the part, at the position of the text turned with the part, upright", () => {
    for (const rotationDeg of [0, 90, 180, 270]) {
      const schematic = rotated(rotationDeg);
      const part = schematic.components.find((c) => c.id === R1)!;
      const { shapes } = buildScene(schematic, withText());
      const [label, ...rest] = labelsOf(shapes, "A1");

      expect(rest, `${rotationDeg}`).toEqual([]);
      expect(label).toMatchObject({
        kind: "label",
        text: "A1",
        position: toWorld({ x: 0.5, y: -1.5 }, part),
        height: 0.5,
      });
    }
  });

  it("has an extent that grows with the text and the height, and counts in the bounds", () => {
    const short = buildScene(dividerSchematic, withText("A1"));
    const long = buildScene(
      dividerSchematic,
      withText("A1234567890", undefined, 1),
    );
    const [shortLabel] = labelsOf(short.shapes, "A1") as Extract<
      SceneShape,
      { kind: "label" }
    >[];
    const [longLabel] = labelsOf(long.shapes, "A1234567890") as Extract<
      SceneShape,
      { kind: "label" }
    >[];

    expect(longLabel!.halfWidth!).toBeGreaterThan(shortLabel!.halfWidth!);
    expect(longLabel!.halfHeight).toBe(0.5);
    expect(long.bounds.minY).toBeLessThanOrEqual(short.bounds.minY);
  });

  it("is not part of the body a wire has to go around", () => {
    const part = dividerSchematic.components.find((c) => c.id === R1)!;
    const plain = bodyBounds(part, symbols);
    const labelled = bodyBounds(part, withText("far away", { x: 0, y: -9 }));

    expect(labelled).toEqual(plain);
  });

  it("is printed at its own height, in millimetres, and not at the size of the other labels", () => {
    const { shapes, bounds } = buildScene(
      dividerSchematic,
      withText("A1", undefined, 0.6),
    );
    const page = drawingPage(
      { shapes, bounds, connectionDots: [] },
      {
        title: "t",
        drawingNumber: "",
        revision: "",
        author: "",
        company: "",
        date: "",
      },
      "a4",
    );
    const mark = page.marks.find(
      (item) => item.kind === "text" && item.text === "A1",
    );

    expect(mark).toMatchObject({ kind: "text", size: 0.6 * 5 });
  });
});

describe("the size of symbol text on screen", () => {
  it("follows the drawing scale but stays readable and never grows huge", () => {
    expect(symbolTextPixels(0.3, 10)).toBe(8);
    expect(symbolTextPixels(0.3, 40)).toBe(12);
    expect(symbolTextPixels(0.3, 400)).toBe(14);
  });
});

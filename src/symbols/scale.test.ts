import { describe, expect, it } from "vitest";
import { contactorSymbol } from "./contactor";
import { pushButtonNcSymbol, pushButtonNoSymbol } from "./pushButton";
import type { SymbolPrimitive } from "./types";

// A resistor spans two grid units; the bodies of the older combined parts follow that scale
// while their pins stay where the Stage 6 contract put them.

const points = (primitives: readonly SymbolPrimitive[]) =>
  primitives.flatMap((primitive) =>
    primitive.kind === "polyline" ? primitive.points : [],
  );

describe("the contactor body", () => {
  it("keeps its pins and draws a small coil, not a box of four units", () => {
    expect(contactorSymbol.pins.map((pin) => [pin.id, pin.local])).toEqual([
      ["a1", { x: -2, y: -2 }],
      ["a2", { x: -2, y: 2 }],
      ["no_1", { x: 2, y: -2 }],
      ["no_2", { x: 2, y: 2 }],
      ["nc_1", { x: 5, y: -2 }],
      ["nc_2", { x: 5, y: 2 }],
    ]);
    const coil = points(contactorSymbol.primitives).filter(
      (point) => point.x < -1 && Math.abs(point.y) <= 0.3,
    );
    const xs = coil.map((point) => point.x);
    const ys = coil.map((point) => point.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(1.2);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(0.6);
  });

  it("draws the blades between the contact points, 1.4 units apart", () => {
    for (const state of ["picked", "released"] as const) {
      const marks = contactorSymbol.drawn!({
        kind: "contactor",
        state,
      } as never);
      const blades = marks.filter(
        (mark) =>
          mark.kind === "polyline" &&
          mark.points.length === 2 &&
          mark.points.some((point) => Math.abs(point.y) === 0.7) &&
          mark.points.every((point) => Math.abs(point.y) <= 0.7),
      );
      expect(blades, state).toHaveLength(2);
    }
  });
});

describe("the push buttons", () => {
  it.each([
    ["normally open", pushButtonNoSymbol],
    ["normally closed", pushButtonNcSymbol],
  ])(
    "%s: carry the manual-operation mark and move it down when pressed",
    (_n, symbol) => {
      const top = (pressed: boolean) =>
        Math.min(
          ...points(
            symbol.drawn!({
              kind: "pushButton",
              position: pressed ? "pressed" : "released",
              conducting: pressed,
            } as never),
          ).map((point) => point.y),
        );

      // The E stands above the bridge, and the finger presses it down.
      expect(top(false)).toBeLessThanOrEqual(-1.4);
      expect(top(true)).toBeGreaterThan(top(false));
    },
  );
});

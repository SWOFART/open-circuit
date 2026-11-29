import { describe, expect, it } from "vitest";
import { symbolRegistries } from "./index";

describe("schematic notation", () => {
  it("keeps every catalog symbol's pin names, order, and coordinates", () => {
    expect(Object.keys(symbolRegistries.gost)).toEqual(
      Object.keys(symbolRegistries.iec),
    );
    for (const [typeId, symbol] of Object.entries(symbolRegistries.iec)) {
      const variant =
        symbolRegistries.gost[typeId as keyof typeof symbolRegistries.gost];
      expect(variant?.pins, typeId).toEqual(symbol.pins);
      expect(variant?.operatingArea, typeId).toEqual(symbol.operatingArea);
    }
  });

  it("draws distinct motor symbols with a lead at every pin in both modes", () => {
    for (const typeId of [
      "pmdc_motor",
      "induction_motor_three_phase",
    ] as const) {
      const iec = symbolRegistries.iec[typeId]!;
      const gost = symbolRegistries.gost[typeId];
      expect(gost.primitives).not.toEqual(iec.primitives);
      for (const symbol of [iec, gost]) {
        for (const pin of symbol.pins) {
          expect(
            symbol.primitives.some(
              (primitive) =>
                primitive.kind === "polyline" &&
                [primitive.points[0], primitive.points.at(-1)].some(
                  (point) =>
                    point?.x === pin.local.x && point.y === pin.local.y,
                ),
            ),
            pin.id,
          ).toBe(true);
        }
      }
    }
  });
});

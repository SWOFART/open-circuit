import { describe, expect, it } from "vitest";
import catalog from "../../tests/golden/stage-1-catalog.json";
import { toWorld } from "../editor/geometry";
import type { ComponentTypeId } from "../generated/ComponentTypeId";
import { symbolFor, symbolRegistries, type LocalPoint } from "./index";

function finitePoint({ x, y }: LocalPoint): boolean {
  return Number.isFinite(x) && Number.isFinite(y);
}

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

  it.each(catalog.componentTypes)(
    "draws valid GOST geometry for $typeId",
    (entry) => {
      const typeId = entry.typeId as ComponentTypeId;
      const gost = symbolFor(typeId, symbolRegistries.gost);
      const iec = symbolFor(typeId, symbolRegistries.iec);
      expect(gost.typeId).toBe(typeId);
      expect(gost.pins.map(({ id }) => id).sort()).toEqual(
        entry.pins.map(({ id }) => id).sort(),
      );
      expect(gost.primitives.length).toBeGreaterThan(0);
      for (const primitive of gost.primitives) {
        if (primitive.kind === "circle") {
          expect(finitePoint(primitive.center)).toBe(true);
          expect(Number.isFinite(primitive.radius)).toBe(true);
          expect(primitive.radius).toBeGreaterThan(0);
        } else if (primitive.kind === "text") {
          expect(finitePoint(primitive.position)).toBe(true);
          expect(primitive.text.length).toBeGreaterThan(0);
        } else {
          expect(primitive.points.length).toBeGreaterThanOrEqual(2);
          expect(primitive.points.every(finitePoint)).toBe(true);
        }
      }
      for (const rotationDeg of [0, 90, 180, 270] as const) {
        for (const mirrored of [false, true]) {
          const transform = (point: LocalPoint) =>
            toWorld(point, {
              position: { x: 7, y: -3 },
              rotationDeg,
              mirrored,
            });
          const pins = gost.pins.map(({ local }) => transform(local));
          expect(pins).toEqual(iec.pins.map(({ local }) => transform(local)));
          expect(
            pins.every(
              ({ x, y }) => Number.isInteger(x) && Number.isInteger(y),
            ),
          ).toBe(true);
        }
      }
    },
  );

  it("keeps the GOST relay a GOST drawing when the Engine reports its state", () => {
    const gost = symbolRegistries.gost.relay_spdt;
    for (const state of ["released", "picked"] as const) {
      const marks = gost.drawn?.({ kind: "relay", state } as never);
      expect(marks).toEqual(gost.primitives);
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

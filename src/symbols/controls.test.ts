import { describe, expect, it } from "vitest";
import { symbolRegistries } from "./index";
import type { SymbolDefinition } from "./types";

// The coil and the contacts of docs/contracts/distributed-supply-and-controls.md are drawn at the
// scale of the other parts: a compact rectangle with short stubs, not a block twice as long.

function extent(symbol: SymbolDefinition): { width: number; height: number } {
  const points = symbol.primitives.flatMap((primitive) =>
    primitive.kind === "polyline"
      ? primitive.points
      : primitive.kind === "text"
        ? [] // a label is not part of the body
        : [primitive.center],
  );
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  return {
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
  };
}

const sets = [
  ["IEC", symbolRegistries.iec],
  ["GOST", symbolRegistries.gost],
] as const;

describe.each(sets)("the %s control symbols", (_name, registry) => {
  it("draw the coil as a compact rectangle between two pins four units apart", () => {
    const coil = registry.control_coil!;

    expect(coil.pins.map((pin) => [pin.id, pin.local])).toEqual([
      ["a1", { x: -2, y: 0 }],
      ["a2", { x: 2, y: 0 }],
    ]);
    expect(extent(coil)).toEqual({ width: 4, height: 1 });
  });

  it("draw every contact with its pins on the same four-unit span", () => {
    for (const type of [
      "driven_contact_no",
      "driven_contact_nc",
      "driven_contact_changeover",
    ] as const) {
      const contact = registry[type]!;
      const common = contact.pins.find((pin) => pin.id === "common");

      expect(common?.local, type).toEqual({ x: -2, y: 0 });
      for (const pin of contact.pins.filter((item) => item.id !== "common")) {
        expect(pin.local.x, `${type} ${pin.id}`).toBe(2);
        expect(Math.abs(pin.local.y), `${type} ${pin.id}`).toBeLessThanOrEqual(
          1,
        );
      }
      expect(extent(contact).width, type).toBeLessThanOrEqual(4);
    }
  });
});

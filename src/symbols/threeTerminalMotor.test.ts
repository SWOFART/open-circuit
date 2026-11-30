import { describe, expect, it } from "vitest";
import { symbolRegistries } from ".";

// The three-terminal motor (docs/contracts/three-terminal-induction-motor.md section 6): a circle
// with M above 3~, three supply terminals at the top and the PE terminal of the frame at the
// lower right, each a small open circle with its name left of its lead.

const symbol = symbolRegistries.iec.induction_motor_three_terminal!;

describe("the three-terminal motor symbol", () => {
  it("has the four pins of the catalog, supply on top and PE at the lower right", () => {
    expect(symbol.pins).toEqual([
      { id: "t1", local: { x: -2, y: -3 } },
      { id: "t2", local: { x: 0, y: -3 } },
      { id: "t3", local: { x: 2, y: -3 } },
      { id: "pe", local: { x: 2, y: 3 } },
    ]);
  });

  it("draws the letter M above 3~ and the name of every terminal", () => {
    const texts = symbol.primitives.flatMap((primitive) =>
      primitive.kind === "text" ? [primitive] : [],
    );
    expect(texts.map(({ text }) => text).sort()).toEqual(
      ["3~", "M", "PE", "T1", "T2", "T3"].sort(),
    );
    const at = (text: string) => texts.find((item) => item.text === text)!;
    expect(at("M").position.y).toBeLessThan(at("3~").position.y);
    // A name stands left of the vertical lead it names.
    for (const [name, pin] of [
      ["T1", "t1"],
      ["T2", "t2"],
      ["T3", "t3"],
      ["PE", "pe"],
    ] as const) {
      const local = symbol.pins.find(({ id }) => id === pin)!.local;
      expect(at(name).position.x).toBeLessThan(local.x);
    }
  });

  it("marks every terminal with a small open circle on the pin and leads from it", () => {
    for (const pin of symbol.pins) {
      expect(
        symbol.primitives.some(
          (primitive) =>
            primitive.kind === "circle" &&
            primitive.center.x === pin.local.x &&
            primitive.center.y === pin.local.y &&
            primitive.radius < 0.3,
        ),
        pin.id,
      ).toBe(true);
      expect(
        symbol.primitives.some(
          (primitive) =>
            primitive.kind === "polyline" &&
            primitive.points[0]!.x === pin.local.x &&
            Math.abs(primitive.points[0]!.y - pin.local.y) < 0.2,
        ),
        pin.id,
      ).toBe(true);
    }
  });

  it("keeps the six-terminal motor's own symbol and shares this drawing in GOST mode", () => {
    expect(symbolRegistries.iec.induction_motor_three_phase!.pins).toHaveLength(
      6,
    );
    expect(symbolRegistries.gost.induction_motor_three_terminal).toBe(symbol);
  });
});

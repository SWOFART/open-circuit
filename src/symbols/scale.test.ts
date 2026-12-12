import { describe, expect, it } from "vitest";
import { contactorSymbol } from "./contactor";
import { pushButtonNcSymbol, pushButtonNoSymbol } from "./pushButton";
import { switchSpstSymbol } from "./switch";
import { symbolRegistries } from "./index";
import type { SymbolDefinition, SymbolPrimitive } from "./types";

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

  it("draws the blades between the contact points, 0.7 units apart", () => {
    for (const state of ["picked", "released"] as const) {
      const marks = contactorSymbol.drawn!({
        kind: "contactor",
        state,
      } as never);
      const blades = marks.filter(
        (mark) =>
          mark.kind === "polyline" &&
          mark.points.length === 2 &&
          mark.points.some((point) => Math.abs(point.y) === 0.35) &&
          mark.points.every((point) => Math.abs(point.y) <= 0.35),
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
    "%s: carry the manual-operation mark and move it towards the blade when pressed",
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

      // The E stands above the blade, and the finger presses it towards the blade.
      expect(top(false)).toBeLessThanOrEqual(-0.9);
      expect(top(true)).toBeGreaterThan(top(false));
    },
  );
});

describe("the manual-operation link", () => {
  const verticalDashes = (marks: readonly SymbolPrimitive[]) =>
    marks.filter(
      (mark) =>
        mark.kind === "polyline" &&
        mark.points.length === 2 &&
        mark.points[0]!.x === mark.points[1]!.x &&
        Math.abs(mark.points[1]!.y - mark.points[0]!.y) <= 0.11,
    );

  it("is a run of dashes on a push button and on a latching switch", () => {
    for (const symbol of [pushButtonNoSymbol, pushButtonNcSymbol]) {
      expect(verticalDashes(symbol.primitives).length).toBeGreaterThanOrEqual(
        3,
      );
    }
    for (const state of ["open", "closed"] as const) {
      const marks = switchSpstSymbol.drawn!({
        kind: "switch",
        position: state,
      } as never);
      expect(verticalDashes(marks).length, state).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("the driven contacts", () => {
  it("are drawn without a pivot circle, as in the reference pictures", () => {
    for (const set of [symbolRegistries.iec, symbolRegistries.gost]) {
      for (const type of [
        "driven_contact_no",
        "driven_contact_nc",
        "driven_contact_changeover",
      ] as const) {
        const marks = set[type]!.drawn!({
          kind: "relay",
          state: "picked",
        } as never);
        expect(
          marks.some((mark) => mark.kind === "circle"),
          type,
        ).toBe(false);
      }
    }
  });
});

describe("the scale rule", () => {
  // The AC voltmeter and ammeter keep their older drawings of four units; every other part with
  // two terminals spans at most two units, the measure of a resistor (docs/symbols/symbol-table.md).
  const OLDER_DRAWINGS = new Set(["ac_voltmeter", "ac_ammeter"]);

  it("holds for every symbol with two terminals but the listed older drawings", () => {
    const wide: string[] = [];
    for (const [name, set] of Object.entries(symbolRegistries)) {
      for (const [typeId, symbol] of Object.entries(
        set as Record<string, SymbolDefinition>,
      )) {
        if (symbol.pins.length !== 2 || OLDER_DRAWINGS.has(typeId)) {
          continue;
        }
        const [first, second] = symbol.pins;
        const span = Math.hypot(
          first!.local.x - second!.local.x,
          first!.local.y - second!.local.y,
        );
        if (span > 2) {
          wide.push(`${name}/${typeId}: ${span}`);
        }
      }
    }
    expect(wide).toEqual([]);
  });

  it("lists only the parts that do exceed it", () => {
    for (const typeId of OLDER_DRAWINGS) {
      const symbol = (symbolRegistries.iec as Record<string, SymbolDefinition>)[
        typeId
      ]!;
      const [first, second] = symbol.pins;
      expect(
        Math.hypot(
          first!.local.x - second!.local.x,
          first!.local.y - second!.local.y,
        ),
        typeId,
      ).toBeGreaterThan(2);
    }
  });
});

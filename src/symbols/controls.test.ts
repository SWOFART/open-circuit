import { describe, expect, it } from "vitest";
import { symbolRegistries } from "./index";
import type { LocalPoint, SymbolDefinition, SymbolPrimitive } from "./types";

// The coil and the contacts of docs/contracts/distributed-supply-and-controls.md are drawn at the
// scale of the other parts (a resistor spans two grid units) and stand upright like the IEC
// tables: terminals at the top and the bottom.

const strokes = (primitives: readonly SymbolPrimitive[]) =>
  primitives.flatMap((primitive) =>
    primitive.kind === "polyline" ? primitive.points : [],
  );

function extent(symbol: SymbolDefinition): { width: number; height: number } {
  const points = strokes(symbol.primitives);
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  return {
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
  };
}

const texts = (primitives: readonly SymbolPrimitive[]) =>
  primitives.flatMap((primitive) =>
    primitive.kind === "text" ? [primitive] : [],
  );

const pinAt = (symbol: SymbolDefinition, id: string): LocalPoint =>
  symbol.pins.find((pin) => pin.id === id)!.local;

const sets = [
  ["IEC", symbolRegistries.iec],
  ["GOST", symbolRegistries.gost],
] as const;

const CONTACTS = [
  "driven_contact_no",
  "driven_contact_nc",
  "driven_contact_changeover",
] as const;

describe.each(sets)("the %s control symbols", (_name, registry) => {
  it("draw the coil as a small landscape rectangle on an upright lead, two units between its pins", () => {
    const coil = registry.control_coil!;

    expect(coil.pins.map((pin) => [pin.id, pin.local])).toEqual([
      ["a1", { x: 0, y: -1 }],
      ["a2", { x: 0, y: 1 }],
    ]);
    expect(extent(coil)).toEqual({ width: 1.2, height: 2 });
  });

  it("put the pins of every contact at the top and the bottom, within the scale of a resistor", () => {
    for (const type of CONTACTS) {
      const contact = registry[type]!;

      expect(pinAt(contact, "common"), type).toEqual({ x: 0, y: 1 });
      for (const pin of contact.pins.filter((item) => item.id !== "common")) {
        expect(pin.local.y, `${type} ${pin.id}`).toBe(-1);
      }
      const { width, height } = extent(contact);
      expect(height, type).toBeLessThanOrEqual(2);
      expect(width, type).toBeLessThanOrEqual(type === CONTACTS[2] ? 2 : 1);
    }
    expect(pinAt(registry.driven_contact_no!, "normally_open")).toEqual({
      x: 0,
      y: -1,
    });
    expect(pinAt(registry.driven_contact_nc!, "normally_closed")).toEqual({
      x: 0,
      y: -1,
    });
    expect(
      pinAt(registry.driven_contact_changeover!, "normally_closed"),
    ).toEqual({ x: -1, y: -1 });
    expect(pinAt(registry.driven_contact_changeover!, "normally_open")).toEqual(
      { x: 1, y: -1 },
    );
  });
});

describe.each(sets)(
  "the terminal names of the %s control symbols",
  (_name, registry) => {
    it("name the coil A1 and A2, each beside its own lead", () => {
      const coil = registry.control_coil!;
      const byText = new Map(
        texts(coil.primitives).map((text) => [text.text, text.position]),
      );

      expect([...byText.keys()].sort()).toEqual(["A1", "A2"]);
      for (const [name, pinId] of [
        ["A1", "a1"],
        ["A2", "a2"],
      ] as const) {
        const pin = pinAt(coil, pinId);
        const label = byText.get(name)!;
        expect(Math.abs(label.x - pin.x), name).toBeLessThanOrEqual(0.5);
        expect(Math.abs(label.y - pin.y), name).toBeLessThanOrEqual(0.3);
      }
    });

    it("number the contacts 13-14, 21-22 and 11-12-14, each beside its own pin", () => {
      const expected = {
        driven_contact_no: { common: "14", normally_open: "13" },
        driven_contact_nc: { common: "22", normally_closed: "21" },
        driven_contact_changeover: {
          common: "11",
          normally_closed: "12",
          normally_open: "14",
        },
      } as const;

      for (const type of CONTACTS) {
        const contact = registry[type]!;
        const numbers = expected[type];
        const labels = texts(contact.primitives);

        expect(labels.map((text) => text.text).sort(), type).toEqual(
          Object.values(numbers).sort(),
        );
        for (const [pinId, number] of Object.entries(numbers)) {
          const pin = pinAt(contact, pinId);
          const label = labels.find((text) => text.text === number)!.position;
          expect(
            Math.abs(label.x - pin.x),
            `${type} ${number}`,
          ).toBeLessThanOrEqual(0.5);
          expect(
            Math.abs(label.y - pin.y),
            `${type} ${number}`,
          ).toBeLessThanOrEqual(0.3);
        }
      }
    });

    it("keep the same numbers in the same places when the contact is picked", () => {
      for (const type of CONTACTS) {
        const contact = registry[type]!;
        const resting = texts(contact.primitives);
        const picked = texts(
          contact.drawn!({ kind: "relay", state: "picked" } as never),
        );

        expect(picked, type).toEqual(resting);
      }
    });
  },
);

describe.each(sets)("the blade of the %s contacts", (_name, registry) => {
  const blade = (type: (typeof CONTACTS)[number], picked: boolean) => {
    const marks = registry[type]!.drawn!({
      kind: "relay",
      state: picked ? "picked" : "released",
    } as never);
    const lines = marks.filter(
      (mark): mark is Extract<SymbolPrimitive, { kind: "polyline" }> =>
        mark.kind === "polyline",
    );
    // The blade is the two-point stroke that starts at the pivot.
    return lines.find(
      (stroke) =>
        stroke.points.length === 2 &&
        stroke.points[0]!.x === 0 &&
        stroke.points[0]!.y === 0.35,
    )!.points[1]!;
  };

  it("closes on the make contact when picked and stands open when released", () => {
    expect(blade("driven_contact_no", true)).toEqual({ x: 0, y: -0.35 });
    expect(blade("driven_contact_no", false)).not.toEqual({ x: 0, y: -0.35 });
  });

  it("rests against the hook of the break contact and swings away when picked", () => {
    expect(blade("driven_contact_nc", false)).toEqual({ x: -0.25, y: -0.35 });
    expect(blade("driven_contact_nc", true)).not.toEqual({
      x: -0.25,
      y: -0.35,
    });
  });

  it("moves from the break stem to the make stem in a changeover", () => {
    expect(blade("driven_contact_changeover", false)).toEqual({
      x: -0.75,
      y: -0.35,
    });
    expect(blade("driven_contact_changeover", true)).toEqual({
      x: 0.75,
      y: -0.35,
    });
  });
});

describe.each(sets)(
  "the energized coil of the %s control symbols",
  (_name, registry) => {
    it("shows a second box inside when it is picked up, and keeps its texts", () => {
      const coil = registry.control_coil!;
      const resting = coil.drawn!({
        kind: "relay",
        state: "released",
      } as never);
      const picked = coil.drawn!({ kind: "relay", state: "picked" } as never);

      expect(picked.length).toBe(resting.length + 1);
      expect(texts(picked)).toEqual(texts(resting));
      // Nothing without a state: the coil is drawn at rest.
      expect(coil.drawn!(undefined)).toEqual(resting);
    });
  },
);

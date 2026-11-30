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

const texts = (symbol: SymbolDefinition) =>
  symbol.primitives.flatMap((primitive) =>
    primitive.kind === "text" ? [primitive] : [],
  );

describe.each(sets)(
  "the terminal names of the %s control symbols",
  (_name, registry) => {
    it("name the coil A1 and A2, each beside its own stub", () => {
      const coil = registry.control_coil!;
      const byText = new Map(
        texts(coil).map((text) => [text.text, text.position]),
      );

      expect([...byText.keys()].sort()).toEqual(["A1", "A2"]);
      for (const [name, pinId] of [
        ["A1", "a1"],
        ["A2", "a2"],
      ] as const) {
        const pin = coil.pins.find((item) => item.id === pinId)!.local;
        const label = byText.get(name)!;
        expect(Math.abs(label.x - pin.x), name).toBeLessThanOrEqual(0.6);
        expect(Math.abs(label.y - pin.y), name).toBeLessThanOrEqual(0.6);
      }
    });

    it("number the contacts 13-14, 21-22 and 11-12-14, each beside its own pin", () => {
      const expected = {
        driven_contact_no: { common: "13", normally_open: "14" },
        driven_contact_nc: { common: "21", normally_closed: "22" },
        driven_contact_changeover: {
          common: "11",
          normally_closed: "12",
          normally_open: "14",
        },
      } as const;

      for (const [type, numbers] of Object.entries(expected)) {
        const contact = registry[type as keyof typeof expected]!;
        expect(
          texts(contact)
            .map((text) => text.text)
            .sort(),
          type,
        ).toEqual(Object.values(numbers).sort());
        for (const [pinId, number] of Object.entries(numbers)) {
          const pin = contact.pins.find((item) => item.id === pinId)!.local;
          const label = texts(contact).find(
            (text) => text.text === number,
          )!.position;
          expect(
            Math.abs(label.x - pin.x),
            `${type} ${number}`,
          ).toBeLessThanOrEqual(0.6);
          expect(
            Math.abs(label.y - pin.y),
            `${type} ${number}`,
          ).toBeLessThanOrEqual(0.6);
        }
      }
    });

    it("keep every number in the picture of the picked contact too", () => {
      const contact = registry.driven_contact_changeover!;
      const picked = contact.drawn!({
        kind: "relay",
        state: "picked",
      } as never);

      expect(picked.filter((item) => item.kind === "text")).toHaveLength(3);
    });
  },
);

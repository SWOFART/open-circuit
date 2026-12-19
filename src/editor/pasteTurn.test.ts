import { describe, expect, it } from "vitest";
import schematicFixture from "../../tests/golden/stage-1-divider.schematic.json";
import type { Schematic } from "../generated/Schematic";
import { symbols } from "../symbols";
import {
  clipboardBounds,
  pasteAnchor,
  type ClipboardSchematic,
} from "./clipboard";
import type { PastePlacement } from "./interaction";
import { turnPastePlacement } from "./pasteTurn";

// A paste being placed is turned as a selection of the same objects is (stage 16 contract,
// section 5), and the preview keeps its top-left corner where it was.

const schematic = schematicFixture as Schematic;
const [, R1, R2] = schematic.components;

function placementOf(copy: ClipboardSchematic): PastePlacement {
  const bounds = clipboardBounds(copy, symbols)!;
  return {
    schematic: copy,
    anchor: pasteAnchor(bounds),
    delta: { x: 2, y: 2 },
  };
}

const empty: ClipboardSchematic = {
  components: [],
  wires: [],
  junctions: [],
  referenceMarkers: [],
  rails: [],
  notes: [],
};
const two: ClipboardSchematic = {
  ...empty,
  components: structuredClone([R1!, R2!]),
};

const cornerOf = (placement: PastePlacement) => ({
  x: placement.anchor.x + placement.delta.x,
  y: placement.anchor.y + placement.delta.y,
});

describe("turning a paste that is being placed", () => {
  it("keeps the anchor and the move whole, so the copy stays on the grid", () => {
    const whole = (value: number) => Number.isInteger(value);
    let fractional = 0;
    for (const typeId of Object.keys(symbols)) {
      const copy: ClipboardSchematic = {
        ...empty,
        components: [
          {
            typeId,
            id: "00000000-0000-4000-8000-0000000000f1",
            position: { x: 3, y: 4 },
            rotationDeg: 0,
            parameters: {},
          } as unknown as ClipboardSchematic["components"][number],
        ],
      };
      let placement: PastePlacement | null;
      try {
        placement = placementOf(copy);
        const bounds = clipboardBounds(copy, symbols)!;
        if (!whole(bounds.minX) || !whole(bounds.minY)) fractional += 1;
      } catch {
        continue; // a type whose parameters this bare spec does not carry
      }
      for (const turn of ["quarter", "half", "mirror"] as const) {
        const turned = turnPastePlacement(placement, turn, symbols);
        if (turned === null) continue;
        for (const point of [turned.anchor, turned.delta]) {
          expect(whole(point.x) && whole(point.y), `${typeId} ${turn}`).toBe(
            true,
          );
        }
      }
    }
    // The test is only meaningful if some symbol has bounds off the grid.
    expect(fractional).toBeGreaterThan(0);
  });

  it("turns a copy of several parts about its own bounds, like a selection of them", () => {
    const placement = placementOf(two);

    const half = turnPastePlacement(placement, "half", symbols)!;

    expect(half.schematic.components.map((part) => part.rotationDeg)).toEqual(
      two.components.map((part) => (part.rotationDeg + 180) % 360),
    );
    // The same bounds, turned in place: the corner of the copy is where it was.
    expect(half.anchor).toEqual(placement.anchor);
  });

  it("keeps the preview where its top-left corner was, whatever the turn does to the bounds", () => {
    const placement = placementOf(two);

    for (const turn of ["quarter", "half", "mirror"] as const) {
      const turned = turnPastePlacement(placement, turn, symbols)!;
      expect(cornerOf(turned), turn).toEqual(cornerOf(placement));
    }
  });

  it("mirrors the copy: a part gets the mirror flag, and mirroring again undoes it", () => {
    const lone = placementOf({ ...empty, components: structuredClone([R1!]) });

    const once = turnPastePlacement(lone, "mirror", symbols)!;
    const twice = turnPastePlacement(once, "mirror", symbols)!;

    expect(once.schematic.components[0]).toHaveProperty("mirrored", true);
    // An unmirrored part has no field once it is pasted: the store drops a false one.
    expect(twice.schematic.components[0]).not.toHaveProperty("mirrored", true);
    expect(twice.schematic.components[0]!.position).toEqual(
      lone.schematic.components[0]!.position,
    );
  });

  it("turns a lone part a quarter about its own origin", () => {
    const lone = placementOf({ ...empty, components: structuredClone([R1!]) });

    const turned = turnPastePlacement(lone, "quarter", symbols)!;

    expect(turned.schematic.components[0]!.position).toEqual(
      lone.schematic.components[0]!.position,
    );
    expect(turned.schematic.components[0]!.rotationDeg).toBe(
      (lone.schematic.components[0]!.rotationDeg + 90) % 360,
    );
  });

  it("refuses a quarter turn of a copy that holds a rail, and a turn of an empty copy", () => {
    const rail = {
      id: "00000000-0000-4000-8000-0000000000b1",
      name: "L",
      start: { x: 0, y: 0 },
      end: { x: 0, y: 4 },
    };

    expect(
      turnPastePlacement(
        placementOf({ ...empty, rails: [rail] }),
        "quarter",
        symbols,
      ),
    ).toBeNull();
    expect(
      turnPastePlacement(
        placementOf({ ...empty, rails: [rail] }),
        "half",
        symbols,
      ),
    ).not.toBeNull();
    expect(
      turnPastePlacement(
        { schematic: empty, anchor: { x: 0, y: 0 }, delta: { x: 0, y: 0 } },
        "half",
        symbols,
      ),
    ).toBeNull();
  });

  it("changes nothing in the copy it was given", () => {
    const placement = placementOf(two);
    const before = structuredClone(placement);

    turnPastePlacement(placement, "mirror", symbols);

    expect(placement).toEqual(before);
  });
});

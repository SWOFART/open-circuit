import { describe, expect, it } from "vitest";
import schematicFixture from "../../tests/golden/stage-1-divider.schematic.json";
import type { ResultLayout } from "../generated/ResultLayout";
import type { Schematic } from "../generated/Schematic";
import type { StableId } from "../generated/StableId";
import { symbols } from "../symbols";
import { buildScene } from "./scene";
import { ENERGIZED_POTENTIAL_VOLTS, energizedWireIds } from "./wireEnergy";

const live = "00000000-0000-4000-8000-0000000000a1" as StableId;
const behindOpenContact = "00000000-0000-4000-8000-0000000000a2" as StableId;
const edge = "00000000-0000-4000-8000-0000000000a3" as StableId;
const resistor = "00000000-0000-4000-8000-0000000000a4" as StableId;

function slot(componentId: StableId, offset: number, quantity: string) {
  return {
    key: `${componentId}/potential`,
    componentId,
    quantity,
    unit: "volt",
    signConvention: "unsigned",
    offset,
  } as ResultLayout["slots"][number];
}

const layout: ResultLayout = {
  layoutVersion: 1,
  valueCount: 4,
  slots: [
    slot(resistor, 0, "voltage"),
    slot(live, 1, "rmsPotential"),
    slot(behindOpenContact, 2, "rmsPotential"),
    slot(edge, 3, "rmsPotential"),
  ],
};

describe("energizedWireIds", () => {
  it("lists the wires whose reported potential is above the threshold", () => {
    const ids = energizedWireIds(layout, [
      230,
      230,
      0,
      ENERGIZED_POTENTIAL_VOLTS,
    ]);
    expect([...ids]).toEqual([live]);
  });

  it("ignores slots that are not wire potentials and shows a lower potential as off", () => {
    expect(energizedWireIds(layout, [5, 0.1, 0.4999, 0]).size).toBe(0);
  });

  it("is empty for a layout without wire slots", () => {
    expect(
      energizedWireIds({ ...layout, slots: [], valueCount: 0 }, []).size,
    ).toBe(0);
  });
});

describe("the scene of energized wires", () => {
  const base = schematicFixture as Schematic;
  const wire = base.wires[0];

  it("marks only the wires it is told are energized", () => {
    if (!wire) throw new Error("the fixture has no wire");
    const marked = buildScene(base, symbols, {
      energizedWires: new Set([wire.id]),
    }).shapes.filter(
      (shape) =>
        shape.kind === "polyline" && shape.role === "wire" && shape.energized,
    );
    expect(marked.map((shape) => shape.owner.id)).toEqual([wire.id]);

    const none = buildScene(base, symbols).shapes.filter(
      (shape) => shape.kind === "polyline" && shape.energized,
    );
    expect(none).toEqual([]);
  });
});

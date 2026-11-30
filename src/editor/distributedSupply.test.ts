import { expect, it } from "vitest";
import type { ComponentSpec } from "../generated/ComponentSpec";
import { SchematicDocumentStore } from "../store/document";
import { blankSchematic } from "../store/projectWorkflow";
import { symbols } from "../symbols";
import { resolvePinPositions } from "./geometry";

const source: ComponentSpec = {
  id: "00000000-0000-4000-8000-000000000352",
  typeId: "three_phase_source_star",
  position: { x: 0, y: 0 },
  rotationDeg: 0,
  parameters: {
    phaseVoltageRmsVolts: 230,
    frequencyHz: 50,
    phaseOffsetDegrees: 0,
    internalResistanceOhms: 1,
    reversedSequence: 0,
  },
};

it("round-trips compact pin positions and undoes an independent terminal edit", () => {
  const store = new SchematicDocumentStore({
    ...blankSchematic,
    components: [source],
  });
  const current = () => store.getState().schematic.components[0]!;
  const compact = resolvePinPositions(source, symbols);
  const pins = Object.fromEntries(
    compact.map((pin) => [pin.pinId, pin.position]),
  );
  const terminals = { l1: pins.l1!, l2: pins.l2!, l3: pins.l3!, n: pins.n! };

  store.setSourceTerminals(source.id, terminals);
  expect(resolvePinPositions(current(), symbols)).toEqual(compact);
  store.setSourceTerminals(source.id, { ...terminals, l1: { x: 17, y: 2 } });
  expect(resolvePinPositions(current(), symbols)).toContainEqual({
    ...compact.find((pin) => pin.pinId === "l1"),
    position: { x: 17, y: 2 },
  });
  expect(() => store.setSourceTerminals(source.id, undefined)).toThrow();
  expect(store.undo()).toBe(true);
  expect(resolvePinPositions(current(), symbols)).toEqual(compact);
  store.setSourceTerminals(source.id, undefined);
  expect(current()).toEqual(source);
});

it("rolls back terminal placement when a rail in the same edit is refused", () => {
  const store = new SchematicDocumentStore({
    ...blankSchematic,
    components: [source],
  });
  const before = store.getState().schematic;
  expect(() =>
    store.transact(() => {
      store.setSourceTerminals(source.id, {
        l1: { x: 1, y: 0 },
        l2: { x: 2, y: 0 },
        l3: { x: 3, y: 0 },
        n: { x: 4, y: 0 },
      });
      store.addRail({ name: "L1", x: 1, top: 0, bottom: 4 });
      store.addRail({ name: "L1", x: 2, top: 0, bottom: 4 });
    }),
  ).toThrow();
  expect(store.getState().schematic).toEqual(before);
  expect(store.undo()).toBe(false);
});

import { describe, expect, it } from "vitest";
import catalogFixture from "../../tests/golden/stage-1-catalog.json";
import type { ComponentCatalog } from "../generated/ComponentCatalog";
import type { ComponentSpec } from "../generated/ComponentSpec";
import type { StableId } from "../generated/StableId";
import { resolvePinPositions, placeComponent } from "../editor/geometry";
import {
  isParked,
  objectsInParkingRegion,
  placedTerminals,
} from "../editor/supplyTerminals";
import { symbols } from "../symbols";
import { SchematicDocumentStore } from "./document";
import { blankSchematic } from "./projectWorkflow";

const catalog = catalogFixture as ComponentCatalog;

const sources = (store: SchematicDocumentStore) =>
  store
    .getState()
    .schematic.components.filter((part) =>
      part.typeId.startsWith("three_phase_source_"),
    ) as Extract<ComponentSpec, { typeId: "three_phase_source_star" }>[];

const terminalsOf = (store: SchematicDocumentStore) =>
  sources(store)[0]!.distributedTerminals!;

describe("separate supply terminals", () => {
  it("creates a distributed star source for the first terminal, the others parked and distinct", () => {
    const store = new SchematicDocumentStore(blankSchematic);
    store.placeSupplyTerminal("l1", { x: 4, y: 2 }, catalog);

    expect(sources(store)).toHaveLength(1);
    const terminals = terminalsOf(store);
    expect(terminals.l1).toEqual({ x: 4, y: 2 });
    expect(placedTerminals(terminals)).toEqual(["l1"]);
    for (const name of ["l2", "l3", "n"] as const) {
      expect(isParked(terminals[name]!), name).toBe(true);
    }
    const keys = Object.values(terminals).map((p) => `${p!.x},${p!.y}`);
    expect(new Set(keys).size).toBe(4);
    // The Engine receives a distinct point for every pin, parked or not.
    expect(
      new Set(
        resolvePinPositions(sources(store)[0]!, symbols).map(
          ({ position }) => `${position.x},${position.y}`,
        ),
      ).size,
    ).toBe(4);
  });

  it("joins the only source, one history entry per placement, and undoes", () => {
    const store = new SchematicDocumentStore(blankSchematic);
    store.placeSupplyTerminal("l1", { x: 4, y: 2 }, catalog);
    store.placeSupplyTerminal("n", { x: 8, y: 2 }, catalog);

    expect(sources(store)).toHaveLength(1);
    expect(placedTerminals(terminalsOf(store))).toEqual(["l1", "n"]);
    expect(store.undo()).toBe(true);
    expect(placedTerminals(terminalsOf(store))).toEqual(["l1"]);
    expect(store.undo()).toBe(true);
    expect(sources(store)).toHaveLength(0);
  });

  it("refuses a placed terminal, a shared point and the parking region, leaving the document as it was", () => {
    const store = new SchematicDocumentStore(blankSchematic);
    store.placeSupplyTerminal("l1", { x: 4, y: 2 }, catalog);
    const before = store.getState().schematic;

    expect(() =>
      store.placeSupplyTerminal("l1", { x: 6, y: 2 }, catalog),
    ).toThrow("already placed");
    expect(() =>
      store.placeSupplyTerminal("l2", { x: 4, y: 2 }, catalog),
    ).toThrow("distinct");
    expect(() =>
      store.placeSupplyTerminal("l2", { x: -1_000_001, y: 0 }, catalog),
    ).toThrow("outside the sheet");
    expect(store.getState().schematic).toEqual(before);
  });

  it("refuses to choose among several sources, and a compact source", () => {
    const compact = (id: string): ComponentSpec => ({
      id: id as StableId,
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
    });
    const one = new SchematicDocumentStore({
      ...blankSchematic,
      components: [compact("00000000-0000-4000-8000-0000000000a1")],
    });
    expect(() =>
      one.placeSupplyTerminal("l1", { x: 4, y: 2 }, catalog),
    ).toThrow("one block");

    const two = new SchematicDocumentStore({
      ...blankSchematic,
      components: [
        compact("00000000-0000-4000-8000-0000000000a1"),
        compact("00000000-0000-4000-8000-0000000000a2"),
      ],
    });
    expect(() =>
      two.placeSupplyTerminal("l1", { x: 4, y: 2 }, catalog),
    ).toThrow("Select the supply source");
  });

  it("moves a placed terminal as one entry and refuses a point of another terminal", () => {
    const store = new SchematicDocumentStore(blankSchematic);
    const id = store.placeSupplyTerminal("l1", { x: 4, y: 2 }, catalog);
    store.placeSupplyTerminal("l2", { x: 6, y: 2 }, catalog);

    store.moveSupplyTerminal(id, "l1", { x: 5, y: 3 });
    expect(terminalsOf(store).l1).toEqual({ x: 5, y: 3 });
    expect(() => store.moveSupplyTerminal(id, "l1", { x: 6, y: 2 })).toThrow(
      "distinct",
    );
    expect(() => store.moveSupplyTerminal(id, "l3", { x: 9, y: 9 })).toThrow(
      "not been placed",
    );
    expect(store.undo()).toBe(true);
    expect(terminalsOf(store).l1).toEqual({ x: 4, y: 2 });
  });

  it("parks a deleted terminal, and removes the source with its name when the last one goes", () => {
    const store = new SchematicDocumentStore(blankSchematic);
    const id = store.placeSupplyTerminal("l1", { x: 4, y: 2 }, catalog, {
      designate: true,
    });
    store.placeSupplyTerminal("n", { x: 8, y: 2 }, catalog);

    store.removeSupplyTerminal(id, "n");
    expect(placedTerminals(terminalsOf(store))).toEqual(["l1"]);
    expect(
      new Set(Object.values(terminalsOf(store)).map((p) => `${p!.x},${p!.y}`))
        .size,
    ).toBe(4);

    store.removeSupplyTerminal(id, "l1");
    expect(sources(store)).toHaveLength(0);
    expect(store.getState().schematic.documentation.designators).toHaveLength(
      0,
    );
    // One undo restores the source with its name and its last terminal.
    expect(store.undo()).toBe(true);
    expect(placedTerminals(terminalsOf(store))).toEqual(["l1"]);
    expect(store.getState().schematic.documentation.designators).toHaveLength(
      1,
    );
  });

  it("keeps a parked terminal parked when the source is moved or turned", () => {
    const store = new SchematicDocumentStore(blankSchematic);
    store.placeSupplyTerminal("l1", { x: 4, y: 2 }, catalog);
    const source = sources(store)[0]!;
    const turned = placeComponent(source, {
      position: { x: 10, y: 5 },
      rotationDeg: 90,
      mirrored: undefined,
    }) as typeof source;

    expect(isParked(turned.distributedTerminals!.l2!)).toBe(true);
    expect(turned.distributedTerminals!.l2).toEqual(
      source.distributedTerminals!.l2,
    );
    expect(isParked(turned.distributedTerminals!.l1)).toBe(false);
  });

  it("refuses any other part, wire point, marker or rail in the parking region", () => {
    const store = new SchematicDocumentStore(blankSchematic);
    expect(() =>
      store.addComponent(
        {
          typeId: "resistor",
          position: { x: -1_000_005, y: 0 },
          rotationDeg: 0,
          parameters: { resistanceOhms: 100 },
        } as never,
        catalog,
      ),
    ).toThrow("outside the sheet");
    expect(objectsInParkingRegion(store.getState().schematic)).toBe(0);
  });

  it("gives a pasted or duplicated source parked terminals of its own", () => {
    const store = new SchematicDocumentStore(blankSchematic);
    store.placeSupplyTerminal("l1", { x: 4, y: 2 }, catalog);
    const original = sources(store)[0]!;
    store.pasteClipboard(
      { ...blankSchematic, components: [original], notes: [] } as never,
      { x: 20, y: 0 },
      catalog,
    );
    store.pasteClipboard(
      { ...blankSchematic, components: [original], notes: [] } as never,
      { x: 40, y: 0 },
      catalog,
    );

    const all = sources(store);
    expect(all).toHaveLength(3);
    const points = all.flatMap((part) =>
      Object.values(part.distributedTerminals!).map((p) => `${p!.x},${p!.y}`),
    );
    expect(new Set(points).size).toBe(points.length);
    // Each copy parks its own L2, L3 and N and places only its L1.
    for (const part of all) {
      expect(placedTerminals(part.distributedTerminals!)).toEqual(["l1"]);
    }
  });

  it("uses the given source, refuses N on a delta source, and refuses a wrong source id", () => {
    const delta = {
      id: "00000000-0000-4000-8000-0000000000d1" as StableId,
      typeId: "three_phase_source_delta",
      position: { x: 0, y: 0 },
      rotationDeg: 0,
      parameters: {
        lineVoltageRmsVolts: 400,
        frequencyHz: 50,
        phaseOffsetDegrees: 0,
        internalResistanceOhms: 1,
        reversedSequence: 0,
      },
      distributedTerminals: {
        l1: { x: -1_000_000, y: 0 },
        l2: { x: -1_000_001, y: 0 },
        l3: { x: -1_000_002, y: 0 },
      },
    } as unknown as ComponentSpec & { id: StableId };
    const store = new SchematicDocumentStore({
      ...blankSchematic,
      components: [delta],
    });
    expect(() =>
      store.placeSupplyTerminal("n", { x: 4, y: 2 }, catalog, {
        sourceId: delta.id,
      }),
    ).toThrow("no N");
    expect(() =>
      store.placeSupplyTerminal("l1", { x: 4, y: 2 }, catalog, {
        sourceId: "00000000-0000-4000-8000-0000000000ff" as StableId,
      }),
    ).toThrow("Choose a three-phase source");
    expect(
      store.placeSupplyTerminal("l1", { x: 4, y: 2 }, catalog, {
        sourceId: delta.id,
      }),
    ).toBe(delta.id);
    expect(placedTerminals(terminalsOf(store) as never)).toEqual(["l1"]);
  });

  it("moves the wires that end on a terminal with it, and refuses the parking region", () => {
    const store = new SchematicDocumentStore(blankSchematic);
    const id = store.placeSupplyTerminal("l1", { x: 4, y: 2 }, catalog);
    const wire = store.addWire({
      points: [
        { x: 4, y: 2 },
        { x: 4, y: 8 },
      ],
    });

    expect(() =>
      store.moveSupplyTerminal(id, "l1", { x: -1_000_009, y: 0 }),
    ).toThrow("outside the sheet");
    store.moveSupplyTerminal(id, "l1", { x: 6, y: 2 }, [
      {
        id: wire,
        points: [
          { x: 6, y: 2 },
          { x: 6, y: 8 },
        ],
      },
    ]);
    const moved = store
      .getState()
      .schematic.wires.find((item) => item.id === wire)!;
    expect(moved.points[0]).toEqual({ x: 6, y: 2 });
    // The terminal and its wire are one history entry.
    expect(store.undo()).toBe(true);
    expect(
      store.getState().schematic.wires.find((item) => item.id === wire)!
        .points[0],
    ).toEqual({ x: 4, y: 2 });
    expect(terminalsOf(store).l1).toEqual({ x: 4, y: 2 });
    expect(store.redo()).toBe(true);
    expect(terminalsOf(store).l1).toEqual({ x: 6, y: 2 });
  });

  it("refuses a wire point, junction, marker or rail in the parking region", () => {
    const store = new SchematicDocumentStore(blankSchematic);
    const far = { x: -1_000_003, y: 1 };
    expect(() => store.addWire({ points: [far, { x: 0, y: 1 }] })).toThrow(
      "outside the sheet",
    );
    expect(() => store.addJunction(far)).toThrow("outside the sheet");
    expect(() => store.addReferenceMarker(far)).toThrow("outside the sheet");
    expect(() =>
      store.addRail({ name: "L1", x: far.x, top: 0, bottom: 4 }),
    ).toThrow("outside the sheet");
    expect(objectsInParkingRegion(store.getState().schematic)).toBe(0);
  });

  it("opens a document that already has parked terminals, and edits it", () => {
    const first = new SchematicDocumentStore(blankSchematic);
    first.placeSupplyTerminal("l1", { x: 4, y: 2 }, catalog);
    const saved = first.getState().schematic;

    const reopened = new SchematicDocumentStore(saved);
    reopened.placeSupplyTerminal("l2", { x: 6, y: 2 }, catalog);
    expect(placedTerminals(terminalsOf(reopened))).toEqual(["l1", "l2"]);
    expect(reopened.undo()).toBe(true);
    expect(reopened.redo()).toBe(true);
    expect(placedTerminals(terminalsOf(reopened))).toEqual(["l1", "l2"]);
  });

  it("removes the strip label on a deleted terminal's pin with it, as one entry, and keeps the others", () => {
    const store = new SchematicDocumentStore(blankSchematic);
    const id = store.placeSupplyTerminal("l1", { x: 4, y: 2 }, catalog);
    store.placeSupplyTerminal("l2", { x: 6, y: 2 }, catalog);
    const onL2 = store.addTerminal({ x: 6, y: 2 }, "X1", "2");
    const onL1 = store.addTerminal({ x: 4, y: 2 }, "X1", "1");
    const labels = () =>
      store.getState().schematic.documentation.terminals.map((t) => t.id);

    store.removeSupplyTerminal(id, "l2");
    expect(labels()).toEqual([onL1]);
    expect(store.undo()).toBe(true);
    expect(labels()).toEqual([onL2, onL1]);
    expect(terminalsOf(store).l2).toEqual({ x: 6, y: 2 });
  });

  it("keeps parked points of different sources distinct when the panel sets terminals", () => {
    const store = new SchematicDocumentStore(blankSchematic);
    const id = store.placeSupplyTerminal("l1", { x: 4, y: 2 }, catalog);
    store.pasteClipboard(
      {
        ...blankSchematic,
        components: [sources(store)[0]!],
        notes: [],
      } as never,
      { x: 20, y: 0 },
      catalog,
    );
    const mine = sources(store).find((part) => part.id === id)!;
    store.setSourceTerminals(id, {
      ...mine.distributedTerminals!,
      l2: { x: -1_000_000, y: 0 },
    });

    const points = sources(store).flatMap((part) =>
      Object.values(part.distributedTerminals!).map((p) => `${p!.x},${p!.y}`),
    );
    expect(new Set(points).size).toBe(points.length);
  });
});

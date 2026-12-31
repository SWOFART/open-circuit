import { describe, expect, it } from "vitest";
import catalogFixture from "../../tests/golden/stage-1-catalog.json";
import losslessLc from "../../tests/golden/stage-3-lossless-lc.schematic.json";
import rcCharge from "../../tests/golden/stage-3-rc-charge.schematic.json";
import { commandForIntent } from "../editor/commands";
import { resolvePinPositions } from "../editor/geometry";
import { isDrivenContact } from "../editor/linkedControls";
import type { ComponentCatalog } from "../generated/ComponentCatalog";
import type { ComponentTypeId } from "../generated/ComponentTypeId";
import type { Schematic } from "../generated/Schematic";
import { SchematicDocumentStore } from "../store/document";
import { dividerSchematic } from "../store/fixtures";
import { symbols } from "../symbols";
import {
  applyEditorCommand,
  defaultParameters,
  liveParameterUpdate,
} from "./editorCommands";

const catalog = catalogFixture as ComponentCatalog;
const R1 = "00000000-0000-4000-8000-000000000002";
const MIDDLE_WIRE = "00000000-0000-4000-8000-000000000005";
const NEW_ID = "00000000-0000-4000-8000-0000000000c1";

function createStore(): SchematicDocumentStore {
  return new SchematicDocumentStore(dividerSchematic, () => NEW_ID);
}

describe("catalog defaults", () => {
  it.each(catalog.componentTypes)(
    "gives a new $typeId every required catalog parameter at its default",
    (entry) => {
      expect(defaultParameters(catalog, entry.typeId)).toEqual(
        Object.fromEntries(
          entry.parameters
            .filter((parameter) => !parameter.optional)
            .map((parameter) => [parameter.id, parameter.defaultValue]),
        ),
      );
    },
  );

  it("leaves optional parameters, such as initial conditions, unset", () => {
    expect(defaultParameters(catalog, "capacitor")).toEqual({
      capacitanceFarads: 1e-5,
    });
    expect(defaultParameters(catalog, "inductor")).toEqual({
      inductanceHenries: 0.1,
    });
  });

  it("refuses a type that is not in the catalog", () => {
    expect(() =>
      defaultParameters(catalog, "thermocouple" as ComponentTypeId),
    ).toThrow();
  });
});

describe("applying canvas commands to the document", () => {
  it.each(catalog.componentTypes.filter((entry) => symbols[entry.typeId]))(
    "places a $typeId the store accepts, with pins on the grid",
    (entry) => {
      const binding = isDrivenContact(entry.typeId)
        ? { driverCoilId: "00000000-0000-4000-8000-0000000000c0" }
        : {};
      const store = binding.driverCoilId
        ? new SchematicDocumentStore(
            {
              ...dividerSchematic,
              components: [
                ...dividerSchematic.components,
                {
                  id: binding.driverCoilId,
                  typeId: "control_coil",
                  position: { x: 30, y: 0 },
                  rotationDeg: 0,
                  parameters: {
                    coilResistanceOhms: 100,
                    coilInductanceHenries: 0.01,
                    pickupCurrentAmps: 0.04,
                    dropoutCurrentAmps: 0.02,
                  },
                },
              ],
            },
            () => NEW_ID,
          )
        : createStore();

      applyEditorCommand(
        store,
        {
          kind: "placeComponent",
          typeId: entry.typeId,
          ...binding,
          position: { x: 20, y: -6 },
          rotationDeg: 90,
        },
        catalog,
      );

      const placed = store
        .getState()
        .schematic.components.find((item) => item.id === NEW_ID);
      expect(placed).toMatchObject({
        id: NEW_ID,
        typeId: entry.typeId,
        ...binding,
        position: { x: 20, y: -6 },
        rotationDeg: 90,
        parameters: defaultParameters(catalog, entry.typeId),
      });
      if (!placed) throw new Error("not placed");
      // Catalog-to-symbol compatibility: the placed type has a symbol whose
      // pins resolve to integer grid points.
      expect(
        resolvePinPositions(placed, symbols).map((pin) => pin.pinId),
      ).toEqual(entry.pins.map((pin) => pin.id));
      expect(store.getState().canUndo).toBe(true);
    },
  );

  it.each([true, false])(
    "places a part with mirrored %s, and without the field when it is not mirrored",
    (mirrored) => {
      const store = createStore();

      applyEditorCommand(
        store,
        {
          kind: "placeComponent",
          typeId: "resistor",
          position: { x: 30, y: 0 },
          rotationDeg: 0,
          ...(mirrored ? { mirrored: true } : {}),
        },
        catalog,
      );

      const placed = store
        .getState()
        .schematic.components.find((item) => item.position.x === 30);
      if (!placed) throw new Error("not placed");
      if (mirrored) {
        expect(placed).toHaveProperty("mirrored", true);
      } else {
        expect(placed).not.toHaveProperty("mirrored");
      }
    },
  );

  it("cannot place before the catalog has loaded", () => {
    const store = createStore();
    const before = store.getState().schematic;

    expect(() =>
      applyEditorCommand(
        store,
        {
          kind: "placeComponent",
          typeId: "resistor",
          position: { x: 0, y: 0 },
          rotationDeg: 0,
        },
        null,
      ),
    ).toThrow();
    expect(store.getState().schematic).toBe(before);
  });

  it("moves R1 with its wires, keeping its ID, and undoes it in one step", () => {
    const store = createStore();
    const before = store.getState().schematic;
    const command = commandForIntent(
      { kind: "move", componentId: R1, delta: { x: 0, y: 2 } },
      before,
      symbols,
    );
    if (!command) throw new Error("no command");

    applyEditorCommand(store, command, catalog);
    const after = store.getState().schematic;

    expect(after.components.find((item) => item.id === R1)?.position).toEqual({
      x: 4,
      y: 2,
    });
    expect(
      after.wires.find((wire) => wire.id === MIDDLE_WIRE)?.points[0],
    ).toEqual({ x: 5, y: 2 });
    expect(after.components.map((item) => item.id)).toEqual(
      before.components.map((item) => item.id),
    );

    applyEditorCommand(store, { kind: "undo" }, catalog);
    expect(store.getState().schematic).toEqual(before);
    applyEditorCommand(store, { kind: "redo" }, catalog);
    expect(store.getState().schematic).toEqual(after);
  });

  it("rotates R1 a quarter turn per command", () => {
    const store = createStore();

    for (const expected of [90, 180, 270, 0]) {
      const command = commandForIntent(
        { kind: "rotate", componentId: R1 },
        store.getState().schematic,
        symbols,
      );
      if (!command) throw new Error("no command");
      applyEditorCommand(store, command, catalog);

      expect(
        store.getState().schematic.components.find((item) => item.id === R1)
          ?.rotationDeg,
      ).toBe(expected);
    }
  });

  it("deletes only the component and leaves its wires as drawn", () => {
    const store = createStore();
    const wires = store.getState().schematic.wires;

    applyEditorCommand(
      store,
      { kind: "deleteComponent", componentId: R1 },
      catalog,
    );

    const after = store.getState().schematic;
    expect(after.components.map((item) => item.id)).not.toContain(R1);
    expect(after.wires).toEqual(wires);
    expect(after.referenceMarkers).toEqual(dividerSchematic.referenceMarkers);
  });
});

describe("applying drawing commands to the document", () => {
  const W1 = "00000000-0000-4000-8000-0000000001c1";
  const path = [
    { x: 5, y: 3 },
    { x: 9, y: 3 },
  ];

  function storeWithIds(...ids: string[]): SchematicDocumentStore {
    const queue = [...ids];
    return new SchematicDocumentStore(dividerSchematic, () => {
      const next = queue.shift();
      if (!next) throw new Error("out of IDs");
      return next;
    });
  }

  it("adds a wire with a fresh ID, and undoes it as one step", () => {
    const store = storeWithIds(W1);

    applyEditorCommand(store, { kind: "addWire", points: path }, catalog);

    expect(store.getState().schematic.wires.at(-1)).toEqual({
      id: W1,
      points: path,
    });
    applyEditorCommand(store, { kind: "undo" }, catalog);
    expect(store.getState().schematic.wires).toEqual(dividerSchematic.wires);
  });

  it("rejects a wire the document model refuses and changes nothing", () => {
    const store = storeWithIds(W1);
    const before = store.getState().schematic;

    expect(() =>
      applyEditorCommand(
        store,
        {
          kind: "addWire",
          points: [
            { x: 0, y: 0 },
            { x: 3, y: 4 },
          ],
        },
        catalog,
      ),
    ).toThrow();
    expect(store.getState().schematic).toBe(before);
    expect(store.getState().canUndo).toBe(false);
  });

  it("edits a wire path while keeping its ID", () => {
    const store = storeWithIds();
    const edited = [
      { x: 5, y: 0 },
      { x: 7, y: 0 },
      { x: 7, y: 2 },
    ];

    applyEditorCommand(
      store,
      { kind: "editWire", wireId: MIDDLE_WIRE, points: edited },
      catalog,
    );

    expect(
      store.getState().schematic.wires.find((wire) => wire.id === MIDDLE_WIRE),
    ).toEqual({ id: MIDDLE_WIRE, points: edited });
  });

  it("adds, moves, and removes a junction, keeping one ID throughout", () => {
    const store = storeWithIds("00000000-0000-4000-8000-0000000001a1");

    applyEditorCommand(
      store,
      { kind: "addJunction", position: { x: 6, y: 0 } },
      catalog,
    );
    const [junction] = store.getState().schematic.junctions;
    expect(junction).toEqual({
      id: "00000000-0000-4000-8000-0000000001a1",
      position: { x: 6, y: 0 },
    });

    applyEditorCommand(
      store,
      {
        kind: "moveJunction",
        id: junction?.id ?? "",
        position: { x: 8, y: 1 },
      },
      catalog,
    );
    expect(store.getState().schematic.junctions).toEqual([
      { id: junction?.id, position: { x: 8, y: 1 } },
    ]);

    applyEditorCommand(
      store,
      { kind: "deleteJunction", id: junction?.id ?? "" },
      catalog,
    );
    expect(store.getState().schematic.junctions).toEqual([]);
  });

  it("adds, moves, and removes a reference marker beside the existing one", () => {
    const store = storeWithIds("00000000-0000-4000-8000-0000000001b9");

    applyEditorCommand(
      store,
      { kind: "addReferenceMarker", position: { x: 5, y: 0 } },
      catalog,
    );
    expect(store.getState().schematic.referenceMarkers).toHaveLength(2);

    const added = "00000000-0000-4000-8000-0000000001b9";
    applyEditorCommand(
      store,
      { kind: "moveReferenceMarker", id: added, position: { x: 7, y: 0 } },
      catalog,
    );
    expect(
      store
        .getState()
        .schematic.referenceMarkers.find((marker) => marker.id === added)
        ?.position,
    ).toEqual({ x: 7, y: 0 });

    applyEditorCommand(
      store,
      { kind: "deleteReferenceMarker", id: added },
      catalog,
    );
    expect(store.getState().schematic.referenceMarkers).toEqual(
      dividerSchematic.referenceMarkers,
    );
  });

  it("deletes a wire and leaves everything connected to it as drawn", () => {
    const store = storeWithIds();

    applyEditorCommand(
      store,
      { kind: "deleteWire", wireId: MIDDLE_WIRE },
      catalog,
    );

    const after = store.getState().schematic;
    expect(after.wires.map((wire) => wire.id)).not.toContain(MIDDLE_WIRE);
    expect(after.components).toEqual(dividerSchematic.components);
    expect(after.referenceMarkers).toEqual(dividerSchematic.referenceMarkers);
  });

  it("reports an operation on an object that is gone, leaving the document", () => {
    const store = storeWithIds();
    const before = store.getState().schematic;

    expect(() =>
      applyEditorCommand(
        store,
        { kind: "deleteWire", wireId: "00000000-0000-4000-8000-0000000001ff" },
        catalog,
      ),
    ).toThrow();
    expect(store.getState().schematic).toBe(before);
  });
});

describe("choosing between a live update and a recompile", () => {
  const schematic = losslessLc as Schematic;
  const capacitor = "00000000-0000-4000-8000-000000000001";
  const resistorFixture = rcCharge as Schematic;

  function componentOf(typeId: "capacitor" | "inductor"): string {
    const found = schematic.components.find((item) => item.typeId === typeId);
    if (!found) throw new Error(`No ${typeId} in the fixture.`);
    return found.id;
  }

  it("sends a lightweight update for a value, whatever the part", () => {
    const inductor = componentOf("inductor");

    expect(
      liveParameterUpdate(catalog, schematic, inductor, "inductanceHenries", 2),
    ).toEqual({
      componentId: inductor,
      parameterId: "inductanceHenries",
      value: 2,
    });
    expect(
      liveParameterUpdate(
        catalog,
        resistorFixture,
        "00000000-0000-4000-8000-000000000002",
        "resistanceOhms",
        470,
      ),
    ).toBeDefined();
  });

  it.each([
    ["capacitor", "initialVoltageVolts"],
    ["inductor", "initialCurrentAmps"],
  ] as const)(
    "recompiles for the %s's %s, which only sets the state at time zero",
    (typeId, parameterId) => {
      expect(
        liveParameterUpdate(
          catalog,
          schematic,
          componentOf(typeId),
          parameterId,
          1,
        ),
      ).toBeUndefined();
    },
  );

  it("recompiles when the component or the parameter is unknown", () => {
    expect(
      liveParameterUpdate(catalog, schematic, capacitor, "resistanceOhms", 1),
    ).toBeUndefined();
    expect(
      liveParameterUpdate(
        catalog,
        schematic,
        "00000000-0000-4000-8000-0000000000ff",
        "capacitanceFarads",
        1,
      ),
    ).toBeUndefined();
  });
});

describe("which edits of devices with explicit live-update limits are live", () => {
  // The contract's list (stage-10-three-phase-equipment.md section 7). The same list is pinned
  // against the real Engine in crates/app/tests/stage10_session.rs.
  const LIVE: Readonly<Record<string, readonly string[]>> = {
    induction_motor_three_phase: ["loadTorqueNewtonMeters"],
    contactor_three_pole: ["pickupCurrentAmps", "dropoutCurrentAmps"],
    breaker_three_pole: ["instantaneousTripAmps"],
    thermal_overload_three_pole: [],
    transformer_three_phase: [],
    three_phase_load_star: [],
    three_phase_load_delta: [],
    relay_on_delay: [],
    relay_off_delay: [],
    relay_pulse_on: [],
    relay_pulse_off: [],
    relay_on_off_delay: [],
    relay_flasher: [],
    relay_star_delta: [],
    relay_control_off_delay: [],
    relay_control_pulse: [],
    limit_switch: [],
    emergency_stop: [],
    selector_switch: [],
    key_switch: [],
  };

  it.each(Object.keys(LIVE))(
    "sends a live update for %s exactly when the contract says so, and recompiles otherwise",
    (typeId) => {
      const entry = catalog.componentTypes.find(
        (candidate) => candidate.typeId === typeId,
      )!;
      const id = "00000000-0000-4000-8000-0000000000a1";
      const drawn = {
        ...dividerSchematic,
        components: [
          {
            typeId,
            id,
            position: { x: 0, y: 0 },
            rotationDeg: 0,
            parameters: Object.fromEntries(
              entry.parameters.map((parameter) => [
                parameter.id,
                parameter.defaultValue,
              ]),
            ),
          },
        ],
      } as unknown as Schematic;

      for (const parameter of entry.parameters) {
        const update = liveParameterUpdate(
          catalog,
          drawn,
          id,
          parameter.id,
          parameter.defaultValue,
        );

        expect(update !== undefined, `${typeId} ${parameter.id}`).toBe(
          LIVE[typeId]!.includes(parameter.id) && !parameter.initialCondition,
        );
      }
    },
  );
});

describe("naming a placed part", () => {
  const place = (typeId: ComponentTypeId) =>
    ({
      kind: "placeComponent",
      typeId,
      position: { x: 40, y: 10 },
      rotationDeg: 0,
    }) as const;

  it("stores the catalog letter and number with the part when designating", () => {
    const store = createStore();

    applyEditorCommand(store, place("breaker_three_pole"), catalog, true);

    expect(store.getState().schematic.documentation.designators).toEqual([
      { componentId: NEW_ID, designator: "Q1" },
    ]);
    store.undo();
    expect(store.getState().schematic.documentation.designators).toEqual([]);
  });

  it("stores nothing without it, as in an assignment", () => {
    const store = createStore();

    applyEditorCommand(store, place("resistor"), catalog);

    expect(store.getState().schematic.documentation.designators).toEqual([]);
  });
});

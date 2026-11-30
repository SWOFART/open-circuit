import { describe, expect, it } from "vitest";
import catalogFixture from "../../tests/golden/stage-1-catalog.json";
import type { ComponentCatalog } from "../generated/ComponentCatalog";
import type { Schematic } from "../generated/Schematic";
import { SchematicDocumentStore } from "../store/document";
import { blankSchematic } from "../store/projectWorkflow";
import { commandVerdict } from "../store/studentAssignment";
import { applyEditorCommand } from "../ui/editorCommands";
import { symbols } from "../symbols";
import { commandForIntent } from "./commands";
import { hitTest } from "./hitTest";
import { CanvasInteraction, type InteractionIntent } from "./interaction";
import { buildScene } from "./scene";
import { moveSelection } from "./selectionOps";
import { terminalOwnerId } from "./supplyTerminals";
import { toScreen } from "./view";
import { analyzeGeometry } from "./connectivity";

const catalog = catalogFixture as ComponentCatalog;

function drawn() {
  const store = new SchematicDocumentStore(blankSchematic);
  const id = store.placeSupplyTerminal("l1", { x: 4, y: 2 }, catalog);
  store.placeSupplyTerminal("l2", { x: 6, y: 2 }, catalog);
  const wire = store.addWire({
    points: [
      { x: 4, y: 2 },
      { x: 4, y: 8 },
    ],
  });
  return { store, id, wire };
}

describe("a placed supply terminal on the canvas", () => {
  it("is an object of its own, found where it is drawn", () => {
    const { store, id } = drawn();
    const scene = buildScene(store.getState().schematic, symbols);

    expect(hitTest(scene, { x: 4, y: 2 }, 0.3)).toEqual({
      kind: "supplyTerminal",
      id: terminalOwnerId(id, "l1"),
    });
    expect(hitTest(scene, { x: 6, y: 2 }, 0.3)).toEqual({
      kind: "supplyTerminal",
      id: terminalOwnerId(id, "l2"),
    });
  });

  it("deletes one terminal by parking it, through the delete command", () => {
    const { store, id } = drawn();
    const schematic = store.getState().schematic;
    const command = commandForIntent(
      {
        kind: "delete",
        target: { kind: "supplyTerminal", id: terminalOwnerId(id, "l2") },
      },
      schematic,
      symbols,
    )!;

    expect(command).toEqual({
      kind: "deleteSupplyTerminal",
      sourceId: id,
      terminal: "l2",
    });
    applyEditorCommand(store, command, catalog);
    const source = store.getState().schematic.components[0] as {
      distributedTerminals: Record<string, { x: number }>;
    };
    expect(source.distributedTerminals.l2!.x).toBeLessThanOrEqual(-1_000_000);
    expect(source.distributedTerminals.l1!.x).toBe(4);
  });

  it("moves with the wires that end on it, and two terminals may swap places", () => {
    const { store, id, wire } = drawn();
    const schematic = store.getState().schematic;
    const move = moveSelection(
      schematic,
      [
        { kind: "supplyTerminal", id: terminalOwnerId(id, "l1") },
        { kind: "supplyTerminal", id: terminalOwnerId(id, "l2") },
      ],
      { x: 2, y: 0 },
      symbols,
    )!;

    // L1 lands where L2 stood: the move is one command and the wire follows L1.
    const batch = commandForIntent(
      {
        kind: "moveSelection",
        targets: [
          { kind: "supplyTerminal", id: terminalOwnerId(id, "l1") },
          { kind: "supplyTerminal", id: terminalOwnerId(id, "l2") },
        ],
        delta: { x: 2, y: 0 },
      },
      schematic,
      symbols,
    )!;
    expect(batch.kind).toBe("batch");
    applyEditorCommand(store, batch, catalog);
    const after = store.getState().schematic;
    const source = after.components[0] as {
      distributedTerminals: Record<string, { x: number; y: number }>;
    };
    expect(source.distributedTerminals.l1).toEqual({ x: 6, y: 2 });
    expect(source.distributedTerminals.l2).toEqual({ x: 8, y: 2 });
    expect(after.wires.find((item) => item.id === wire)!.points[0]).toEqual({
      x: 6,
      y: 2,
    });
    // The drawing the drag previews is the one the commands leave.
    expect(move.schematic.components[0]).toEqual(after.components[0]);
    // The whole drag is one history entry.
    expect(store.undo()).toBe(true);
    expect(
      (store.getState().schematic.components[0] as typeof source)
        .distributedTerminals.l1,
    ).toEqual({ x: 4, y: 2 });
  });

  it("is refused in an assignment", () => {
    const restrictions = {
      locked: new Set<string>(),
      allowedTypes: null,
      findFault: false,
    } as never;
    for (const command of [
      {
        kind: "placeSupplyTerminal",
        terminal: "l1",
        position: { x: 1, y: 1 },
      },
      {
        kind: "deleteSupplyTerminal",
        sourceId: "a",
        terminal: "l1",
      },
    ] as const) {
      expect(commandVerdict(command as never, restrictions).allowed).toBe(
        false,
      );
    }
  });
});

describe("the supply terminal tool", () => {
  function harness(schematic: Schematic) {
    const intents: InteractionIntent[] = [];
    const interaction = new CanvasInteraction(
      () => {},
      (intent) => intents.push(intent),
    );
    interaction.setViewport({ width: 800, height: 600 });
    const geometry = analyzeGeometry(schematic, symbols);
    interaction.setScene(
      buildScene(schematic, symbols, { geometry }),
      geometry,
    );
    const click = (x: number, y: number) => {
      const pointer = {
        ...toScreen({ x, y }, interaction.view),
        button: 0,
        pointerId: 1,
      };
      interaction.pointerDown(pointer);
      interaction.pointerUp(pointer);
    };
    return { interaction, intents, click };
  }

  it("asks to place the chosen terminal at each click, and names the selected source", () => {
    const { store, id } = drawn();
    const schematic = store.getState().schematic;
    const { interaction, intents, click } = harness(schematic);

    interaction.setTool({ kind: "supplyTerminal", terminal: "l3" });
    click(10, 5);
    expect(intents.at(-1)).toEqual({
      kind: "placeSupplyTerminal",
      terminal: "l3",
      position: { x: 10, y: 5 },
    });

    interaction.select({
      kind: "supplyTerminal",
      id: terminalOwnerId(id, "l1"),
    });
    click(12, 5);
    expect(intents.at(-1)).toMatchObject({
      kind: "placeSupplyTerminal",
      terminal: "l3",
      sourceId: id,
    });
  });
});

describe("a terminal as the owner draws it", () => {
  it("is placed with a two-unit wire to the right and its name to the left of the circle", () => {
    const store = new SchematicDocumentStore(blankSchematic);
    applyEditorCommand(
      store,
      { kind: "placeSupplyTerminal", terminal: "l2", position: { x: 4, y: 6 } },
      catalog,
    );
    const schematic = store.getState().schematic;

    expect(schematic.wires.map((wire) => wire.points)).toEqual([
      [
        { x: 4, y: 6 },
        { x: 6, y: 6 },
      ],
    ]);
    const labels = buildScene(schematic, symbols).shapes.flatMap((shape) =>
      shape.kind === "label" ? [shape] : [],
    );
    expect(labels.map((label) => label.text)).toEqual(["L2"]);
    expect(labels[0]!.position.x).toBeLessThan(4);
    expect(labels[0]!.position.y).toBe(6);
    // One undo removes the terminal and its wire together.
    expect(store.undo()).toBe(true);
    expect(store.getState().schematic.wires).toHaveLength(0);
    expect(store.getState().schematic.components).toHaveLength(0);
  });
});

import { expect, it } from "vitest";
import catalogFixture from "../../tests/golden/stage-1-catalog.json";
import type { ComponentCatalog } from "../generated/ComponentCatalog";
import { SchematicDocumentStore } from "../store/document";
import { blankSchematic } from "../store/projectWorkflow";
import { symbols } from "../symbols";
import { buildScene } from "./scene";
import { bodyBounds } from "./transform";
import { isParked } from "./supplyTerminals";
import * as clipboard from "./clipboard";

// A terminal that has not been placed is parked far outside the sheet and is not drawn, so the
// view and the bounds of the part never reach it.

const catalog = catalogFixture as ComponentCatalog;

function withOneTerminal() {
  const store = new SchematicDocumentStore(blankSchematic);
  store.placeSupplyTerminal("l1", { x: 4, y: 2 }, catalog);
  return store.getState().schematic;
}

it("draws only the placed terminal of a source, and the scene stays on the sheet", () => {
  const schematic = withOneTerminal();
  const scene = buildScene(schematic, symbols, {
    labels: new Map([[schematic.components[0]!.id, "G1"]]),
  });

  const labels = scene.shapes.flatMap((shape) =>
    shape.kind === "label" ? [shape.text] : [],
  );
  expect(labels).toEqual(["G1 L1"]);
  const circles = scene.shapes.filter((shape) => shape.kind === "circle");
  expect(circles).toHaveLength(1);
  expect(scene.bounds.minX).toBeGreaterThan(-100);
});

it("takes only the placed terminals for the body of the part", () => {
  const schematic = withOneTerminal();
  const body = bodyBounds(schematic.components[0]!, symbols);

  expect(body.minX).toBeGreaterThan(-100);
  expect(Number.isFinite(body.maxX)).toBe(true);
  expect(isParked({ x: body.minX, y: body.minY })).toBe(false);
});

it("keeps every bound finite for a source with no terminal placed, and draws nothing", () => {
  const store = new SchematicDocumentStore(blankSchematic);
  store.placeSupplyTerminal("l1", { x: 4, y: 2 }, catalog);
  const placed = store.getState().schematic;
  // The same source with its only placed terminal parked as well.
  const source = placed.components[0]! as (typeof placed.components)[number] & {
    distributedTerminals: Record<string, { x: number; y: number }>;
  };
  const allParked = {
    ...placed,
    components: [
      {
        ...source,
        distributedTerminals: {
          ...source.distributedTerminals,
          l1: { x: -1_000_010, y: 0 },
        },
      },
    ],
  } as typeof placed;

  const body = bodyBounds(allParked.components[0]!, symbols);
  for (const value of [body.minX, body.minY, body.maxX, body.maxY]) {
    expect(Number.isFinite(value)).toBe(true);
  }
  const scene = buildScene(allParked, symbols);
  expect(scene.shapes).toHaveLength(0);

  const copy = clipboard.copySelection(
    allParked,
    [{ kind: "component", id: allParked.components[0]!.id }],
    symbols,
  );
  expect(copy).not.toBeNull();
  const bounds = clipboard.clipboardBounds(copy!, symbols)!;
  for (const value of Object.values(bounds)) {
    expect(Number.isFinite(value)).toBe(true);
  }
});

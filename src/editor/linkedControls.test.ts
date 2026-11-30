import { expect, it } from "vitest";
import catalogJson from "../../tests/golden/stage-1-catalog.json";
import demo from "../../tests/golden/stage-352-linked-start-stop.request.json";
import type { ComponentCatalog } from "../generated/ComponentCatalog";
import type { CompileRequest } from "../generated/CompileRequest";
import { SchematicDocumentStore } from "../store/document";
import { symbols } from "../symbols";
import { copySelection } from "./clipboard";
import { resolvePinPositions } from "./geometry";

const { schematic, geometry } = demo as CompileRequest;
const catalog = catalogJson as ComponentCatalog;

it("matches the native example geometry with the editor's symbols", () => {
  expect(
    schematic.components.map((part) => ({
      componentId: part.id,
      pins: resolvePinPositions(part, symbols),
    })),
  ).toEqual(geometry.components);
});

it("remaps duplicated contacts and rolls back deletion with surviving contacts", () => {
  const store = new SchematicDocumentStore(schematic);
  const coil = schematic.components.find(
    (part) => part.typeId === "control_coil",
  )!;
  const contact = schematic.components.find(
    (part) => part.typeId === "driven_contact_no",
  )!;
  const payload = copySelection(
    schematic,
    [
      { kind: "component", id: coil.id },
      { kind: "component", id: contact.id },
    ],
    symbols,
  )!;
  store.pasteClipboard(payload, { x: 10, y: 10 }, catalog, { designate: true });
  const duplicated = store.getState().schematic;
  const addedCoil = duplicated.components.find(
    (part) => part.typeId === "control_coil" && part.id !== coil.id,
  )!;
  const addedContact = duplicated.components.find(
    (part) => part.typeId === "driven_contact_no" && part.id !== contact.id,
  )!;
  expect(addedContact).toMatchObject({ driverCoilId: addedCoil.id });
  expect(() => store.removeComponent(addedCoil.id)).toThrow();
  expect(store.getState().schematic).toBe(duplicated);
  expect(store.undo()).toBe(true);
  expect(store.getState().schematic).toEqual(schematic);
});

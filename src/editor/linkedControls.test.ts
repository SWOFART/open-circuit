import { buildScene } from "./scene";
import { expect, it } from "vitest";
import catalogJson from "../../tests/golden/stage-1-catalog.json";
import demo from "../../tests/golden/stage-352-linked-start-stop.request.json";
import type { ComponentCatalog } from "../generated/ComponentCatalog";
import type { CompileRequest } from "../generated/CompileRequest";
import { SchematicDocumentStore } from "../store/document";
import { symbols } from "../symbols";
import { clipboardText, copySelection, parseClipboardText } from "./clipboard";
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

it("remaps duplicated contacts, and deleting a coil unlinks its contacts and undoes as one step", () => {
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
  // Deleting the coil does not delete or refuse: its contact stays, unlinked, and rests.
  store.removeComponent(addedCoil.id);
  const unlinked = store
    .getState()
    .schematic.components.find((part) => part.id === addedContact.id)!;
  expect(unlinked).toBeDefined();
  expect("driverCoilId" in unlinked).toBe(false);
  // One undo restores the coil and the link.
  expect(store.undo()).toBe(true);
  expect(store.getState().schematic).toEqual(duplicated);
  expect(store.undo()).toBe(true);
  expect(store.getState().schematic).toEqual(schematic);
});

it("places a contact with no coil, links it later, and unlinks it, each as one history entry", () => {
  const store = new SchematicDocumentStore({
    ...schematic,
    components: schematic.components.filter(
      (part) => part.typeId !== "driven_contact_no",
    ),
    wires: [],
  });
  const coil = schematic.components.find(
    (part) => part.typeId === "control_coil",
  )!;
  const template = schematic.components.find(
    (part) => part.typeId === "driven_contact_no",
  )! as (typeof schematic.components)[number] & { id?: string };
  const { id: _id, ...bare } = template as Record<string, unknown>;
  void _id;
  delete bare.driverCoilId;

  const id = store.addComponent(bare as never, catalog);
  const placed = () =>
    store.getState().schematic.components.find((part) => part.id === id)!;
  expect("driverCoilId" in placed()).toBe(false);

  store.setContactDriver(id, coil.id);
  expect(placed()).toMatchObject({ driverCoilId: coil.id });
  store.setContactDriver(id, undefined);
  expect("driverCoilId" in placed()).toBe(false);
  expect(() =>
    store.setContactDriver(id, "00000000-0000-4000-8000-0000000000ee"),
  ).toThrow("Choose a control coil");
  expect(store.undo()).toBe(true);
  expect(placed()).toMatchObject({ driverCoilId: coil.id });
});

it("labels a contact with no coil as not linked, and a linked one with its coil", () => {
  const contact = schematic.components.find(
    (part) => part.typeId === "driven_contact_no",
  )!;
  const unlinked = {
    ...schematic,
    components: schematic.components.map((part) => {
      if (part.id !== contact.id) return part;
      const { driverCoilId: _driver, ...rest } = part as typeof part & {
        driverCoilId?: string;
      };
      void _driver;
      return rest as typeof part;
    }),
  };
  // The contact is named K7 on its own; it shows the designator of its coil, Q1, when linked.
  const labels = new Map(
    unlinked.components.map((part) => [
      part.id,
      part.typeId === "control_coil" ? "Q1" : "K7",
    ]),
  );
  const textsOf = (drawing: typeof schematic) =>
    buildScene(drawing, symbols, { labels }).shapes.flatMap((shape) =>
      shape.kind === "label" && shape.owner.id === contact.id
        ? [shape.text]
        : [],
    );

  expect(textsOf(unlinked)).toContain("(no coil)");
  expect(textsOf(schematic)).toContain("Q1");
});

it("copies and pastes a contact with no coil through the system clipboard, unlinked", () => {
  const contact = schematic.components.find(
    (part) => part.typeId === "driven_contact_no",
  )!;
  const unlinked = {
    ...schematic,
    components: schematic.components.map((part) => {
      if (part.id !== contact.id) return part;
      const { driverCoilId: _driver, ...rest } = part as typeof part & {
        driverCoilId?: string;
      };
      void _driver;
      return rest as typeof part;
    }),
  };
  const copy = copySelection(
    unlinked,
    [{ kind: "component", id: contact.id }],
    symbols,
  )!;

  // The text of the clipboard carries no coil, and decoding does not refuse it.
  const parsed = parseClipboardText(clipboardText(copy), catalog);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) return;

  const store = new SchematicDocumentStore(unlinked);
  store.pasteClipboard(parsed.payload.schematic, { x: 10, y: 10 }, catalog, {
    designate: true,
  });
  const added = store
    .getState()
    .schematic.components.filter(
      (part) => part.typeId === "driven_contact_no" && part.id !== contact.id,
    );
  expect(added).toHaveLength(1);
  expect("driverCoilId" in added[0]!).toBe(false);
});

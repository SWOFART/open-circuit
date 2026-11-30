import type { SymbolDefinition, SymbolPrimitive } from "./types";

// The coil and the contacts of docs/contracts/distributed-supply-and-controls.md, at the scale of
// the other parts (a resistor spans two grid units) and standing upright like the IEC tables:
// the terminals are at the top and the bottom. Original drawings; the tables are only the look.

const line = (...coordinates: [number, number][]): SymbolPrimitive => ({
  kind: "polyline",
  points: coordinates.map(([x, y]) => ({ x, y })),
});

/** A terminal name or number, small, beside the stub it names. */
const terminal = (text: string, x: number, y: number): SymbolPrimitive => ({
  kind: "text",
  text,
  position: { x, y },
  height: 0.3,
});

/** A coil that is picked up (current at or above its pickup) shows a second box inside. */
const energizedMark = line(
  [-0.45, -0.15],
  [0.45, -0.15],
  [0.45, 0.15],
  [-0.45, 0.15],
  [-0.45, -0.15],
);

const coilDrawn =
  (base: readonly SymbolPrimitive[]): SymbolDefinition["drawn"] =>
  (state) =>
    state?.kind === "relay" && state.state === "picked"
      ? [...base, energizedMark]
      : base;

// A small landscape rectangle with a lead at the top and the bottom (the operating device,
// general symbol), and the terminals A1 and A2 (IEC 60445 / EN 50005) beside the leads.
const coilPrimitives: readonly SymbolPrimitive[] = [
  line([0, -1], [0, -0.3]),
  line([0, 0.3], [0, 1]),
  line([-0.6, -0.3], [0.6, -0.3], [0.6, 0.3], [-0.6, 0.3], [-0.6, -0.3]),
  terminal("A1", 0.45, -0.75),
  terminal("A2", 0.45, 0.75),
];

const coilPins = [
  { id: "a1" as const, local: { x: 0, y: -1 } },
  { id: "a2" as const, local: { x: 0, y: 1 } },
];

export const controlCoilSymbol: SymbolDefinition = {
  typeId: "control_coil",
  pins: coilPins,
  primitives: coilPrimitives,
  drawn: coilDrawn(coilPrimitives),
};

const gostCoilPrimitives: readonly SymbolPrimitive[] = [
  ...coilPrimitives,
  line([-0.35, 0.2], [0.35, -0.2]),
];

export const gostControlCoilSymbol: SymbolDefinition = {
  typeId: "control_coil",
  pins: coilPins,
  primitives: gostCoilPrimitives,
  drawn: coilDrawn(gostCoilPrimitives),
};

type ContactType =
  "driven_contact_no" | "driven_contact_nc" | "driven_contact_changeover";

/**
 * A contact driven by a coil: the make contact (NO), the break contact (NC) and the changeover.
 * The fixed contacts are at the top and the moving blade turns about its pivot at the bottom, as
 * in the IEC tables; the numbers are the terminals of EN 50005 (13-14, 21-22, 11-12-14).
 */
export function drivenContactSymbol(
  typeId: ContactType,
  gost = false,
): SymbolDefinition {
  const changeover = typeId === "driven_contact_changeover";
  const hasNo = typeId !== "driven_contact_nc";
  const hasNc = typeId !== "driven_contact_no";
  // A single contact has its fixed stem on the axis; a changeover has its two stems apart.
  const noX = changeover ? 1 : 0;
  const ncX = changeover ? -1 : 0;
  const contactY = -0.35;
  // The hook of a break contact points away from the blade of a single contact and towards it
  // in a changeover, whose two stems stand on either side of the blade.
  const hook = changeover ? 0.25 : -0.25;
  const pivot = { x: 0, y: 0.35 };

  const draw = (picked: boolean): readonly SymbolPrimitive[] => {
    const marks: SymbolPrimitive[] = [];
    // The lead and the pivot of the blade.
    marks.push(line([0, 1], [pivot.x, pivot.y]));
    if (!gost) {
      marks.push({ kind: "circle", center: pivot, radius: 0.06 });
    }
    // The fixed stems.
    if (hasNo) {
      marks.push(line([noX, -1], [noX, contactY]));
      if (changeover) marks.push(line([noX, contactY], [noX - 0.25, contactY]));
    }
    if (hasNc) {
      // A break contact has the hook of the IEC table, the blade rests against it.
      marks.push(line([ncX, -1], [ncX, contactY], [ncX + hook, contactY]));
    }
    // Where the blade ends: on the make contact when it is closed, against the hook of the
    // break contact when that is closed, and swung away when it is open.
    const tip = (() => {
      if (changeover) {
        return picked
          ? { x: noX - 0.25, y: contactY }
          : { x: ncX + hook, y: contactY };
      }
      if (hasNo) {
        return picked
          ? { x: noX, y: contactY }
          : { x: noX - 0.4, y: contactY + 0.05 };
      }
      return picked
        ? { x: ncX - 0.5, y: -0.05 }
        : { x: ncX + hook, y: contactY };
    })();
    marks.push(line([pivot.x, pivot.y], [tip.x, tip.y]));

    // The numbers of the terminals: 13-14, 21-22 or 11-12-14.
    marks.push(terminal(changeover ? "11" : hasNo ? "14" : "22", 0.4, 0.75));
    if (hasNo)
      marks.push(terminal(changeover ? "14" : "13", noX + 0.45, -0.75));
    if (hasNc)
      marks.push(terminal(changeover ? "12" : "21", ncX + 0.45, -0.75));
    return marks;
  };

  return {
    typeId,
    pins: [
      { id: "common", local: { x: 0, y: 1 } },
      ...(hasNo
        ? [{ id: "normally_open" as const, local: { x: noX, y: -1 } }]
        : []),
      ...(hasNc
        ? [{ id: "normally_closed" as const, local: { x: ncX, y: -1 } }]
        : []),
    ],
    primitives: draw(false),
    drawn: (state) => draw(state?.kind === "relay" && state.state === "picked"),
  };
}

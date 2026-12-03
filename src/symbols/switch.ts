import type { DeviceState } from "../generated/DeviceState";
import { actuator, contactBlade, lying } from "./iecSwitch";
import type { SymbolDefinition, SymbolPrimitive } from "./types";

/**
 * The drawing of a latching switch (IEC 60617): a make contact with its blade, the general manual
 * actuator joined to the blade by a dashed line, and the detent, the V that says the switch stays
 * where it is put.
 */
export function switchPrimitives(
  state: DeviceState | undefined,
): readonly SymbolPrimitive[] {
  const closed = state?.kind === "switch" && state.position === "closed";
  const blade = contactBlade("make", closed);

  return lying([
    ...blade.marks,
    ...actuator("manual", blade.middle, { detent: true }),
  ]);
}

/**
 * Single-pole, single-throw latching switch. It is unpolarized. The blade is drawn open at rest;
 * once the Engine reports a position, the blade follows it.
 */
export const switchSpstSymbol: SymbolDefinition = {
  typeId: "switch_spst",
  pins: [
    { id: "pin1", local: { x: -1, y: 0 } },
    { id: "pin2", local: { x: 1, y: 0 } },
  ],
  primitives: switchPrimitives(undefined),
  drawn: switchPrimitives,
  operatingArea: { center: { x: 0, y: -0.4 }, radius: 0.65 },
};

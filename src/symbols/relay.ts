import type { DeviceState } from "../generated/DeviceState";
import { lying, shifted } from "./iecSwitch";
import type { SymbolDefinition, SymbolPrimitive } from "./types";

const line = (...points: [number, number][]): SymbolPrimitive => ({
  kind: "polyline",
  points: points.map(([x, y]) => ({ x, y })),
});

/**
 * The change-over contact of the table: a blade on the pivot `common` that rests against the
 * hooked contact `normally_closed` when released and against `normally_open` when picked. Drawn
 * standing (the pivot at the bottom, the two contacts at the top), turned to lie between the
 * pins `common` (1, 0), `normally_open` (3, -1) and `normally_closed` (3, 1).
 */
function changeover(picked: boolean): readonly SymbolPrimitive[] {
  const pivot: [number, number] = [0, 0.35];
  const tip: [number, number] = picked ? [-1, -0.35] : [0.7, -0.35];
  return shifted(
    lying([
      line([0, 1], pivot),
      line([-1, -1], [-1, -0.35]),
      line([1, -1], [1, -0.35], [0.7, -0.35]),
      line(pivot, tip),
    ]),
    2,
    0,
  );
}

/** The state the Engine reported decides which contact the blade rests on. */
function relayPrimitives(
  state: DeviceState | undefined,
): readonly SymbolPrimitive[] {
  const picked = state?.kind === "relay" && state.state === "picked";
  return [
    // The coil box and its two leads.
    line([-2, -0.6], [-1, -0.6], [-1, 0.6], [-2, 0.6], [-2, -0.6]),
    line([-3, -1], [-1.5, -1], [-1.5, -0.6]),
    line([-3, 1], [-1.5, 1], [-1.5, 0.6]),
    // The positive mark of the coil.
    line([-2.95, -1.4], [-2.65, -1.4]),
    line([-2.8, -1.55], [-2.8, -1.25]),
    // The mechanical link from the coil to the blade, dashed.
    line([-1, 0], [-0.6, 0]),
    line([-0.3, 0], [0.1, 0]),
    ...changeover(picked),
  ];
}

/**
 * SPDT relay. The coil is a box on the left with its two pins on the left edge; the small "+"
 * above `coil_positive` marks the positive reference of the coil voltage and current (the relay
 * actuates on the magnitude, so the polarity does not matter to the contacts). The contacts are
 * on the right as the change-over contact of IEC 60617: `common` is the pivot of the blade,
 * `normally_open` the upper contact and `normally_closed` the lower one, with the hook. The blade
 * follows the state the Engine reported and rests on the normally closed contact before the first
 * result.
 */
export const relaySpdtSymbol: SymbolDefinition = {
  typeId: "relay_spdt",
  pins: [
    { id: "coil_positive", local: { x: -3, y: -1 } },
    { id: "coil_negative", local: { x: -3, y: 1 } },
    { id: "common", local: { x: 1, y: 0 } },
    { id: "normally_open", local: { x: 3, y: -1 } },
    { id: "normally_closed", local: { x: 3, y: 1 } },
  ],
  primitives: relayPrimitives(undefined),
  drawn: relayPrimitives,
};

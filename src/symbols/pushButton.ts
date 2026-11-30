import type { DeviceState } from "../generated/DeviceState";
import type { SymbolDefinition, SymbolPrimitive } from "./types";

const line = (...points: [number, number][]): SymbolPrimitive => ({
  kind: "polyline",
  points: points.map(([x, y]) => ({ x, y })),
});

/** A dashed mechanical link on the line `x`, from `from` to `to`, in dashes of 0.1 with gaps of 0.1. */
export function dashedLink(
  x: number,
  from: number,
  to: number,
): SymbolPrimitive[] {
  const step = from < to ? 0.2 : -0.2;
  const dashes: SymbolPrimitive[] = [];
  for (let at = from; step > 0 ? at < to - 0.05 : at > to + 0.05; at += step) {
    const end = step > 0 ? Math.min(at + 0.1, to) : Math.max(at - 0.1, to);
    dashes.push(line([x, at], [x, end]));
  }
  return dashes;
}

/**
 * A push button (IEC 60617): two contacts, a bridge, and a push actuator above it.
 * The normally closed button has a bar under the contact. The bridge lies on the contacts
 * when the Engine says the button conducts, and is lifted when it does not; the actuator
 * is drawn pushed in while the button is pressed.
 */
function pushButtonPrimitives(
  normallyClosed: boolean,
  state: DeviceState | undefined,
): readonly SymbolPrimitive[] {
  const pressed = state?.kind === "pushButton" && state.position === "pressed";
  const conducting =
    state?.kind === "pushButton" ? state.conducting : normallyClosed;
  const bridgeY = conducting ? 0 : -0.4;
  const capY = pressed ? -0.65 : -1;

  return [
    line([-1, 0], [-0.5, 0]),
    line([0.5, 0], [1, 0]),
    { kind: "circle", center: { x: -0.5, y: 0 }, radius: 0.08 },
    { kind: "circle", center: { x: 0.5, y: 0 }, radius: 0.08 },
    line([-0.5, bridgeY], [0.5, bridgeY]),
    // The actuator: a dashed stem from the bridge to the manual-operation mark (IEC 60617,
    // push button: an E, the finger that presses).
    ...dashedLink(0, bridgeY, capY),
    line([-0.25, capY], [-0.25, capY - 0.5]),
    line([-0.25, capY], [0.25, capY]),
    line([-0.25, capY - 0.25], [0.15, capY - 0.25]),
    line([-0.25, capY - 0.5], [0.25, capY - 0.5]),
    ...(normallyClosed ? [line([-0.3, 0.35], [0.3, 0.35])] : []),
  ];
}

const operatingArea = { center: { x: 0, y: -0.95 }, radius: 0.7 };

/** Normally open push button: it conducts only while it is pressed. */
export const pushButtonNoSymbol: SymbolDefinition = {
  typeId: "push_button_no",
  pins: [
    { id: "pin1", local: { x: -1, y: 0 } },
    { id: "pin2", local: { x: 1, y: 0 } },
  ],
  primitives: pushButtonPrimitives(false, undefined),
  drawn: (state) => pushButtonPrimitives(false, state),
  operatingArea,
};

/** Normally closed push button: it conducts except while it is pressed. */
export const pushButtonNcSymbol: SymbolDefinition = {
  typeId: "push_button_nc",
  pins: [
    { id: "pin1", local: { x: -1, y: 0 } },
    { id: "pin2", local: { x: 1, y: 0 } },
  ],
  primitives: pushButtonPrimitives(true, undefined),
  drawn: (state) => pushButtonPrimitives(true, state),
  operatingArea,
};

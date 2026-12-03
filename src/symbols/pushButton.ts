import type { DeviceState } from "../generated/DeviceState";
import { ACTUATOR_X, actuator, contactBlade, lying } from "./iecSwitch";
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
 * A push button (IEC 60617): a make contact (normally open) or a break contact (normally closed)
 * with its blade, and the push actuator, an E, joined to the blade by a dashed line. The blade
 * lies on the fixed contact when the Engine says the button conducts and swings away when it does
 * not; the actuator is drawn pushed in towards the blade while the button is pressed.
 */
function pushButtonPrimitives(
  normallyClosed: boolean,
  state: DeviceState | undefined,
): readonly SymbolPrimitive[] {
  const pressed = state?.kind === "pushButton" && state.position === "pressed";
  const conducting =
    state?.kind === "pushButton" ? state.conducting : normallyClosed;
  const blade = contactBlade(normallyClosed ? "break" : "make", conducting);

  return lying([
    ...blade.marks,
    ...actuator("push", blade.middle, {
      detent: false,
      x: pressed ? ACTUATOR_X + 0.3 : ACTUATOR_X,
    }),
  ]);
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

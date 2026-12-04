import type { DeviceState } from "../generated/DeviceState";
import {
  actuator,
  contactBlade,
  dashes,
  lying,
  positionMark,
} from "./iecSwitch";
import type { SymbolDefinition, SymbolPrimitive } from "./types";

function line(points: readonly (readonly [number, number])[]): SymbolPrimitive {
  return { kind: "polyline", points: points.map(([x, y]) => ({ x, y })) };
}

// The operator contacts of IEC 60617, one per table row: the position (limit) switch is a make
// contact with the position mark on its blade, the key switch a make contact with the key and the
// detent, and the emergency stop a break contact (closed while armed) with the mushroom head and
// the detent. Their pins stay at (-1, 0) and (1, 0).
function contact(
  typeId: "limit_switch" | "emergency_stop" | "key_switch",
): SymbolDefinition {
  const drawn: NonNullable<SymbolDefinition["drawn"]> = (state) => {
    const closed =
      state?.kind === "limitSwitch"
        ? state.position === "pressed"
        : state?.kind === "emergencyStop"
          ? state.position === "armed"
          : state?.kind === "keySwitch"
            ? state.position === "on"
            : typeId === "emergency_stop";
    const blade = contactBlade(
      typeId === "emergency_stop" ? "break" : "make",
      closed,
    );
    return lying([
      ...blade.marks,
      ...(typeId === "limit_switch"
        ? [positionMark(blade.middle)]
        : actuator(typeId === "key_switch" ? "key" : "mushroom", blade.middle, {
            detent: true,
          })),
    ]);
  };
  return {
    typeId,
    pins: [
      { id: "p", local: { x: -1, y: 0 } },
      { id: "n", local: { x: 1, y: 0 } },
    ],
    operatingArea: { center: { x: 0, y: -0.7 }, radius: 0.55 },
    primitives: drawn(undefined),
    drawn,
  };
}

export const limitSwitchSymbol = contact("limit_switch");
export const emergencyStopSymbol = contact("emergency_stop");
export const keySwitchSymbol = contact("key_switch");

// The selector switch is the change-over contact with the off position of the table: a blade on
// a pivot that rests against either of two hooked contacts or stands between them, with the
// manual actuator and the detent on a dashed line. Pins: `com` (-2, 0), `throw1` (2, -1) and
// `throw2` (2, 1); standing, the common is at the bottom and the throws at the top.
const drawSelector: NonNullable<SymbolDefinition["drawn"]> = (
  state: DeviceState | undefined,
) => {
  const position = state?.kind === "selectorSwitch" ? state.position : "center";
  const pivot: [number, number] = [0, 0.6];
  const tip: [number, number] =
    position === "left"
      ? [-0.7, -0.6]
      : position === "right"
        ? [0.7, -0.6]
        : [0, -0.3];
  const middle: [number, number] = [tip[0] / 2, (pivot[1] + tip[1]) / 2];
  return lying([
    line([
      [0, 2],
      [0, pivot[1]],
    ]),
    line([
      [-1, -2],
      [-1, -0.6],
      [-0.7, -0.6],
    ]),
    line([
      [1, -2],
      [1, -0.6],
      [0.7, -0.6],
    ]),
    line([pivot, tip]),
    { kind: "circle", center: { x: pivot[0], y: pivot[1] }, radius: 0.08 },
    line([
      [-1.2, middle[1] - 0.28],
      [-1.2, middle[1] + 0.28],
    ]),
    ...dashes([-1.2, middle[1]], middle),
    line([
      [-0.92, middle[1]],
      [-0.82, middle[1] + 0.16],
      [-0.72, middle[1]],
    ]),
  ]);
};
export const selectorSwitchSymbol: SymbolDefinition = {
  typeId: "selector_switch",
  pins: [
    { id: "com", local: { x: -2, y: 0 } },
    { id: "throw1", local: { x: 2, y: -1 } },
    { id: "throw2", local: { x: 2, y: 1 } },
  ],
  primitives: drawSelector(undefined),
  drawn: drawSelector,
};

type Mark = readonly [number, number];

/**
 * The change-over contact of the IEC table with an actuator: a blade on the pivot `com`, two
 * contacts at the top (standing) that it rests against, the actuator joined to the middle of the
 * blade by a dashed line. Turned to lie between the pins `com` (-2, 0), `throw1` (2, -1) and
 * `throw2` (2, 1). The left stem is `throw1`.
 */
function changeoverDrawing(options: {
  readonly onLeft: boolean;
  readonly hookOnLeft: boolean;
  readonly actuator: "manual" | "push";
  readonly detent: boolean;
  readonly pressedBy?: number;
}): readonly SymbolPrimitive[] {
  const pivot: Mark = [0, 0.6];
  const leftEnd: Mark = options.hookOnLeft ? [-0.7, -0.6] : [-1, -0.6];
  const tip: Mark = options.onLeft ? leftEnd : [0.7, -0.6];
  const middle: Mark = [tip[0] / 2, (pivot[1] + tip[1]) / 2];
  return lying([
    line([
      [0, 2],
      [0, pivot[1]],
    ]),
    options.hookOnLeft
      ? line([
          [-1, -2],
          [-1, -0.6],
          [-0.7, -0.6],
        ])
      : line([
          [-1, -2],
          [-1, -0.6],
        ]),
    line([
      [1, -2],
      [1, -0.6],
      [0.7, -0.6],
    ]),
    line([pivot, tip]),
    ...actuator(options.actuator, middle, {
      detent: options.detent,
      x: -1.45 + (options.pressedBy ?? 0),
    }),
  ]);
}

const changeoverPins = [
  { id: "com" as const, local: { x: -2, y: 0 } },
  { id: "throw1" as const, local: { x: 2, y: -1 } },
  { id: "throw2" as const, local: { x: 2, y: 1 } },
];

const drawChangeoverSwitch: NonNullable<SymbolDefinition["drawn"]> = (
  state: DeviceState | undefined,
) =>
  changeoverDrawing({
    onLeft: !(state?.kind === "selectorSwitch" && state.position === "right"),
    hookOnLeft: true,
    actuator: "manual",
    detent: true,
  });

/**
 * The change-over switch (Umschalter, IEC 60617): latching, two positions, the manual actuator
 * and the detent. The blade rests against `throw1` (left) or `throw2` (right), as reported.
 */
export const changeoverSwitchSymbol: SymbolDefinition = {
  typeId: "switch_changeover",
  pins: changeoverPins,
  primitives: drawChangeoverSwitch(undefined),
  drawn: drawChangeoverSwitch,
  operatingArea: { center: { x: 0, y: -1 }, radius: 1 },
};

const drawChangeoverPushButton: NonNullable<SymbolDefinition["drawn"]> = (
  state: DeviceState | undefined,
) => {
  const pressed = state?.kind === "limitSwitch" && state.position === "pressed";
  return changeoverDrawing({
    onLeft: pressed,
    hookOnLeft: false,
    actuator: "push",
    detent: false,
    pressedBy: pressed ? 0.3 : 0,
  });
};

/**
 * The change-over push button (Wechsler-Taster): spring return. `throw1` is the normally open
 * contact, joined to `com` while the button is pressed; `throw2`, with the hook, is the normally
 * closed one, which the blade rests against until then.
 */
export const pushButtonChangeoverSymbol: SymbolDefinition = {
  typeId: "push_button_changeover",
  pins: changeoverPins,
  primitives: drawChangeoverPushButton(undefined),
  drawn: drawChangeoverPushButton,
  operatingArea: { center: { x: 0, y: -1 }, radius: 1 },
};

import type { SymbolDefinition, SymbolPrimitive } from "./types";

function line(points: readonly (readonly [number, number])[]): SymbolPrimitive {
  return { kind: "polyline", points: points.map(([x, y]) => ({ x, y })) };
}

type TimeRelayTypeId =
  | "relay_on_delay"
  | "relay_off_delay"
  | "relay_pulse_on"
  | "relay_pulse_off"
  | "relay_on_off_delay"
  | "relay_flasher"
  | "relay_control_off_delay"
  | "relay_control_pulse";

type Points = readonly (readonly [number, number])[];

/** The function mark inside the coil box. The pulse, combined, flasher and control input marks are interim until issue 500. */
const MARKS: Readonly<Record<TimeRelayTypeId, readonly Points[]>> = {
  relay_on_delay: [
    [
      [-0.35, -2.3],
      [0, -2.3],
      [0, -1.75],
      [0.5, -1.75],
    ],
  ],
  relay_off_delay: [
    [
      [-0.35, -2.3],
      [0, -2.3],
      [0, -1.75],
      [-0.5, -1.75],
    ],
  ],
  relay_pulse_on: [
    [
      [-0.6, -1.75],
      [-0.3, -1.75],
      [-0.3, -2.3],
      [0.3, -2.3],
      [0.3, -1.75],
      [0.6, -1.75],
    ],
  ],
  relay_pulse_off: [
    [
      [-0.6, -2.3],
      [-0.3, -2.3],
      [-0.3, -1.75],
      [0.3, -1.75],
      [0.3, -2.3],
      [0.6, -2.3],
    ],
  ],
  relay_on_off_delay: [
    [
      [-0.5, -1.75],
      [0.5, -1.75],
    ],
    [
      [0, -2.3],
      [0, -1.75],
    ],
  ],
  relay_flasher: [
    [
      [-0.6, -1.75],
      [-0.4, -1.75],
      [-0.4, -2.3],
      [-0.2, -2.3],
      [-0.2, -1.75],
      [0.2, -1.75],
      [0.2, -2.3],
      [0.4, -2.3],
      [0.4, -1.75],
      [0.6, -1.75],
    ],
  ],
  relay_control_off_delay: [
    [
      [-0.35, -2.3],
      [0, -2.3],
      [0, -1.75],
      [-0.5, -1.75],
    ],
  ],
  relay_control_pulse: [
    [
      [-0.6, -1.75],
      [-0.3, -1.75],
      [-0.3, -2.3],
      [0.3, -2.3],
      [0.3, -1.75],
      [0.6, -1.75],
    ],
  ],
};

function symbol(typeId: TimeRelayTypeId): SymbolDefinition {
  const hasControl =
    typeId === "relay_control_off_delay" || typeId === "relay_control_pulse";
  function drawn(
    state: Parameters<NonNullable<SymbolDefinition["drawn"]>>[0],
  ): readonly SymbolPrimitive[] {
    const picked =
      (state?.kind === "relayOnDelay" ||
        state?.kind === "relayOffDelay" ||
        state?.kind === "relayPulseOn" ||
        state?.kind === "relayPulseOff" ||
        state?.kind === "relayOnOffDelay" ||
        state?.kind === "relayFlasher" ||
        state?.kind === "relayControlOffDelay" ||
        state?.kind === "relayControlPulse") &&
      state.outputOn;
    return [
      line([
        [-3, -2],
        [-1, -2],
      ]),
      line([
        [1, -2],
        [3, -2],
      ]),
      line([
        [-1, -2.5],
        [1, -2.5],
        [1, -1.5],
        [-1, -1.5],
        [-1, -2.5],
      ]),
      ...MARKS[typeId].map(line),
      // The control input enters the coil box from below.
      ...(hasControl
        ? [
            line([
              [-3, -1],
              [0, -1],
              [0, -1.5],
            ]),
          ]
        : []),
      line([
        [-3, 0],
        [-0.75, 0],
        [0.75, picked ? 0 : -0.5],
      ]),
      line([
        [0.75, 0],
        [3, 0],
      ]),
      line([
        [-3, 2],
        [-0.75, 2],
        [0.75, picked ? 1.5 : 2],
      ]),
      line([
        [0.75, 2],
        [3, 2],
      ]),
    ];
  }
  return {
    typeId,
    pins: [
      { id: "a1", local: { x: -3, y: -2 } },
      { id: "a2", local: { x: 3, y: -2 } },
      { id: "no1", local: { x: -3, y: 0 } },
      { id: "no2", local: { x: 3, y: 0 } },
      { id: "nc1", local: { x: -3, y: 2 } },
      { id: "nc2", local: { x: 3, y: 2 } },
      ...(hasControl ? [{ id: "b1" as const, local: { x: -3, y: -1 } }] : []),
    ],
    primitives: drawn(undefined),
    drawn,
  };
}

export const onDelayRelaySymbol = symbol("relay_on_delay");
export const offDelayRelaySymbol = symbol("relay_off_delay");
export const pulseOnRelaySymbol = symbol("relay_pulse_on");
export const pulseOffRelaySymbol = symbol("relay_pulse_off");
export const onOffDelayRelaySymbol = symbol("relay_on_off_delay");
export const flasherRelaySymbol = symbol("relay_flasher");
export const controlOffDelayRelaySymbol = symbol("relay_control_off_delay");
export const controlPulseRelaySymbol = symbol("relay_control_pulse");

/** Two make contacts, star above delta. The mark in the coil box is interim until issue 500. */
function starDeltaDrawn(
  state: Parameters<NonNullable<SymbolDefinition["drawn"]>>[0],
): readonly SymbolPrimitive[] {
  const timer = state?.kind === "relayStarDelta" ? state : undefined;
  const contact = (y: number, closed: boolean): readonly SymbolPrimitive[] => [
    line([
      [-3, y],
      [-0.75, y],
      [0.75, closed ? y : y - 0.5],
    ]),
    line([
      [0.75, y],
      [3, y],
    ]),
  ];
  return [
    line([
      [-3, -2],
      [-1, -2],
    ]),
    line([
      [1, -2],
      [3, -2],
    ]),
    line([
      [-1, -2.5],
      [1, -2.5],
      [1, -1.5],
      [-1, -1.5],
      [-1, -2.5],
    ]),
    line([
      [-0.6, -2.3],
      [-0.35, -2],
      [-0.1, -2.3],
    ]),
    line([
      [-0.35, -2],
      [-0.35, -1.7],
    ]),
    line([
      [0.1, -1.7],
      [0.35, -2.3],
      [0.6, -1.7],
      [0.1, -1.7],
    ]),
    ...contact(0, timer?.starOn === true),
    ...contact(2, timer?.deltaOn === true),
  ];
}

export const starDeltaRelaySymbol: SymbolDefinition = {
  typeId: "relay_star_delta",
  pins: [
    { id: "a1", local: { x: -3, y: -2 } },
    { id: "a2", local: { x: 3, y: -2 } },
    { id: "star1", local: { x: -3, y: 0 } },
    { id: "star2", local: { x: 3, y: 0 } },
    { id: "delta1", local: { x: -3, y: 2 } },
    { id: "delta2", local: { x: 3, y: 2 } },
  ],
  primitives: starDeltaDrawn(undefined),
  drawn: starDeltaDrawn,
};

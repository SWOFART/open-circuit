import type { DeviceState } from "../generated/DeviceState";
import { pmdcMotorSymbol } from "./motor";
import { exposedPartSymbol } from "./protection";
import { pushButtonNcSymbol, pushButtonNoSymbol } from "./pushButton";
import { relaySpdtSymbol } from "./relay";
import { switchSpstSymbol } from "./switch";
import { inductionMotorThreePhaseSymbol } from "./threePhase";
import type { SymbolDefinition, SymbolPrimitive } from "./types";

const line = (...points: readonly [number, number][]): SymbolPrimitive => ({
  kind: "polyline",
  points: points.map(([x, y]) => ({ x, y })),
});

export const gostExposedPart: SymbolDefinition = {
  ...exposedPartSymbol,
  // GOST 2.721-74, Table 6б item 4. The housing is a touch-voltage target.
  primitives: [
    line([0, -2], [0, -0.4]),
    line([-0.7, -0.4], [0.7, -0.4]),
    line([-0.5, -0.4], [-0.78, 0.07]),
    line([0, -0.4], [-0.28, 0.07]),
    line([0.5, -0.4], [0.22, 0.07]),
  ],
};

// GOST 2.755-87 §1.3: a moving blade approaches the fixed make contact,
// or touches the crossbar of a break contact at rest.
function contact(closed: boolean, normallyClosed: boolean): SymbolPrimitive[] {
  const height = normallyClosed ? -0.37 : 0;
  return [
    line([-1, 0], [-0.5, 0]),
    line([0.5, height], [0.68, height], [0.68, 0], [1, 0]),
    line([-0.5, 0], closed ? [0.5, height] : [0.32, -0.57]),
    ...(normallyClosed ? [line([0.5, -0.53], [0.5, -0.22])] : []),
  ];
}

function latchingSwitch(state: DeviceState | undefined): SymbolPrimitive[] {
  return [
    ...contact(state?.kind === "switch" && state.position === "closed", false),
    // Table 1, item 8: no automatic return.
    { kind: "circle", center: { x: 0.62, y: -0.2 }, radius: 0.075 },
    line([0.62, -0.125], [0.62, 0]),
  ];
}

export const gostSwitch: SymbolDefinition = {
  ...switchSpstSymbol,
  primitives: latchingSwitch(undefined),
  drawn: latchingSwitch,
};

function pushButton(
  normallyClosed: boolean,
  state: DeviceState | undefined,
): SymbolPrimitive[] {
  const pressed = state?.kind === "pushButton" && state.position === "pressed";
  const closed =
    state?.kind === "pushButton" ? state.conducting : normallyClosed;
  const bladeY = closed ? (normallyClosed ? -0.185 : 0) : -0.348;
  const capY = pressed ? -0.73 : -1;
  return [
    ...contact(closed, normallyClosed),
    line([0, bladeY], [0, -0.52]),
    line([0, -0.62], [0, capY]),
    line([-0.21, capY], [0.21, capY]),
  ];
}

export const gostPushButtonNo: SymbolDefinition = {
  ...pushButtonNoSymbol,
  primitives: pushButton(false, undefined),
  drawn: (state) => pushButton(false, state),
};

export const gostPushButtonNc: SymbolDefinition = {
  ...pushButtonNcSymbol,
  primitives: pushButton(true, undefined),
  drawn: (state) => pushButton(true, state),
};

const gostRelayStatic: SymbolDefinition = {
  ...relaySpdtSymbol,
  // GOST 2.756-76, Table 1 item 1 (coil), and GOST 2.755-87 §1.3 (changeover).
  primitives: [
    line([-3, -1], [-1.5, -1], [-1.5, -0.54]),
    line([-3, 1], [-1.5, 1], [-1.5, 0.54]),
    line(
      [-2.32, -0.54],
      [-0.68, -0.54],
      [-0.68, 0.54],
      [-2.32, 0.54],
      [-2.32, -0.54],
    ),
    line([-0.68, 0], [-0.38, 0]),
    line([-0.18, 0], [0.12, 0]),
    line([0.32, 0], [0.62, 0]),
    line([1, 0], [1.55, 0], [2.4, 0.55]),
    line([2.28, 0.72], [2.52, 0.38]),
    line([2.4, 0.55], [2.4, 1], [3, 1]),
    line([2.4, -0.4], [2.4, -1], [3, -1]),
  ],
};

// The GOST relay is a static drawing: it must not take on the state-following drawing of the
// IEC relay it is built on.
export const gostRelay: SymbolDefinition = {
  ...gostRelayStatic,
  drawn: () => gostRelayStatic.primitives,
};

export const gostPmdcMotor: SymbolDefinition = {
  ...pmdcMotorSymbol,
  // GOST 2.722-68, Table 2 item 18: permanent-magnet field below the machine.
  primitives: [
    ...pmdcMotorSymbol.primitives,
    line(
      [-0.45, 0.85],
      [-0.45, 1.15],
      [0.45, 1.15],
      [0.45, 0.85],
      [0.29, 0.85],
      [0.29, 1],
      [-0.29, 1],
      [-0.29, 0.85],
      [-0.45, 0.85],
    ),
  ],
};

export const gostInductionMotor: SymbolDefinition = {
  ...inductionMotorThreePhaseSymbol,
  // GOST 2.722-68, Table 2 item 2, Form II: three open stator windings and the
  // squirrel-cage rotor. The six leads route to the existing terminal board.
  primitives: [
    { kind: "circle", center: { x: 0, y: 0.5 }, radius: 1.25 },
    line([-0.5, 0.5], [-0.5, -0.12], [0, 0.27], [0.5, -0.12], [0.5, 0.5]),
    line(
      [-0.51, 0.73],
      [-0.26, 0.73],
      [-0.39, 0.92],
      [-0.25, 1],
      [-0.29, 1.12],
      [-0.53, 1.12],
    ),
    line(
      [-0.04, 0.96],
      [0.11, 0.83],
      [0.25, 0.83],
      [0.44, 1.03],
      [0.58, 1.03],
      [0.73, 0.9],
    ),
    line(
      [-2, -3],
      [-2.05, -1.5],
      [-1.92, -1.37],
      [-2.05, -1.23],
      [-1.92, -1.09],
      [-2.05, -0.95],
      [-1.92, -0.81],
      [-1.9, -0.51],
      [-1.9, 2.4],
      [0, 2.4],
      [0, 3],
    ),
    line(
      [0, -3],
      [0, -2.69],
      [0.17, -2.54],
      [0, -2.39],
      [0.17, -2.24],
      [0, -2.09],
      [0.17, -1.94],
      [0, -1.79],
      [1.5, -1.79],
      [1.5, 2.65],
      [2, 2.65],
      [2, 3],
    ),
    line(
      [2, -3],
      [2.05, -1.5],
      [2.18, -1.37],
      [2.05, -1.23],
      [2.18, -1.09],
      [2.05, -0.95],
      [2.18, -0.81],
      [2.05, -0.67],
      [2.25, -0.5],
      [2.25, 2.1],
      [-2, 2.1],
      [-2, 3],
    ),
  ],
};

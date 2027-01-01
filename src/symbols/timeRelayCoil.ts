import type { ComponentSpec } from "../generated/ComponentSpec";
import type { ComponentTypeId } from "../generated/ComponentTypeId";
import type { SymbolDefinition, SymbolPrimitive } from "./types";

type Points = readonly (readonly [number, number])[];

function line(points: Points): SymbolPrimitive {
  return { kind: "polyline", points: points.map(([x, y]) => ({ x, y })) };
}

/**
 * The functions of a time relay coil in the order of its `function` parameter (1 to 7), each
 * named by the part with built-in contacts that behaves the same way.
 */
export const TIME_RELAY_FUNCTIONS = [
  { typeId: "relay_on_delay", name: "On delay" },
  { typeId: "relay_off_delay", name: "Off delay" },
  { typeId: "relay_on_off_delay", name: "On and off delay" },
  { typeId: "relay_pulse_on", name: "Pulse when energized" },
  { typeId: "relay_pulse_off", name: "Pulse on release" },
  { typeId: "relay_flasher", name: "Flasher" },
  { typeId: "relay_star_delta", name: "Star-delta" },
] as const satisfies readonly {
  typeId: ComponentTypeId;
  name: string;
}[];

/**
 * The type that says how a part behaves: the function of a time relay coil, and the part's
 * own type for everything else.
 */
export function functionTypeOf(
  component: Pick<ComponentSpec, "typeId" | "parameters">,
): ComponentTypeId {
  if (component.typeId !== "time_relay_coil") return component.typeId;
  const index = (component.parameters as { function?: number }).function ?? 1;
  return TIME_RELAY_FUNCTIONS[index - 1]?.typeId ?? "relay_on_delay";
}

const box = (left: number, right: number): SymbolPrimitive =>
  line([
    [left, -0.3],
    [right, -0.3],
    [right, 0.3],
    [left, 0.3],
    [left, -0.3],
  ]);

/** The crossed field of an on-delay coil, to the left of the coil box. */
const crossed = (left: number): readonly SymbolPrimitive[] => [
  box(left, left + 0.35),
  line([
    [left, -0.3],
    [left + 0.35, 0.3],
  ]),
  line([
    [left, 0.3],
    [left + 0.35, -0.3],
  ]),
];

/** The solid field of an off-delay coil, filled with close lines. */
const solid = (left: number): readonly SymbolPrimitive[] => [
  box(left, left + 0.35),
  ...[0.05, 0.1, 0.15, 0.2, 0.25, 0.3].map((offset) =>
    line([
      [left + offset, -0.3],
      [left + offset, 0.3],
    ]),
  ),
];

/** A glyph inside the coil box, as points of a 0.8 by 0.3 field around its centre. */
const glyph = (points: Points): SymbolPrimitive => line(points);

/** The mark that tells the function on the coil of a time relay. */
export function timeRelayCoilMark(
  typeId: ComponentTypeId,
): readonly SymbolPrimitive[] {
  switch (typeId) {
    case "relay_on_delay":
      return crossed(-0.95);
    case "relay_off_delay":
      return solid(-0.95);
    case "relay_on_off_delay":
      return [...solid(-1.3), ...crossed(-0.95)];
    case "relay_pulse_on":
      return [
        glyph([
          [-0.4, 0.15],
          [-0.18, 0.15],
          [-0.18, -0.15],
          [0.18, -0.15],
          [0.18, 0.15],
          [0.4, 0.15],
        ]),
      ];
    case "relay_pulse_off":
      return [
        glyph([
          [-0.4, -0.15],
          [-0.18, -0.15],
          [-0.18, 0.15],
          [0.18, 0.15],
          [0.18, -0.15],
          [0.4, -0.15],
        ]),
      ];
    case "relay_flasher":
      return [
        glyph([
          [-0.45, 0.15],
          [-0.3, 0.15],
          [-0.3, -0.15],
          [-0.1, -0.15],
          [-0.1, 0.15],
          [0.1, 0.15],
          [0.1, -0.15],
          [0.3, -0.15],
          [0.3, 0.15],
          [0.45, 0.15],
        ]),
      ];
    case "relay_star_delta":
      return [
        line([
          [-0.35, -0.16],
          [-0.22, 0],
          [-0.09, -0.16],
        ]),
        line([
          [-0.22, 0],
          [-0.22, 0.17],
        ]),
        line([
          [0.09, 0.15],
          [0.37, 0.15],
          [0.23, -0.15],
          [0.09, 0.15],
        ]),
      ];
    default:
      return [];
  }
}

const base: readonly SymbolPrimitive[] = [
  line([
    [0, -1],
    [0, -0.3],
  ]),
  line([
    [0, 0.3],
    [0, 1],
  ]),
  box(-0.6, 0.6),
  { kind: "text", text: "A1", position: { x: 0.45, y: -0.75 }, height: 0.3 },
  { kind: "text", text: "A2", position: { x: 0.45, y: 0.75 }, height: 0.3 },
];

/** An energized coil shows a second box just inside its outline. */
const energizedMark = line([
  [-0.53, -0.23],
  [0.53, -0.23],
  [0.53, 0.23],
  [-0.53, 0.23],
  [-0.53, -0.23],
]);

/** A small coil like the control coil. The scene adds the mark of the chosen function. */
export const timeRelayCoilSymbol: SymbolDefinition = {
  typeId: "time_relay_coil",
  pins: [
    { id: "a1", local: { x: 0, y: -1 } },
    { id: "a2", local: { x: 0, y: 1 } },
  ],
  primitives: base,
  drawn: (state) =>
    state && "energized" in state && state.energized
      ? [...base, energizedMark]
      : base,
};

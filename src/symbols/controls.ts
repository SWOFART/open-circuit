import type { SymbolDefinition, SymbolPrimitive } from "./types";

const line = (...coordinates: [number, number][]): SymbolPrimitive => ({
  kind: "polyline",
  points: coordinates.map(([x, y]) => ({ x, y })),
});

export const controlCoilSymbol: SymbolDefinition = {
  typeId: "control_coil",
  pins: [
    { id: "a1", local: { x: -2, y: 0 } },
    { id: "a2", local: { x: 2, y: 0 } },
  ],
  // A compact rectangle with short stubs, at the scale of the resistor.
  primitives: [
    line([-2, 0], [-1, 0]),
    line([1, 0], [2, 0]),
    line([-1, -0.5], [1, -0.5], [1, 0.5], [-1, 0.5], [-1, -0.5]),
  ],
};

export const gostControlCoilSymbol: SymbolDefinition = {
  ...controlCoilSymbol,
  primitives: [...controlCoilSymbol.primitives, line([-0.5, 0.3], [0.5, -0.3])],
};

type ContactType =
  "driven_contact_no" | "driven_contact_nc" | "driven_contact_changeover";

export function drivenContactSymbol(
  typeId: ContactType,
  gost = false,
): SymbolDefinition {
  const hasNo = typeId !== "driven_contact_nc";
  const hasNc = typeId !== "driven_contact_no";
  const noY = hasNc ? -1 : 0;
  const ncY = hasNo ? 1 : 0;
  const draw = (picked: boolean): readonly SymbolPrimitive[] => {
    const bladeY = picked ? (hasNo ? noY : -0.6) : hasNc ? ncY : -0.6;
    return [
      line([-2, 0], [-0.85, 0], [0.8, bladeY]),
      ...(hasNo ? [line([0.8, noY], [2, noY])] : []),
      ...(hasNc ? [line([0.8, ncY], [2, ncY])] : []),
      ...(gost
        ? []
        : [
            {
              kind: "circle" as const,
              center: { x: -0.85, y: 0 },
              radius: 0.09,
            },
          ]),
    ];
  };
  return {
    typeId,
    pins: [
      { id: "common", local: { x: -2, y: 0 } },
      ...(hasNo
        ? [{ id: "normally_open" as const, local: { x: 2, y: noY } }]
        : []),
      ...(hasNc
        ? [{ id: "normally_closed" as const, local: { x: 2, y: ncY } }]
        : []),
    ],
    primitives: draw(false),
    drawn: (state) => draw(state?.kind === "relay" && state.state === "picked"),
  };
}

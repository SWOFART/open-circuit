import type { SymbolDefinition, SymbolPrimitive } from "./types";

const line = (...coordinates: [number, number][]): SymbolPrimitive => ({
  kind: "polyline",
  points: coordinates.map(([x, y]) => ({ x, y })),
});

export const controlCoilSymbol: SymbolDefinition = {
  typeId: "control_coil",
  pins: [
    { id: "a1", local: { x: -3, y: 0 } },
    { id: "a2", local: { x: 3, y: 0 } },
  ],
  primitives: [
    line([-3, 0], [-1.15, 0]),
    line([1.15, 0], [3, 0]),
    line(
      [-1.15, -0.65],
      [1.15, -0.65],
      [1.15, 0.65],
      [-1.15, 0.65],
      [-1.15, -0.65],
    ),
  ],
};

export const gostControlCoilSymbol: SymbolDefinition = {
  ...controlCoilSymbol,
  primitives: [
    ...controlCoilSymbol.primitives,
    line([-0.65, 0.45], [0.65, -0.45]),
  ],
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
    const bladeY = picked ? (hasNo ? noY : -0.85) : hasNc ? ncY : -0.85;
    return [
      line([-3, 0], [-1.25, 0], [1.2, bladeY]),
      ...(hasNo ? [line([1.2, noY], [3, noY])] : []),
      ...(hasNc ? [line([1.2, ncY], [3, ncY])] : []),
      ...(gost
        ? []
        : [
            {
              kind: "circle" as const,
              center: { x: -1.25, y: 0 },
              radius: 0.09,
            },
          ]),
    ];
  };
  return {
    typeId,
    pins: [
      { id: "common", local: { x: -3, y: 0 } },
      ...(hasNo
        ? [{ id: "normally_open" as const, local: { x: 3, y: noY } }]
        : []),
      ...(hasNc
        ? [{ id: "normally_closed" as const, local: { x: 3, y: ncY } }]
        : []),
    ],
    primitives: draw(false),
    drawn: (state) => draw(state?.kind === "relay" && state.state === "picked"),
  };
}

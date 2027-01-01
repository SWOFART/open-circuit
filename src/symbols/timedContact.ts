import type { ComponentTypeId } from "../generated/ComponentTypeId";
import type { SymbolPrimitive } from "./types";

type Points = readonly (readonly [number, number])[];

function line(points: Points): SymbolPrimitive {
  return { kind: "polyline", points: points.map(([x, y]) => ({ x, y })) };
}

const CENTRE_Y = 0.05;
const RADIUS = 0.3;
const GAP = 0.1;

/** The IEC delay arc. Its centre lies towards the movement that is delayed. */
function arc(x: number, centre: "left" | "right"): SymbolPrimitive {
  const side = centre === "right" ? -1 : 1;
  return line(
    [-90, -60, -30, 0, 30, 60, 90].map((degrees) => {
      const angle = (degrees * Math.PI) / 180;
      return [
        x + side * RADIUS * Math.cos(angle),
        CENTRE_Y + RADIUS * Math.sin(angle),
      ] as const;
    }),
  );
}

/** What the function of a relay without a plain delay looks like, above the linkage. */
const GLYPHS: Partial<Record<ComponentTypeId, Points>> = {
  relay_pulse_on: [
    [-0.3, 0],
    [-0.15, 0],
    [-0.15, -0.3],
    [0.15, -0.3],
    [0.15, 0],
    [0.3, 0],
  ],
  relay_pulse_off: [
    [-0.3, -0.3],
    [-0.15, -0.3],
    [-0.15, 0],
    [0.15, 0],
    [0.15, -0.3],
    [0.3, -0.3],
  ],
  relay_flasher: [
    [-0.3, 0],
    [-0.3, -0.3],
    [-0.1, -0.3],
    [-0.1, 0],
    [0.1, 0],
    [0.1, -0.3],
    [0.3, -0.3],
    [0.3, 0],
  ],
};

/**
 * The mark that a separately drawn contact carries when a time relay drives it (Stage 20
 * contract section 6): a double linkage line with the IEC delay arc, or the function glyph
 * for the pulse and flasher relays. A contact of a coil, or an unlinked one, has none.
 */
export function timedContactMark(
  contactType: ComponentTypeId,
  driverType: ComponentTypeId | undefined,
): readonly SymbolPrimitive[] {
  if (driverType === undefined || !contactType.startsWith("driven_contact_"))
    return [];
  const onDelay =
    driverType === "relay_on_delay" || driverType === "relay_on_off_delay";
  const offDelay =
    driverType === "relay_off_delay" ||
    driverType === "relay_on_off_delay" ||
    driverType === "relay_control_off_delay";
  const glyph =
    GLYPHS[
      driverType === "relay_control_pulse" ? "relay_pulse_on" : driverType
    ];
  if (!onDelay && !offDelay && !glyph) return [];

  // The change-over has a fixed stem to the left of its blade, so its mark stands further out.
  const x = contactType === "driven_contact_changeover" ? -1.7 : -0.9;
  // A break contact moves the other way when its relay picks up.
  const picked = contactType === "driven_contact_nc" ? "left" : "right";
  const released = picked === "left" ? "right" : "left";
  // The lines start on the arc, which bulges away from x; with both arcs they start on the
  // nearer one, and without an arc at x itself.
  const reach = Math.sqrt(RADIUS * RADIUS - GAP * GAP);
  const arcs: ("left" | "right")[] = [];
  if (onDelay) arcs.push(picked);
  if (offDelay) arcs.push(released);
  const from = arcs.includes("left")
    ? x + reach
    : arcs.includes("right")
      ? x - reach
      : x;
  const linkage = [-GAP, GAP].map((offset) =>
    line([
      [from, CENTRE_Y + offset],
      [-0.2, CENTRE_Y + offset],
    ]),
  );
  return [
    ...linkage,
    ...arcs.map((centre) => arc(x, centre)),
    ...(glyph
      ? [line(glyph.map(([gx, gy]) => [x + gx, gy - 0.2] as const))]
      : []),
  ];
}

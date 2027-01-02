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

/**
 * The wiping (momentary) contact of a pulse relay: a barb at the tip of the fixed make contact,
 * pointing to one side for a pulse on pick-up and to the other for a pulse on release.
 */
function barb(x: number, side: "left" | "right"): SymbolPrimitive {
  return line([
    [x, -0.35],
    [x + (side === "left" ? -0.2 : 0.2), -0.7],
  ]);
}

/**
 * The mark that a separately drawn contact carries when a time relay drives it (Stage 20
 * contract section 6): a double linkage line with the delay arc, or the barb of a wiping contact
 * for the pulse relays. The shapes are those of the German Wikipedia list of circuit symbols
 * (docs/symbols/SOURCES.md), which has none for a flasher. A contact of a coil, of a flasher, or
 * an unlinked one, has no mark.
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
  const wiping =
    driverType === "relay_pulse_on" || driverType === "relay_control_pulse"
      ? "left"
      : driverType === "relay_pulse_off"
        ? "right"
        : undefined;
  if (wiping) {
    // Only a make contact is drawn wiping; its fixed stem is to the right in a change-over.
    if (contactType === "driven_contact_nc") return [];
    return [barb(contactType === "driven_contact_changeover" ? 1 : 0, wiping)];
  }
  if (!onDelay && !offDelay) return [];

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
  const from =
    arcs.length === 2
      ? x + RADIUS - reach
      : arcs.includes("left")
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
  // Two arcs stand back to back, ")(", and meet where the linkage starts.
  const both = arcs.length === 2;
  const centreOf = (centre: "left" | "right") =>
    both ? x + (centre === "left" ? -RADIUS : RADIUS) : x;
  return [...linkage, ...arcs.map((centre) => arc(centreOf(centre), centre))];
}

import type { ComponentSpec } from "../generated/ComponentSpec";
import type { DistributedSourceTerminals } from "../generated/DistributedSourceTerminals";
import type { GridPoint } from "../generated/GridPoint";
import type { Schematic } from "../generated/Schematic";
import type { StableId } from "../generated/StableId";

// The separate supply terminals of docs/contracts/distributed-supply-and-controls.md
// ("Separate supply terminals"): a distributed source stores a point for every terminal, and
// a terminal that has not been placed is parked far outside any sheet, on a point of its own.

export type TerminalName = "l1" | "l2" | "l3" | "n";

export const TERMINAL_NAMES: readonly TerminalName[] = ["l1", "l2", "l3", "n"];

/** The parking region: `x <= PARKING_LIMIT` is outside every sheet. */
export const PARKING_LIMIT = -1_000_000;

export const isParked = (point: GridPoint): boolean => point.x <= PARKING_LIMIT;

/** The terminal points of a source, by name, for the terminals it has. */
export function terminalEntries(
  terminals: DistributedSourceTerminals,
): [TerminalName, GridPoint][] {
  return TERMINAL_NAMES.flatMap((name) => {
    const point = terminals[name];
    return point === undefined
      ? []
      : [[name, point] as [TerminalName, GridPoint]];
  });
}

/** The terminals of the source that are placed, that is, not parked. */
export const placedTerminals = (
  terminals: DistributedSourceTerminals,
): TerminalName[] =>
  terminalEntries(terminals).flatMap(([name, point]) =>
    isParked(point) ? [] : [name],
  );

const keyOf = (point: GridPoint) => `${point.x},${point.y}`;

/** `count` distinct parking points that no terminal of the document uses. */
export function freeParkingPoints(
  schematic: Schematic,
  count: number,
): GridPoint[] {
  const used = new Set<string>();
  for (const part of schematic.components) {
    const terminals = (
      part as { distributedTerminals?: DistributedSourceTerminals }
    ).distributedTerminals;
    if (terminals !== undefined) {
      for (const [, point] of terminalEntries(terminals))
        used.add(keyOf(point));
    }
  }
  const points: GridPoint[] = [];
  for (let slot = 0; points.length < count; slot += 1) {
    const point = { x: PARKING_LIMIT - slot, y: 0 };
    if (!used.has(keyOf(point))) points.push(point);
  }
  return points;
}

/** A parking point that no terminal of the document uses. */
export const freeParkingPoint = (schematic: Schematic): GridPoint =>
  freeParkingPoints(schematic, 1)[0]!;

/**
 * The terminals of a source with each parked one moved to a parking point of its own, so a
 * copy of a source never shares a parked point with the original (a shared point would join
 * their open pins into one node).
 */
export function reparked(
  schematic: Schematic,
  terminals: DistributedSourceTerminals,
): DistributedSourceTerminals {
  const parked = terminalEntries(terminals).filter(([, point]) =>
    isParked(point),
  );
  const fresh = freeParkingPoints(schematic, parked.length);
  const result: DistributedSourceTerminals = {
    l1: { ...terminals.l1 },
    l2: { ...terminals.l2 },
    l3: { ...terminals.l3 },
    ...(terminals.n === undefined ? {} : { n: { ...terminals.n } }),
  };
  parked.forEach(([name], index) => {
    result[name] = fresh[index]!;
  });
  return result;
}

/**
 * How many things of the drawing lie in the parking region, other than parked terminals. The
 * editor refuses an edit that makes this number grow.
 */
export function objectsInParkingRegion(schematic: Schematic): number {
  const inside = (point: GridPoint) => isParked(point);
  let count = 0;
  for (const part of schematic.components as ComponentSpec[]) {
    if (inside(part.position)) count += 1;
  }
  for (const wire of schematic.wires) {
    count += wire.points.filter(inside).length;
  }
  for (const junction of schematic.junctions) {
    if (inside(junction.position)) count += 1;
  }
  for (const marker of schematic.referenceMarkers) {
    if (inside(marker.position)) count += 1;
  }
  for (const rail of schematic.rails) {
    if (inside(rail.start) || inside(rail.end)) count += 1;
  }
  return count;
}

/**
 * The identity a placed terminal has on the canvas: the id of its source and its name, so that
 * one terminal can be selected, moved and deleted on its own (the selection model keeps one id
 * per object).
 */
export const terminalOwnerId = (
  sourceId: StableId,
  terminal: TerminalName,
): StableId => `${sourceId}#${terminal}`;

export function parseTerminalOwnerId(
  id: string,
): { sourceId: StableId; terminal: TerminalName } | null {
  const at = id.lastIndexOf("#");
  if (at < 0) return null;
  const terminal = id.slice(at + 1) as TerminalName;
  return TERMINAL_NAMES.includes(terminal)
    ? { sourceId: id.slice(0, at), terminal }
    : null;
}

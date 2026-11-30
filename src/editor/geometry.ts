import { isParked } from "./supplyTerminals";
import type { ComponentSpec } from "../generated/ComponentSpec";
import type { DistributedSourceTerminals } from "../generated/DistributedSourceTerminals";
import type { GeometryEnvelope } from "../generated/GeometryEnvelope";
import type { GridPoint } from "../generated/GridPoint";
import type { PinId } from "../generated/PinId";
import type { ResolvedPinPosition } from "../generated/ResolvedPinPosition";
import type { Schematic } from "../generated/Schematic";
import { symbolFor, type LocalPoint, type SymbolRegistry } from "../symbols";

export type Rotation = ComponentSpec["rotationDeg"];

// `n + 0` turns -0 into +0 so results compare equal to plain integers.
function normalizeZero(value: number): number {
  return value + 0;
}

/**
 * Rotates a local vector clockwise in screen coordinates (x right, y down),
 * exactly as specified in docs/contracts/stage-1.md section 2.1.
 */
export function rotateLocal(point: LocalPoint, rotation: Rotation): LocalPoint {
  const { x: u, y: v } = point;

  switch (rotation) {
    case 0:
      return { x: normalizeZero(u), y: normalizeZero(v) };
    case 90:
      return { x: normalizeZero(-v), y: normalizeZero(u) };
    case 180:
      return { x: normalizeZero(-u), y: normalizeZero(-v) };
    case 270:
      return { x: normalizeZero(v), y: normalizeZero(-u) };
  }
}

/**
 * Maps a symbol-local point to world coordinates for a placed component. A mirrored part is
 * flipped about the vertical axis of its symbol first, `(x, y)` to `(-x, y)`, and then rotated
 * (docs/contracts/stage-16-editor-improvements.md section 5.2).
 */
export function toWorld(
  local: LocalPoint,
  component: Pick<ComponentSpec, "position" | "rotationDeg" | "mirrored">,
): LocalPoint {
  const flipped =
    component.mirrored === true
      ? { x: normalizeZero(-local.x), y: local.y }
      : local;
  const rotated = rotateLocal(flipped, component.rotationDeg);

  return {
    x: normalizeZero(rotated.x + component.position.x),
    y: normalizeZero(rotated.y + component.position.y),
  };
}

function toGridPoint(point: LocalPoint, description: string): GridPoint {
  if (!Number.isInteger(point.x) || !Number.isInteger(point.y)) {
    throw new Error(`${description} does not land on an integer grid point.`);
  }

  return { x: point.x, y: point.y };
}

export function isDistributedSource(
  component: ComponentSpec,
): component is Extract<
  ComponentSpec,
  { typeId: "three_phase_source_star" | "three_phase_source_delta" }
> & { distributedTerminals: DistributedSourceTerminals } {
  return (
    (component.typeId === "three_phase_source_star" ||
      component.typeId === "three_phase_source_delta") &&
    component.distributedTerminals !== undefined
  );
}

/** Apply the same rigid transform to absolute terminals as to their source. */
export function placeComponent(
  component: ComponentSpec,
  placement: Pick<ComponentSpec, "position" | "rotationDeg" | "mirrored">,
): ComponentSpec {
  const placed = { ...component, ...placement };
  if (!isDistributedSource(placed) || !isDistributedSource(component))
    return placed;
  const invert = ((360 - component.rotationDeg) % 360) as Rotation;
  const transform = (point: GridPoint): GridPoint => {
    // A parked terminal is not drawn; it stays in the parking region whatever the part does.
    if (isParked(point)) return point;
    const local = rotateLocal(
      { x: point.x - component.position.x, y: point.y - component.position.y },
      invert,
    );
    return toWorld(
      { x: component.mirrored ? -local.x : local.x, y: local.y },
      placed,
    );
  };
  const { l1, l2, l3, n } = component.distributedTerminals;
  return {
    ...placed,
    distributedTerminals: {
      l1: transform(l1),
      l2: transform(l2),
      l3: transform(l3),
      ...(n === undefined ? {} : { n: transform(n) }),
    },
  };
}

/** World-grid pin positions the compile request must carry for a component. */
export function resolvePinPositions(
  component: ComponentSpec,
  registry: SymbolRegistry,
): (ResolvedPinPosition & { pinId: PinId })[] {
  if (isDistributedSource(component)) {
    const { l1, l2, l3, n } = component.distributedTerminals;
    const phases: (ResolvedPinPosition & { pinId: PinId })[] = [
      { pinId: "l1", position: l1 },
      { pinId: "l2", position: l2 },
      { pinId: "l3", position: l3 },
    ];
    if (n !== undefined) phases.push({ pinId: "n", position: n });
    return phases;
  }
  const symbol = symbolFor(component.typeId, registry);

  return symbol.pins.map((pin) => ({
    pinId: pin.id,
    position: toGridPoint(
      toWorld(pin.local, component),
      `Pin ${pin.id} of component ${component.id}`,
    ),
  }));
}

export function buildGeometryEnvelope(
  schematic: Schematic,
  registry: SymbolRegistry,
): GeometryEnvelope {
  return {
    components: schematic.components.map((component) => ({
      componentId: component.id,
      pins: resolvePinPositions(component, registry),
    })),
  };
}

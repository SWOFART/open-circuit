import {
  isParked,
  parseTerminalOwnerId,
  terminalOwnerId,
  type TerminalName,
} from "./supplyTerminals";
import type { DeviceState } from "../generated/DeviceState";
import type { GridPoint } from "../generated/GridPoint";
import type { Schematic } from "../generated/Schematic";
import type { StableId } from "../generated/StableId";
import { timedContactMark } from "../symbols/timedContact";
import { functionTypeOf, timeRelayCoilMark } from "../symbols/timeRelayCoil";
import {
  DEFAULT_TEXT_HEIGHT,
  symbolFor,
  symbolTextHalfWidth,
  type LocalPoint,
  type SymbolRegistry,
} from "../symbols";
import type { EditorGeometry } from "./connectivity";
import { isDistributedSource, resolvePinPositions, toWorld } from "./geometry";
import { METERS } from "./meterReadings";
import { noteExtent } from "./noteRules";

export interface ScenePoint {
  readonly x: number;
  readonly y: number;
}

export interface Bounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export type SelectableKind =
  | "component"
  | "wire"
  | "junction"
  | "referenceMarker"
  | "rail"
  | "note"
  | "terminal"
  /** One placed terminal (L1, L2, L3, N) of a distributed supply source. */
  | "supplyTerminal";

/** The schematic object a shape belongs to; selection and hit tests use it. */
export interface SceneOwner {
  readonly kind: SelectableKind;
  readonly id: StableId;
}

export type SceneShape =
  | {
      readonly kind: "polyline";
      readonly role: "wire" | "symbol" | "reference" | "rail";
      readonly owner: SceneOwner;
      readonly points: readonly ScenePoint[];
      /** A marker with no pin or wire at its point; drawn as a warning. */
      readonly detached?: boolean;
      /** An object named by a diagnostic, drawn in the warning colour. */
      readonly flagged?: boolean;
      /** A wire the Engine reports as energized; drawn in the state colour and thicker. */
      readonly energized?: boolean;
    }
  | {
      readonly kind: "circle";
      readonly role: "junction" | "symbol" | "railEnd";
      readonly owner: SceneOwner;
      readonly center: ScenePoint;
      readonly radius: number;
      readonly detached?: boolean;
      readonly flagged?: boolean;
    }
  | {
      readonly kind: "label";
      readonly owner: SceneOwner;
      readonly text: string;
      readonly flagged?: boolean;
      readonly position: ScenePoint;
      /** Half the text's extent in grid units; the default is `LABEL_HALF_WIDTH`. */
      readonly halfWidth?: number;
      /** Half the text's height in grid units; the default is `LABEL_HALF_HEIGHT`. */
      readonly halfHeight?: number;
      /** The height of the text in grid units, for a label that is part of a symbol. */
      readonly height?: number;
    };

/** Everything the renderer draws, in logical grid units. No Pixi types. */
export interface SceneModel {
  readonly shapes: readonly SceneShape[];
  readonly bounds: Bounds;
  /** Derived connection dots (T-junctions and similar). Not selectable. */
  readonly connectionDots: readonly ScenePoint[];
}

export interface SceneOptions {
  readonly labels?: ReadonlyMap<StableId, string>;
  /**
   * The device states of the run on screen, by component ID. A part without one is drawn
   * at rest. The scene draws what the Engine reported and decides nothing.
   */
  readonly states?: ReadonlyMap<StableId, DeviceState>;
  /** Adds derived connection dots and flags detached markers. */
  readonly geometry?: EditorGeometry;
  /** Drawing objects that diagnostics name, drawn as warnings. */
  readonly flaggedObjects?: ReadonlySet<StableId>;
  /** The wires the Engine reports as energized (src/editor/wireEnergy.ts). */
  readonly energizedWires?: ReadonlySet<StableId>;
  /**
   * The meter readings of the run on screen (src/editor/meterReadings.ts). Present, even empty,
   * on the canvas: every meter then shows its reading or its unit above itself. Drawings that
   * leave it out, such as the exported page, show neither.
   */
  readonly readings?: ReadonlyMap<StableId, string>;
}

export const JUNCTION_RADIUS = 0.12;
// Labels are text, so their extent is only approximated for fitting purposes.
export const LABEL_HALF_WIDTH = 0.8;
export const LABEL_HALF_HEIGHT = 0.3;
/** The clear space between a part standing upright and its name on its left. */
const LABEL_GAP_X = 0.3;
const LABEL_OFFSET_Y = -1;
/** The clearance between the name of a lying part and a drawing that reaches up to it. */
const LABEL_GAP_Y = 0.1;
/** A meter's reading stands this far above its name. */
const READING_OFFSET_Y = -0.65;
// A rail name sits above the line's top end, centred on it. Its extent follows its length:
// the rendered text is about this many grid units wide per character at the default zoom.
export const RAIL_LABEL_OFFSET_Y = -0.8;
export const RAIL_END_RADIUS = 0.1;
const RAIL_LABEL_HALF_WIDTH_PER_CHARACTER = 0.2;

/** Half the extent of a rail's name, in grid units. */
export function railLabelHalfWidth(name: string): number {
  return Math.max(
    LABEL_HALF_WIDTH / 2,
    name.length * RAIL_LABEL_HALF_WIDTH_PER_CHARACTER,
  );
}

/** The ground glyph of a reference marker whose stem starts at `position`. */
export function referenceMarkerShapes(
  position: GridPoint,
  owner: SceneOwner,
  detached = false,
): SceneShape[] {
  const { x, y } = position;
  const flag = detached ? { detached } : {};
  const bar = (halfWidth: number, offset: number): SceneShape => ({
    kind: "polyline",
    role: "reference",
    owner,
    ...flag,
    points: [
      { x: x - halfWidth, y: y + offset },
      { x: x + halfWidth, y: y + offset },
    ],
  });

  return [
    {
      kind: "polyline",
      role: "reference",
      owner,
      ...flag,
      points: [
        { x, y },
        { x, y: y + 0.6 },
      ],
    },
    bar(0.4, 0.6),
    bar(0.25, 0.8),
    bar(0.1, 1),
  ];
}

function shapePoints(shape: SceneShape): ScenePoint[] {
  switch (shape.kind) {
    case "polyline":
      return [...shape.points];
    case "circle":
      return [
        { x: shape.center.x - shape.radius, y: shape.center.y - shape.radius },
        { x: shape.center.x + shape.radius, y: shape.center.y + shape.radius },
      ];
    case "label": {
      const halfWidth = shape.halfWidth ?? LABEL_HALF_WIDTH;
      const halfHeight = shape.halfHeight ?? LABEL_HALF_HEIGHT;
      return [
        {
          x: shape.position.x - halfWidth,
          y: shape.position.y - halfHeight,
        },
        {
          x: shape.position.x + halfWidth,
          y: shape.position.y + halfHeight,
        },
      ];
    }
  }
}

export function boundsOf(shapes: readonly SceneShape[]): Bounds {
  const points = shapes.flatMap(shapePoints);

  if (points.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }

  return {
    minX: Math.min(...points.map((point) => point.x)),
    minY: Math.min(...points.map((point) => point.y)),
    maxX: Math.max(...points.map((point) => point.x)),
    maxY: Math.max(...points.map((point) => point.y)),
  };
}

function worldPoint(
  local: LocalPoint,
  component: Schematic["components"][number],
): ScenePoint {
  return toWorld(local, component);
}

/** Builds the drawable scene from the saved schematic and symbol registry. */
export function buildScene(
  schematic: Schematic,
  registry: SymbolRegistry,
  options: SceneOptions = {},
): SceneModel {
  const shapes: SceneShape[] = [];

  const numbers = new Map(
    schematic.documentation.wireNumbers.map(({ wireId, number }) => [
      wireId,
      number,
    ]),
  );
  for (const wire of schematic.wires) {
    shapes.push({
      kind: "polyline",
      role: "wire",
      owner: { kind: "wire", id: wire.id },
      points: wire.points.map((point) => ({ x: point.x, y: point.y })),
      ...(options.energizedWires?.has(wire.id) ? { energized: true } : {}),
    });
    const number = numbers.get(wire.id);
    if (number !== undefined) {
      const { width, height } = noteExtent(number);
      const position = wireNumberPosition(wire.points, width / 2);
      if (position) {
        shapes.push({
          kind: "label",
          owner: { kind: "wire", id: wire.id },
          text: number,
          position,
          halfWidth: width / 2,
          halfHeight: height / 2,
        });
      }
    }
  }

  for (const rail of schematic.rails) {
    const owner: SceneOwner = { kind: "rail", id: rail.id };
    const [start, end] = [rail.start, rail.end].map((point) => ({
      x: point.x,
      y: point.y,
    })) as [ScenePoint, ScenePoint];

    shapes.push({
      kind: "polyline",
      role: "rail",
      owner,
      points: [start, end],
    });
    for (const center of [start, end]) {
      shapes.push({
        kind: "circle",
        role: "railEnd",
        owner,
        center,
        radius: RAIL_END_RADIUS,
      });
    }
    shapes.push({
      kind: "label",
      owner,
      // Plain text: never markup, and never an identity.
      text: rail.name,
      position: { x: start.x, y: start.y + RAIL_LABEL_OFFSET_Y },
      halfWidth: railLabelHalfWidth(rail.name),
    });
  }

  // A time relay coil is drawn, and marks its contacts, by the function chosen for it.
  const typeById = new Map(
    schematic.components.map((part) => [part.id, functionTypeOf(part)]),
  );
  for (const component of schematic.components) {
    const owner: SceneOwner = { kind: "component", id: component.id };
    const ownLabel = options.labels?.get(component.id);
    const driverId =
      "driverCoilId" in component ? component.driverCoilId : undefined;
    const driverLabel = driverId ? options.labels?.get(driverId) : undefined;
    // A driven contact is written with the designator of its coil (Q1 on the coil, Q1 on its
    // contacts), as in the schematics; with no coil it says so: it is not linked yet and rests.
    const unlinked =
      component.typeId.startsWith("driven_contact_") && driverId === undefined;
    // A contact of a star-delta relay says which output it follows.
    const output =
      driverId && typeById.get(driverId) === "relay_star_delta"
        ? "driverOutput" in component && component.driverOutput === "delta"
          ? " \u0394"
          : " Y"
        : "";
    const label = unlinked
      ? "(no coil)"
      : driverLabel
        ? `${driverLabel}${output}`
        : ownLabel;
    if (isDistributedSource(component)) {
      for (const { pinId, position } of resolvePinPositions(
        component,
        registry,
      )) {
        // A terminal that has not been placed is parked far outside the sheet: not drawn.
        if (isParked(position)) continue;
        // The name stands to the left of the line, as in the owner's references: L1, L2, L3, N.
        const text = pinId.toUpperCase();
        // Each placed terminal is an object of its own: it is selected, moved and deleted alone.
        const owner: SceneOwner = {
          kind: "supplyTerminal",
          id: terminalOwnerId(component.id, pinId as TerminalName),
        };
        shapes.push(
          {
            kind: "circle",
            role: "symbol",
            owner,
            center: position,
            radius: 0.18,
          },
          {
            kind: "label",
            owner,
            text,
            position: {
              x: position.x - 0.35 - railLabelHalfWidth(text),
              y: position.y,
            },
            halfWidth: railLabelHalfWidth(text),
          },
        );
      }
      continue;
    }
    const symbol = symbolFor(component.typeId, registry);

    const primitives = [
      ...(symbol.drawn
        ? symbol.drawn(options.states?.get(component.id))
        : symbol.primitives),
      ...(component.typeId === "time_relay_coil"
        ? timeRelayCoilMark(functionTypeOf(component))
        : []),
      ...timedContactMark(
        component.typeId,
        driverId ? typeById.get(driverId) : undefined,
      ),
    ];

    for (const primitive of primitives) {
      if (primitive.kind === "polyline") {
        shapes.push({
          kind: "polyline",
          role: "symbol",
          owner,
          points: primitive.points.map((point) => worldPoint(point, component)),
        });
      } else if (primitive.kind === "text") {
        // The position turns with the part; the text itself stays upright.
        const height = primitive.height ?? DEFAULT_TEXT_HEIGHT;
        shapes.push({
          kind: "label",
          owner,
          text: primitive.text,
          position: worldPoint(primitive.position, component),
          halfWidth: symbolTextHalfWidth(primitive.text, height),
          halfHeight: height / 2,
          height,
        });
      } else {
        shapes.push({
          kind: "circle",
          role: "symbol",
          owner,
          center: worldPoint(primitive.center, component),
          radius: primitive.radius,
        });
      }
    }

    // A meter's line stands above its name, or in its place when it has none.
    const meter = options.readings && METERS[component.typeId];
    const reading = meter
      ? (options.readings?.get(component.id) ?? meter.unit)
      : undefined;
    const lift = label === undefined ? 0 : READING_OFFSET_Y;

    if (label !== undefined || reading !== undefined) {
      const pins = resolvePinPositions(component, registry).map(
        ({ position }) => position,
      );
      const ys = pins.map((point) => point.y);
      const xs = pins.map((point) => point.x);
      const vertical =
        pins.length > 1 &&
        Math.max(...ys) - Math.min(...ys) > Math.max(...xs) - Math.min(...xs);
      if (vertical) {
        // A part that stands is named on its left, clear of its drawing (IEC practice).
        const drawing = shapes
          .filter((shape) => shape.owner.id === component.id)
          .flatMap((shape) =>
            shape.kind === "polyline"
              ? shape.points.map((point) => point.x)
              : shape.kind === "circle"
                ? [shape.center.x - shape.radius]
                : [],
          );
        const right = Math.min(...drawing, ...xs) - LABEL_GAP_X;
        const middle = (Math.max(...ys) + Math.min(...ys)) / 2;
        for (const [text, y] of [
          [label, middle],
          [reading, middle + lift],
        ] as const) {
          if (text === undefined) continue;
          const halfWidth = railLabelHalfWidth(text);
          shapes.push({
            kind: "label",
            owner,
            text,
            position: { x: right - halfWidth, y },
            halfWidth,
          });
        }
      } else {
        // Above the part; above the arrows of an LED and the circle of a wattmeter too. The
        // resting drawing is used, so the name does not move when the LED lights, and no
        // other part's name moves at all.
        // The mark of a time relay coil or of its contact can turn to lie above the part.
        const above =
          component.typeId === "led" || component.typeId === "wattmeter"
            ? symbol.primitives
            : [
                ...(component.typeId === "time_relay_coil"
                  ? timeRelayCoilMark(functionTypeOf(component))
                  : []),
                ...timedContactMark(
                  component.typeId,
                  driverId ? typeById.get(driverId) : undefined,
                ),
              ];
        const tops = above.flatMap((primitive) =>
          primitive.kind === "polyline"
            ? primitive.points.map((point) => worldPoint(point, component).y)
            : primitive.kind === "circle"
              ? [worldPoint(primitive.center, component).y - primitive.radius]
              : [],
        );
        const y = Math.min(
          component.position.y + LABEL_OFFSET_Y,
          Math.min(...tops) - LABEL_HALF_HEIGHT - LABEL_GAP_Y,
        );
        const { x } = component.position;
        if (label !== undefined) {
          shapes.push({
            kind: "label",
            owner,
            text: label,
            position: { x, y },
          });
        }
        if (reading !== undefined) {
          shapes.push({
            kind: "label",
            owner,
            text: reading,
            position: { x, y: y + lift },
            halfWidth: railLabelHalfWidth(reading),
          });
        }
      }
    }
  }

  for (const junction of schematic.junctions) {
    shapes.push({
      kind: "circle",
      role: "junction",
      owner: { kind: "junction", id: junction.id },
      ...(options.geometry?.detachedMarkers.has(junction.id)
        ? { detached: true }
        : {}),
      center: { x: junction.position.x, y: junction.position.y },
      radius: JUNCTION_RADIUS,
    });
  }

  for (const marker of schematic.referenceMarkers) {
    shapes.push(
      ...referenceMarkerShapes(
        marker.position,
        { kind: "referenceMarker", id: marker.id },
        options.geometry?.detachedMarkers.has(marker.id) ?? false,
      ),
    );
  }

  for (const terminal of schematic.documentation.terminals) {
    const owner = { kind: "terminal", id: terminal.id } as const;
    const text = `${terminal.strip}:${terminal.label}`;
    const { width, height } = noteExtent(text);
    shapes.push(
      {
        kind: "circle",
        owner,
        center: terminal.position,
        radius: 0.23,
        role: "symbol",
      },
      {
        kind: "label",
        owner,
        text,
        position: {
          x: terminal.position.x + width / 2 + 0.4,
          y: terminal.position.y - 0.6,
        },
        halfWidth: width / 2,
        halfHeight: height / 2,
      },
    );
  }

  // A note is drawn last, on top. Its position is the top-left corner of its text; the label
  // shape is centred, so it is put at the middle of the text's box.
  for (const note of schematic.documentation.notes) {
    const { width, height } = noteExtent(note.text);
    shapes.push({
      kind: "label",
      owner: { kind: "note", id: note.id },
      text: note.text,
      position: {
        x: note.position.x + width / 2,
        y: note.position.y + height / 2,
      },
      halfWidth: width / 2,
      halfHeight: height / 2,
    });
  }

  const flagged = options.flaggedObjects;
  const markedShapes = flagged?.size
    ? shapes.map((shape) => {
        const source =
          shape.owner.kind === "supplyTerminal"
            ? parseTerminalOwnerId(shape.owner.id)?.sourceId
            : undefined;
        return flagged.has(shape.owner.id) ||
          (source !== undefined && flagged.has(source))
          ? { ...shape, flagged: true }
          : shape;
      })
    : shapes;
  return {
    shapes: markedShapes,
    bounds: boundsOf(shapes),
    connectionDots: (options.geometry?.connectionDots ?? []).map((point) => ({
      x: point.x,
      y: point.y,
    })),
  };
}

/** Place a wire number beside the first longest segment, for canvas and export. */
export function wireNumberPosition(
  points: readonly GridPoint[],
  halfWidth: number,
): ScenePoint | undefined {
  let longest = 0;
  let position: ScenePoint | undefined;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    const length = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    if (length <= longest) continue;
    longest = length;
    position = {
      x: (a.x + b.x) / 2 + (a.x === b.x ? 0.4 + halfWidth : 0),
      y: (a.y + b.y) / 2 - (a.y === b.y ? 0.75 : 0),
    };
  }
  return position;
}

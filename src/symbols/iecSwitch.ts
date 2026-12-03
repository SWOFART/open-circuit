import type { SymbolPrimitive } from "./types";

// The contacts and the operating marks of the IEC 60617 tables (S00xxx: make contact, break
// contact, change-over contact, manual actuators, detent), drawn the way the tables stand: the
// terminals are at the top and the bottom, the moving blade turns about its pivot at the bottom,
// and the actuator is on the side the blade leans to, joined to the middle of the blade by a
// dashed line. The tables are only the look; these drawings are original.
//
// The two-terminal switches keep their pins at (-1, 0) and (1, 0), so a saved drawing still
// reaches them; `lying` turns a drawing of the standing frame a quarter turn into theirs: the
// pivot lead goes to the left pin, the fixed contact to the right pin, and the actuator stands
// above the part.

type Point = readonly [number, number];

const line = (...points: Point[]): SymbolPrimitive => ({
  kind: "polyline",
  points: points.map(([x, y]) => ({ x, y })),
});

/** A dashed line of marks 0.1 long with gaps of 0.1, from `from` to `to`. */
export function dashes(from: Point, to: Point): SymbolPrimitive[] {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const marks: SymbolPrimitive[] = [];
  for (let at = 0; at < length - 0.05; at += 0.2) {
    const end = Math.min(at + 0.1, length);
    const along = (distance: number): Point => [
      from[0] + ((to[0] - from[0]) * distance) / length,
      from[1] + ((to[1] - from[1]) * distance) / length,
    ];
    marks.push(line(along(at), along(end)));
  }
  return marks;
}

/** The fixed contact at the top of a contact standing on the axis, and the pivot of the blade. */
const CONTACT_Y = -0.35;
const PIVOT_Y = 0.35;

export type ContactForm = "make" | "break";

export interface Blade {
  readonly marks: SymbolPrimitive[];
  /** The middle of the blade, where the dashed line of an actuator joins it. */
  readonly middle: Point;
}

/**
 * A make contact (the blade stands off the fixed contact when open and lies in line with it when
 * closed) or a break contact (the fixed contact has the hook of the table, and the blade rests
 * against it when closed and swings away when open).
 */
export function contactBlade(form: ContactForm, closed: boolean): Blade {
  const tip: Point =
    form === "make"
      ? closed
        ? [0, CONTACT_Y]
        : [-0.4, -0.3]
      : closed
        ? [-0.25, CONTACT_Y]
        : [-0.5, -0.05];
  return {
    marks: [
      line([0, 1], [0, PIVOT_Y]),
      form === "make"
        ? line([0, -1], [0, CONTACT_Y])
        : line([0, -1], [0, CONTACT_Y], [-0.25, CONTACT_Y]),
      line([0, PIVOT_Y], tip),
    ],
    middle: [tip[0] / 2, (PIVOT_Y + tip[1]) / 2],
  };
}

export type ActuatorKind = "manual" | "push" | "key" | "mushroom";

/** Where the mark of an actuator stands, to the left of the blade (the table's side). */
export const ACTUATOR_X = -0.95;

/**
 * An actuator joined to the blade by a dashed line: the general manual actuator (a bar), the
 * push button (an E, the finger that presses), the key and the mushroom head of the emergency
 * stop. A device that stays where it is put carries the detent, a V under the dashed line. The
 * mark stands at `x`, which a pressed push button moves towards the blade.
 */
export function actuator(
  kind: ActuatorKind,
  middle: Point,
  options: { detent: boolean; x?: number } = { detent: false },
): SymbolPrimitive[] {
  const x = options.x ?? ACTUATOR_X;
  const y = middle[1];
  const marks: SymbolPrimitive[] = [];
  let reach = x;
  switch (kind) {
    case "manual":
      marks.push(line([x, y - 0.28], [x, y + 0.28]));
      reach = x;
      break;
    case "push":
      marks.push(
        line(
          [x + 0.25, y - 0.28],
          [x, y - 0.28],
          [x, y + 0.28],
          [x + 0.25, y + 0.28],
        ),
        line([x, y], [x + 0.25, y]),
      );
      reach = x + 0.25;
      break;
    case "key":
      marks.push({ kind: "circle", center: { x: x - 0.02, y }, radius: 0.15 });
      marks.push(line([x - 0.17, y], [x - 0.34, y], [x - 0.34, y + 0.12]));
      reach = x + 0.13;
      break;
    case "mushroom":
      marks.push(
        line(
          [x + 0.12, y - 0.32],
          [x - 0.05, y - 0.25],
          [x - 0.12, y],
          [x - 0.05, y + 0.25],
          [x + 0.12, y + 0.32],
          [x + 0.12, y - 0.32],
        ),
      );
      reach = x + 0.12;
      break;
  }
  marks.push(...dashes([reach, y], [middle[0], y]));
  if (options.detent) {
    const at = (reach + middle[0]) / 2;
    marks.push(line([at - 0.1, y], [at, y + 0.16], [at + 0.1, y]));
  }
  return marks;
}

/** The mark of a position switch, a small triangle on the blade (the table's "S00xxx"). */
export function positionMark(middle: Point): SymbolPrimitive {
  return line(
    [middle[0], middle[1]],
    [middle[0] - 0.24, middle[1] - 0.1],
    [middle[0] - 0.24, middle[1] + 0.1],
    [middle[0], middle[1]],
  );
}

/**
 * Turns a drawing of the standing frame a quarter turn clockwise: the top becomes the right and
 * the bottom the left, so the pivot lead meets the left pin and the fixed contact the right pin.
 */
export function lying(
  marks: readonly SymbolPrimitive[],
): readonly SymbolPrimitive[] {
  const turn = ({ x, y }: { x: number; y: number }) => ({ x: 0 - y, y: 0 + x });
  return marks.map((mark) => {
    switch (mark.kind) {
      case "polyline":
        return { ...mark, points: mark.points.map(turn) };
      case "circle":
        return { ...mark, center: turn(mark.center) };
      case "text":
        return { ...mark, position: turn(mark.position) };
    }
  });
}

/**
 * One pole of a power or auxiliary contact on the line `x`, between the pins at `(x, -2)` and
 * `(x, 2)`: the same blade as `contactBlade`, longer leads. A make contact stands off its fixed
 * contact when open; a break contact has the hook of the table. `contactor` adds the contactor
 * mark (IEC S00284: a half circle on the fixed lead) and `cross` the cross of a switching device
 * that trips (circuit-breaker, residual-current device) on that lead.
 */
export function pole(
  x: number,
  form: ContactForm,
  closed: boolean,
  options: { readonly contactor?: boolean; readonly cross?: boolean } = {},
): SymbolPrimitive[] {
  // The body is as small as that of a contact driven by a coil (0.7 units between the pivot and
  // the fixed contact); the leads run on to the pins two units away.
  const top = CONTACT_Y;
  const pivot = PIVOT_Y;
  const tip: Point =
    form === "make"
      ? closed
        ? [x, top]
        : [x - 0.4, -0.3]
      : closed
        ? [x - 0.25, top]
        : [x - 0.5, -0.05];
  const marks: SymbolPrimitive[] = [
    line([x, 2], [x, pivot]),
    form === "make"
      ? line([x, -2], [x, top])
      : line([x, -2], [x, top], [x - 0.25, top]),
    line([x, pivot], tip),
  ];
  if (options.contactor) {
    const arc: Point[] = [];
    for (let step = 0; step <= 6; step += 1) {
      const angle = -Math.PI / 2 + (Math.PI * step) / 6;
      arc.push([
        Math.round((x + 0.15 * Math.cos(angle)) * 1000) / 1000,
        Math.round((-0.95 + 0.15 * Math.sin(angle)) * 1000) / 1000,
      ]);
    }
    marks.push(line(...arc));
  }
  if (options.cross) {
    marks.push(
      line([x - 0.15, -1.3], [x + 0.15, -1]),
      line([x + 0.15, -1.3], [x - 0.15, -1]),
    );
  }
  return marks;
}

/** Moves a drawing by `(dx, dy)`. */
export function shifted(
  marks: readonly SymbolPrimitive[],
  dx: number,
  dy: number,
): readonly SymbolPrimitive[] {
  const move = ({ x, y }: { x: number; y: number }) => ({
    x: Math.round((x + dx) * 1000) / 1000,
    y: Math.round((y + dy) * 1000) / 1000,
  });
  return marks.map((mark) => {
    switch (mark.kind) {
      case "polyline":
        return { ...mark, points: mark.points.map(move) };
      case "circle":
        return { ...mark, center: move(mark.center) };
      case "text":
        return { ...mark, position: move(mark.position) };
    }
  });
}

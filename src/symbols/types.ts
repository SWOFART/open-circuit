import type { ComponentTypeId } from "../generated/ComponentTypeId";
import type { DeviceState } from "../generated/DeviceState";
import type { PinId } from "../generated/PinId";

/** A point in a symbol's local grid space. Pin points must be integers. */
export interface LocalPoint {
  readonly x: number;
  readonly y: number;
}

export type SymbolPrimitive =
  | { readonly kind: "polyline"; readonly points: readonly LocalPoint[] }
  | {
      readonly kind: "circle";
      readonly center: LocalPoint;
      readonly radius: number;
    }
  | {
      /**
       * A label of the symbol (a terminal name or number, a letter): plain text centered on
       * `position`, `height` grid units tall (0.5 when left out). It moves with the part but
       * stays upright whatever the part's rotation, as the standards require. It is part of the
       * picture only: it never names a connection.
       */
      readonly kind: "text";
      readonly text: string;
      readonly position: LocalPoint;
      readonly height?: number;
    };

/** The height of a symbol's text when it names none, in grid units. */
export const DEFAULT_TEXT_HEIGHT = 0.5;

/** Half the width of a symbol's text, in grid units; the glyphs are about 0.6 of the height wide. */
export function symbolTextHalfWidth(text: string, height: number): number {
  return (Array.from(text).length * height * 0.6) / 2;
}

export interface SymbolPin {
  readonly id: PinId;
  readonly local: LocalPoint;
}

/**
 * Where a press operates a switch or a push button (docs/contracts/stage-6-control-circuits.md
 * section 6.3): the lever or actuator, in the symbol's local grid. The rest of the symbol
 * selects and moves the part as before.
 */
export interface OperatingArea {
  readonly center: LocalPoint;
  readonly radius: number;
}

/**
 * The TypeScript side of the Stage 1 device contract: local pin geometry and
 * drawing. Pin IDs and counts must match the Rust catalog; a contract test
 * checks that.
 */
export interface SymbolDefinition {
  readonly typeId: ComponentTypeId;
  readonly pins: readonly SymbolPin[];
  /** The drawing at rest: before the first result, and when a compile fails. */
  readonly primitives: readonly SymbolPrimitive[];
  /**
   * The drawing for the state the Engine reported, so that a closed contact, a pressed
   * button, and a picked contactor can be told apart. The symbol never decides what
   * conducts: it draws what the state says.
   */
  readonly drawn?: (
    state: DeviceState | undefined,
  ) => readonly SymbolPrimitive[];
  /** Present on a symbol that the user operates while a simulation runs. */
  readonly operatingArea?: OperatingArea;
}

/** The smallest and the largest the text of a symbol is drawn on the canvas, in pixels. */
export const SYMBOL_TEXT_MIN_PX = 8;
export const SYMBOL_TEXT_MAX_PX = 14;

/**
 * The size, in pixels, of a symbol's text of `height` grid units at `scale` pixels per grid unit:
 * it follows the drawing but stays between a readable minimum and about the size of the
 * designators, so a terminal number never towers over the name of the part when zoomed in.
 */
export function symbolTextPixels(height: number, scale: number): number {
  return Math.min(
    SYMBOL_TEXT_MAX_PX,
    Math.max(SYMBOL_TEXT_MIN_PX, height * scale),
  );
}

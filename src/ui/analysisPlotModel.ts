import type { AnalysisResult } from "../generated/AnalysisResult";
import type { Unit } from "../generated/Unit";
import { niceTicks } from "./scopeAxis";
import { unitSymbols } from "./units";

// What a result is drawn as (docs/contracts/stage-17-extra-analyses.md sections 2 to 4). These are
// presentation helpers: they choose axes, ticks and the point under the cursor, and never calculate
// a physical quantity (the values are the Engine's, as they arrived).

export interface PlotSpec {
  readonly title: string;
  readonly xLabel: string;
  readonly yLabel: string;
  readonly xSymbol: string;
  readonly ySymbol: string;
  /** A logarithmic frequency axis, as for a Bode plot. */
  readonly xLog: boolean;
  /** Drawn as lines joining the points, or as one bar per point (a spectrum). */
  readonly bars: boolean;
  readonly x: readonly number[];
  /** A point without a value (the phase of an exact zero magnitude) is null and leaves a gap. */
  readonly y: readonly (number | null)[];
}

const VOLT_SYMBOL = unitSymbols.volt;

function symbolOf(unit: Unit): string {
  return unitSymbols[unit] ?? unit;
}

function quantityOf(unit: Unit): string {
  return unit === "volt" ? "Voltage" : unit === "amp" ? "Current" : unit;
}

/** The plots of a result: one for a sweep or a spectrum, two (magnitude and phase) for a response. */
export function plotsOf(result: AnalysisResult): PlotSpec[] {
  switch (result.kind) {
    case "dcSweep":
      return [
        {
          title: `${quantityOf(result.unit)} against the source voltage`,
          xLabel: "Source voltage",
          yLabel: quantityOf(result.unit),
          xSymbol: VOLT_SYMBOL,
          ySymbol: symbolOf(result.unit),
          xLog: false,
          bars: false,
          x: result.points.map((point) => point.sourceVolts),
          y: result.points.map((point) => point.reading),
        },
      ];
    case "frequencyResponse":
      return [
        {
          title: "Magnitude against frequency",
          xLabel: "Frequency",
          yLabel: "Magnitude",
          xSymbol: unitSymbols.hertz,
          ySymbol: "V/V",
          xLog: true,
          bars: false,
          x: result.points.map((point) => point.frequencyHz),
          y: result.points.map((point) => point.magnitude),
        },
        {
          title: "Phase against frequency",
          xLabel: "Frequency",
          yLabel: "Phase",
          xSymbol: unitSymbols.hertz,
          ySymbol: "°",
          xLog: true,
          bars: false,
          x: result.points.map((point) => point.frequencyHz),
          y: result.points.map((point) => point.phaseDegrees),
        },
      ];
    case "spectrum":
      return [
        {
          title: `${quantityOf(result.unit)} spectrum`,
          xLabel: "Frequency",
          yLabel: `Peak ${quantityOf(result.unit).toLowerCase()}`,
          xSymbol: unitSymbols.hertz,
          ySymbol: symbolOf(result.unit),
          xLog: false,
          bars: true,
          x: result.bins.map((bin) => bin.frequencyHz),
          y: result.bins.map((bin) => bin.peakAmplitude),
        },
      ];
  }
}

/** The range of values the axis spans: padded a little, and never zero wide. */
export function axisRange(
  values: readonly (number | null)[],
  includeZero = false,
): { min: number; max: number } {
  const finite = values.filter(
    (value): value is number => value !== null && Number.isFinite(value),
  );
  if (finite.length === 0) {
    return { min: 0, max: 1 };
  }

  let min = Math.min(...finite);
  let max = Math.max(...finite);
  if (includeZero) {
    min = Math.min(min, 0);
    max = Math.max(max, 0);
  }
  if (min === max) {
    const pad = Math.abs(min) > 0 ? Math.abs(min) * 0.1 : 1;
    return { min: min - pad, max: max + pad };
  }

  const pad = (max - min) * 0.05;
  return { min: includeZero && min === 0 ? 0 : min - pad, max: max + pad };
}

/** Ticks of a logarithmic axis: every power of ten inside the range, or the ends when it is short. */
export function logTicks(min: number, max: number): number[] {
  if (!(min > 0) || !(max > min)) {
    return [];
  }

  const ticks: number[] = [];
  for (
    let exponent = Math.ceil(Math.log10(min) - 1e-9);
    10 ** exponent <= max * (1 + 1e-9);
    exponent += 1
  ) {
    ticks.push(10 ** exponent);
  }

  return ticks.length >= 2 ? ticks : [min, max];
}

/** Ticks for a plot axis. */
export function plotTicks(min: number, max: number, log: boolean): number[] {
  return log ? logTicks(min, max) : niceTicks(min, max, 5);
}

/** Where a value falls between 0 and 1 on an axis. */
export function fraction(
  value: number,
  min: number,
  max: number,
  log: boolean,
): number {
  if (log) {
    return (
      (Math.log10(value) - Math.log10(min)) /
      (Math.log10(max) - Math.log10(min))
    );
  }
  return (value - min) / (max - min);
}

/** The index of the point nearest to a position on the axis (0 to 1 across the plot). */
export function nearestIndex(
  x: readonly number[],
  position: number,
  min: number,
  max: number,
  log: boolean,
): number {
  if (x.length === 0) {
    return 0;
  }

  let best = 0;
  let distance = Number.POSITIVE_INFINITY;
  x.forEach((value, index) => {
    const away = Math.abs(fraction(value, min, max, log) - position);
    if (away < distance) {
      distance = away;
      best = index;
    }
  });
  return best;
}

/** The cursor after a key: the arrows move by one point (ten with Shift), Home and End to the ends. */
export function cursorAfterKey(
  index: number,
  count: number,
  key: string,
  shift: boolean,
): number | null {
  const step = shift ? 10 : 1;
  const last = Math.max(count - 1, 0);

  switch (key) {
    case "ArrowLeft":
    case "ArrowDown":
      return Math.max(0, index - step);
    case "ArrowRight":
    case "ArrowUp":
      return Math.min(last, index + step);
    case "Home":
      return 0;
    case "End":
      return last;
    default:
      return null;
  }
}

/**
 * Whether a pointer event moves the cursor. A press, and a move with a button or a touch down (a
 * drag), always do; a plain hover only while the keyboard does not hold the cursor control, so a
 * position set with the keys is not overwritten by a hover.
 */
export function pointerMovesCursor(
  type: "pointerdown" | "pointermove",
  held: boolean,
  pressed: boolean,
): boolean {
  return type === "pointerdown" || pressed || !held;
}

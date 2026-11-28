import { describe, expect, it } from "vitest";
import type { AnalysisResult } from "../generated/AnalysisResult";
import {
  axisRange,
  cursorAfterKey,
  fraction,
  logTicks,
  nearestIndex,
  plotsOf,
  plotTicks,
  pointerMovesCursor,
} from "./analysisPlotModel";

const SOURCE = "00000000-0000-4000-8000-000000000001";

const sweep: AnalysisResult = {
  kind: "dcSweep",
  documentRevision: "r",
  sourceId: SOURCE,
  signalKey: "k",
  unit: "volt",
  points: [
    { sourceVolts: -1, reading: -0.5 },
    { sourceVolts: 0, reading: 0 },
    { sourceVolts: 1, reading: 0.5 },
  ],
};
const response: AnalysisResult = {
  kind: "frequencyResponse",
  documentRevision: "r",
  sourceId: SOURCE,
  output: [
    { componentId: SOURCE, pinId: "pin1" },
    { componentId: SOURCE, pinId: "pin2" },
  ],
  points: [
    { frequencyHz: 10, magnitude: 1, phaseDegrees: -5 },
    { frequencyHz: 100, magnitude: 0.5, phaseDegrees: null },
    { frequencyHz: 1000, magnitude: 0.1, phaseDegrees: -80 },
  ],
};
const spectrum: AnalysisResult = {
  kind: "spectrum",
  runId: SOURCE,
  layoutVersion: 1,
  documentRevision: "r",
  signalKey: "k",
  firstStep: "0",
  endStep: "63",
  binSpacingHz: 15.625,
  unit: "amp",
  bins: [
    { frequencyHz: 0, peakAmplitude: 2 },
    { frequencyHz: 15.625, peakAmplitude: 0.5 },
  ],
};

describe("what a result is drawn as", () => {
  it("draws a sweep as one line of the reading against the source voltage", () => {
    const [plot, ...rest] = plotsOf(sweep);

    expect(rest).toEqual([]);
    expect(plot).toMatchObject({
      xLabel: "Source voltage",
      xSymbol: "V",
      yLabel: "Voltage",
      ySymbol: "V",
      xLog: false,
      bars: false,
      x: [-1, 0, 1],
      y: [-0.5, 0, 0.5],
    });
  });

  it("names the unit of a current sweep", () => {
    const [plot] = plotsOf({ ...sweep, unit: "amp" } as AnalysisResult);

    expect(plot).toMatchObject({ yLabel: "Current", ySymbol: "A" });
  });

  it("draws a response as magnitude and phase on a logarithmic frequency axis, with a gap where the phase is undefined", () => {
    const [magnitude, phase] = plotsOf(response);

    expect(magnitude).toMatchObject({
      yLabel: "Magnitude",
      ySymbol: "V/V",
      xLog: true,
      xSymbol: "Hz",
      y: [1, 0.5, 0.1],
    });
    expect(phase).toMatchObject({ yLabel: "Phase", ySymbol: "°", xLog: true });
    expect(phase!.y).toEqual([-5, null, -80]);
  });

  it("draws a spectrum as bars on a linear frequency axis, in the unit of the signal", () => {
    const [plot] = plotsOf(spectrum);

    expect(plot).toMatchObject({
      xLog: false,
      bars: true,
      yLabel: "Peak current",
      ySymbol: "A",
      x: [0, 15.625],
      y: [2, 0.5],
    });
  });
});

describe("axes", () => {
  it("pads the range a little and never makes it zero wide", () => {
    expect(axisRange([0, 10])).toEqual({ min: -0.5, max: 10.5 });
    expect(axisRange([5, 5])).toEqual({ min: 4.5, max: 5.5 });
    expect(axisRange([0, 0])).toEqual({ min: -1, max: 1 });
    expect(axisRange([])).toEqual({ min: 0, max: 1 });
  });

  it("ignores values that are missing or not finite", () => {
    expect(axisRange([null, 2, Number.NaN, 4])).toEqual(axisRange([2, 4]));
  });

  it("starts bars at zero", () => {
    expect(axisRange([2, 5], true).min).toBe(0);
    expect(axisRange([0, 5], true).min).toBe(0);
  });

  it("puts a tick on every power of ten of a logarithmic axis, and the ends when it is short", () => {
    expect(logTicks(10, 10000)).toEqual([10, 100, 1000, 10000]);
    expect(logTicks(0.01, 1)).toEqual([0.01, 0.1, 1]);
    expect(logTicks(20, 80)).toEqual([20, 80]);
    expect(logTicks(0, 10)).toEqual([]);
    expect(plotTicks(0, 10, false).length).toBeGreaterThan(1);
  });

  it("places a value as a fraction of the axis, linear or logarithmic", () => {
    expect(fraction(5, 0, 10, false)).toBe(0.5);
    expect(fraction(100, 10, 1000, true)).toBeCloseTo(0.5);
    expect(fraction(10, 10, 1000, true)).toBe(0);
  });
});

describe("the cursor", () => {
  it("finds the point nearest to a position, on a linear and on a logarithmic axis", () => {
    const x = [0, 10, 20, 30];
    expect(nearestIndex(x, 0.34, 0, 30, false)).toBe(1);
    expect(nearestIndex(x, 0.9, 0, 30, false)).toBe(3);
    // On a logarithmic axis 100 is in the middle of 10 and 1000.
    expect(nearestIndex([10, 100, 1000], 0.45, 10, 1000, true)).toBe(1);
    expect(nearestIndex([], 0.5, 0, 1, false)).toBe(0);
  });

  it("moves by one point with the arrows, by ten with Shift, and to the ends with Home and End", () => {
    expect(cursorAfterKey(5, 50, "ArrowRight", false)).toBe(6);
    expect(cursorAfterKey(5, 50, "ArrowLeft", false)).toBe(4);
    expect(cursorAfterKey(5, 50, "ArrowRight", true)).toBe(15);
    expect(cursorAfterKey(5, 50, "ArrowLeft", true)).toBe(0);
    expect(cursorAfterKey(5, 50, "Home", false)).toBe(0);
    expect(cursorAfterKey(5, 50, "End", false)).toBe(49);
  });

  it("stays inside the points and ignores other keys", () => {
    expect(cursorAfterKey(0, 3, "ArrowLeft", false)).toBe(0);
    expect(cursorAfterKey(2, 3, "ArrowRight", false)).toBe(2);
    expect(cursorAfterKey(1, 0, "End", false)).toBe(0);
    expect(cursorAfterKey(1, 3, "a", false)).toBeNull();
    expect(cursorAfterKey(1, 3, "Enter", false)).toBeNull();
  });

  it("lets a press or a drag move the cursor always, and a hover only while the keyboard does not hold it", () => {
    expect(pointerMovesCursor("pointerdown", false, true)).toBe(true);
    expect(pointerMovesCursor("pointerdown", true, true)).toBe(true);
    expect(pointerMovesCursor("pointermove", false, false)).toBe(true);
    expect(pointerMovesCursor("pointermove", true, false)).toBe(false);
    expect(pointerMovesCursor("pointermove", true, true)).toBe(true);
  });
});

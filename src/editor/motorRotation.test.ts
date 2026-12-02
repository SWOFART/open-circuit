import { describe, expect, it } from "vitest";
import type { ResultLayout } from "../generated/ResultLayout";
import type { ResultSnapshot } from "../generated/ResultSnapshot";
import {
  advanceMotorAngle,
  motorDirections,
  STOPPED_SPEED_RADIANS_PER_SECOND,
} from "./motorRotation";

const layout: ResultLayout = {
  layoutVersion: 1,
  valueCount: 4,
  slots: [
    {
      key: "dc/angular_velocity",
      componentId: "dc",
      quantity: "angularVelocity",
      unit: "radian_per_second",
      signConvention: "positiveRotationWithPositivePin1Current",
      offset: 2,
    },
    {
      key: "ac/angular_velocity",
      componentId: "ac",
      quantity: "angularVelocity",
      unit: "radian_per_second",
      signConvention: "positivePhaseSequence",
      offset: 1,
    },
    {
      key: "dc/current",
      componentId: "dc",
      quantity: "current",
      unit: "amp",
      signConvention: "currentIntoPin1",
      offset: 0,
    },
    {
      key: "stopped/angular_velocity",
      componentId: "stopped",
      quantity: "angularVelocity",
      unit: "radian_per_second",
      signConvention: "positivePhaseSequence",
      offset: 3,
    },
  ],
};

function snapshot(values: number[]): ResultSnapshot {
  return {
    metadata: {
      runId: "run",
      documentRevision: "rev",
      layoutVersion: 1,
      frameSequence: 1n,
      simulationStep: 1n,
      simulationTimeSeconds: 0.001,
    },
    values,
    states: [],
  };
}

describe("motor rotation markers", () => {
  it("follows the accepted signed speed when phase order or DC polarity reverses", () => {
    expect(motorDirections(layout, snapshot([-1, 37, 21, 0]))).toEqual(
      new Map([
        ["ac", 1],
        ["dc", 1],
      ]),
    );
    expect(motorDirections(layout, snapshot([1, -37, -21, -0]))).toEqual(
      new Map([
        ["ac", -1],
        ["dc", -1],
      ]),
    );
  });

  it("shows no marker below the stopped speed, in either direction", () => {
    // A motor behind open contacts, rounding noise, the tail of a run-down.
    for (const speed of [3.6e-6, -4.7e-21, 0.099, -0.099]) {
      expect(
        motorDirections(layout, snapshot([0, speed, 0, 0])),
        `${speed}`,
      ).toEqual(new Map());
    }
    expect(
      motorDirections(
        layout,
        snapshot([0, STOPPED_SPEED_RADIANS_PER_SECOND, 0, 0]),
      ),
    ).toEqual(new Map([["ac", 1]]));
    expect(
      motorDirections(
        layout,
        snapshot([0, -STOPPED_SPEED_RADIANS_PER_SECOND, 0, 0]),
      ),
    ).toEqual(new Map([["ac", -1]]));
  });

  it("omits zero, absent and nonfinite speed even with nonzero current", () => {
    expect(motorDirections(layout, snapshot([5, NaN, 0]))).toEqual(new Map());
  });

  it("orbits clockwise for positive direction and reverses from the current angle", () => {
    const top = -Math.PI / 2;
    const right = advanceMotorAngle(top, 1, 500);
    const left = advanceMotorAngle(top, -1, 500);
    expect(Math.cos(right)).toBeCloseTo(1);
    expect(Math.cos(left)).toBeCloseTo(-1);
    expect(advanceMotorAngle(right, -1, 500)).toBeCloseTo(top);
    expect(advanceMotorAngle(left, -1, 0)).toBe(left);
  });
});

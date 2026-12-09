import { describe, expect, it } from "vitest";
import type { Diagnostic } from "../generated/Diagnostic";
import { flaggedObjectIds } from "./flaggedObjects";

const MOTOR = "00000000-0000-4000-8000-000000000001";
const BUTTON = "00000000-0000-4000-8000-000000000002";
const WIRE = "00000000-0000-4000-8000-000000000003";

function diagnostic(
  code: Diagnostic["code"],
  references: Diagnostic["references"],
): Diagnostic {
  return {
    code,
    severity: "warning",
    localizationKey: `diagnostic.${code}`,
    references,
  };
}

describe("the objects a diagnostic marks", () => {
  it("marks the part, pin and wire that a diagnostic names", () => {
    const ids = flaggedObjectIds([
      diagnostic("NoEarthPath", [{ kind: "component", componentId: MOTOR }]),
      diagnostic("UnconnectedWire", [{ kind: "wire", wireId: WIRE }]),
    ]);

    expect([...ids].sort()).toEqual([MOTOR, WIRE]);
  });

  it("does not mark the pin that was only picked as the reference of a circuit with no ground marker", () => {
    const ids = flaggedObjectIds([
      diagnostic("NoGroundReference", [
        { kind: "pin", componentId: BUTTON, pinId: "a" },
      ]),
      diagnostic("NoEarthPath", [{ kind: "component", componentId: MOTOR }]),
    ]);

    expect([...ids]).toEqual([MOTOR]);
  });

  it("marks nothing without diagnostics", () => {
    expect(flaggedObjectIds([]).size).toBe(0);
  });
});

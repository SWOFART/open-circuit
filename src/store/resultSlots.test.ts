import { expect, it } from "vitest";
import type { ResultLayout } from "../generated/ResultLayout";
import { readableSlots } from "./resultSlots";

it("leaves out the per-wire potentials", () => {
  const base = {
    unit: "volt",
    signConvention: "unsigned",
    componentId: "00000000-0000-4000-8000-000000000001",
  } as const;
  const layout: ResultLayout = {
    layoutVersion: 1,
    valueCount: 2,
    slots: [
      { ...base, key: "a:voltage", quantity: "voltage", offset: 0 },
      { ...base, key: "w/potential", quantity: "rmsPotential", offset: 1 },
    ],
  };
  expect(readableSlots(layout).map((slot) => slot.key)).toEqual(["a:voltage"]);
});

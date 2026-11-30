import { describe, expect, it } from "vitest";
import {
  WIRE_ENERGY_STORAGE_KEY,
  loadShowEnergizedWires,
  saveShowEnergizedWires,
  type WireEnergyStorage,
} from "./wireEnergyPreference";

function memoryStorage(initial?: string): WireEnergyStorage & {
  value: string | null;
} {
  return {
    value: initial ?? null,
    getItem() {
      return this.value;
    },
    setItem(_key, value) {
      this.value = value;
    },
  };
}

describe("the show-energized-wires preference", () => {
  it("is on without storage or a stored value", () => {
    expect(loadShowEnergizedWires(null)).toBe(true);
    expect(loadShowEnergizedWires(memoryStorage())).toBe(true);
    expect(loadShowEnergizedWires(memoryStorage("garbage"))).toBe(true);
  });

  it("remembers an explicit off and on", () => {
    const storage = memoryStorage();
    saveShowEnergizedWires(storage, false);
    expect(storage.value).toBe("off");
    expect(loadShowEnergizedWires(storage)).toBe(false);
    saveShowEnergizedWires(storage, true);
    expect(loadShowEnergizedWires(storage)).toBe(true);
    expect(WIRE_ENERGY_STORAGE_KEY).toBe("open-circuit.show-energized-wires");
  });

  it("falls back to on when storage throws", () => {
    const refusing: WireEnergyStorage = {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("blocked");
      },
    };
    expect(loadShowEnergizedWires(refusing)).toBe(true);
    expect(() => saveShowEnergizedWires(refusing, false)).not.toThrow();
  });
});

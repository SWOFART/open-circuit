// The preference "Show energized wires" (docs/contracts/wire-energized.md section 1): on by
// default, stored in the web view's local storage like the theme and the symbol standard. It is
// never part of a project, an assignment, the Engine or the history.

export const WIRE_ENERGY_STORAGE_KEY = "open-circuit.show-energized-wires";

/** The storage calls the preference uses; `Storage` satisfies it. */
export interface WireEnergyStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The stored choice; anything but an explicit "off" (or no storage) is on. */
export function loadShowEnergizedWires(
  storage: WireEnergyStorage | null,
): boolean {
  try {
    return storage?.getItem(WIRE_ENERGY_STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

/** Remembers the choice; storage that refuses leaves it to the session. */
export function saveShowEnergizedWires(
  storage: WireEnergyStorage | null,
  show: boolean,
): void {
  try {
    storage?.setItem(WIRE_ENERGY_STORAGE_KEY, show ? "on" : "off");
  } catch {
    // Session-only preference.
  }
}

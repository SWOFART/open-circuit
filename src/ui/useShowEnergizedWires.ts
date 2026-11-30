import { useState } from "react";
import { browserThemeStorage } from "../theme/preference";
import {
  loadShowEnergizedWires,
  saveShowEnergizedWires,
} from "./wireEnergyPreference";

export function useShowEnergizedWires() {
  const [show, setShow] = useState(() =>
    loadShowEnergizedWires(browserThemeStorage()),
  );

  function choose(value: boolean): void {
    setShow(value);
    saveShowEnergizedWires(browserThemeStorage(), value);
  }

  return [show, choose] as const;
}

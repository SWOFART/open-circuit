import { useState } from "react";
import type { SymbolStandard } from "../symbols";

const key = "open-circuit.symbol-standard";

export function useSymbolStandard() {
  const [standard, setStandard] = useState<SymbolStandard>(() => {
    try {
      return window.localStorage.getItem(key) === "gost" ? "gost" : "iec";
    } catch {
      return "iec";
    }
  });

  function choose(value: string): void {
    if (value !== "iec" && value !== "gost") return;
    setStandard(value);
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // The preference still applies to the current session.
    }
  }

  return [standard, choose] as const;
}

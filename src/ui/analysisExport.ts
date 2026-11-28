import type { AnalysisResult } from "../generated/AnalysisResult";
import type { Unit } from "../generated/Unit";

// The data of a result as CSV text (docs/contracts/stage-17-extra-analyses.md section 5: points are
// the Engine's, as they arrived). Numbers are written in full precision, so the file can be read
// back to the same values; a phase that does not exist (an exact zero magnitude) is an empty cell.

const UNIT_NAMES: Partial<Record<Unit, string>> = {
  volt: "volts",
  amp: "amperes",
};

function unitName(unit: Unit): string {
  return UNIT_NAMES[unit] ?? unit;
}

function row(cells: readonly (number | string | null)[]): string {
  return cells.map((cell) => (cell === null ? "" : String(cell))).join(",");
}

/** The CSV text of a result: a header row, then one row per point. Lines end with CRLF. */
export function analysisCsv(result: AnalysisResult): string {
  const lines: string[] = [];

  switch (result.kind) {
    case "dcSweep":
      lines.push(row(["source_volts", `reading_${unitName(result.unit)}`]));
      for (const point of result.points) {
        lines.push(row([point.sourceVolts, point.reading]));
      }
      break;
    case "frequencyResponse":
      lines.push(row(["frequency_hz", "magnitude_v_per_v", "phase_degrees"]));
      for (const point of result.points) {
        lines.push(
          row([point.frequencyHz, point.magnitude, point.phaseDegrees]),
        );
      }
      break;
    case "spectrum":
      lines.push(
        row(["frequency_hz", `peak_amplitude_${unitName(result.unit)}`]),
      );
      for (const bin of result.bins) {
        lines.push(row([bin.frequencyHz, bin.peakAmplitude]));
      }
      break;
  }

  return `${lines.join("\r\n")}\r\n`;
}

/** A file name for the export, from what the result is. */
export function analysisFileName(result: AnalysisResult): string {
  switch (result.kind) {
    case "dcSweep":
      return "dc-sweep.csv";
    case "frequencyResponse":
      return "frequency-response.csv";
    case "spectrum":
      return "spectrum.csv";
  }
}

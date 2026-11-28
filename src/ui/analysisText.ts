import type { AnalysisFailure } from "../generated/AnalysisFailure";
import type { AnalysisKind } from "../generated/AnalysisKind";
import type { StableId } from "../generated/StableId";
import type { AnalysisView } from "../store/analysisController";
import { describeDiagnostic } from "./messages";

// The words of an analysis: what each kind is called, and what a failure or a state says. A
// failure carries a machine-readable reason; the user reads a sentence that says what to do.

export const ANALYSIS_NAMES: Readonly<Record<AnalysisKind, string>> = {
  dcSweep: "DC sweep",
  frequencyResponse: "Frequency response",
  spectrum: "Harmonic spectrum",
};

/** What a failed analysis says, with the parts it names by their display names. */
export function failureText(
  failure: AnalysisFailure,
  labels: ReadonlyMap<StableId, string>,
): string {
  switch (failure.reason) {
    case "invalidRequest": {
      const details = failure.diagnostics.map(describeDiagnostic);
      return details.length > 0
        ? `The setup was refused: ${[...new Set(details)].join("; ")}.`
        : "The setup was refused.";
    }
    case "unsupportedCircuit": {
      const parts = failure.componentIds.map(
        (id) => labels.get(id) ?? "a part",
      );
      return `This analysis does not support ${parts.length > 0 ? parts.join(", ") : "a part of the circuit"}.`;
    }
    case "unsupportedSignal":
      return "That signal cannot be analyzed: choose an instantaneous voltage or current.";
    case "staleInput":
      return "The drawing or the run changed. Start the analysis again.";
    case "unavailableHistory":
      return "The run does not hold those samples (it has not recorded that many, or they were overwritten). Wait and try again.";
    case "solveFailed":
      return failure.pointIndex === null
        ? "The circuit could not be solved."
        : `The circuit could not be solved at point ${failure.pointIndex + 1}.`;
    case "payloadTooLarge":
      return "The analysis is too large for the application to carry.";
  }
}

/** The line that says where the analysis stands. */
export function statusText(
  view: AnalysisView,
  labels: ReadonlyMap<StableId, string>,
): string {
  switch (view.status) {
    case "idle":
      return "";
    case "starting":
      return `Starting the ${ANALYSIS_NAMES[view.analysis].toLowerCase()}…`;
    case "running":
      return `Calculating the ${ANALYSIS_NAMES[view.analysis].toLowerCase()}…`;
    case "done": {
      const count =
        view.result.kind === "spectrum"
          ? view.result.bins.length
          : view.result.points.length;
      const what = view.result.kind === "spectrum" ? "bins" : "points";
      return view.stale
        ? `Out of date: the ${view.result.kind === "spectrum" ? "run" : "drawing"} changed after these ${count} ${what} were calculated. Run the analysis again.`
        : `Done: ${count} ${what}.`;
    }
    case "failed":
      return failureText(view.failure, labels);
    case "cancelled":
      return "Cancelled. No result was kept.";
    case "stale":
      return "The drawing or the run changed while the analysis was running, so it was cancelled. Run it again.";
    case "busy":
      return "Another analysis is still running. Wait for it or cancel it.";
    case "error":
      return `The analysis is not available: ${view.message}`;
  }
}

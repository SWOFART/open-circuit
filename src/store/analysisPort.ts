import { invoke, isTauri } from "@tauri-apps/api/core";
import type { AnalysisJobReport } from "../generated/AnalysisJobReport";
import type { AnalysisRequest } from "../generated/AnalysisRequest";
import type { AnalysisStart } from "../generated/AnalysisStart";

// The native side of the extra analyses (crates/app, `analysis.rs`; docs/contracts/
// stage-17-extra-analyses.md section 5): three JSON commands over request and outcome types the
// Engine generates. A job belongs to the window that started it, and a window has at most one
// pending or running job.

export interface AnalysisPort {
  /** False when there is no native side (the web build): analyses are then not offered. */
  readonly available: boolean;
  /** Starts a job; `busy` when the window already has one, `rejected` when it is refused. */
  start(request: AnalysisRequest): Promise<AnalysisStart>;
  /** The state of a job of this window; null when it has none by that ID. */
  read(jobId: string): Promise<AnalysisJobReport | null>;
  /** Cancels a pending or running job and returns its state. */
  cancel(jobId: string): Promise<AnalysisJobReport | null>;
}

async function invokeAnalysis<T>(
  command: string,
  args: Record<string, unknown>,
): Promise<T> {
  if (!isTauri()) {
    throw new Error("Analyses are available in the desktop app only.");
  }

  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error), {
      cause: error,
    });
  }
}

/** Calls the native analysis commands exposed by `crates/app`. */
export const tauriAnalysis: AnalysisPort = {
  get available() {
    return isTauri();
  },
  start: (request) =>
    invokeAnalysis<AnalysisStart>("start_analysis", { request }),
  read: (jobId) =>
    invokeAnalysis<AnalysisJobReport | null>("read_analysis", { jobId }),
  cancel: (jobId) =>
    invokeAnalysis<AnalysisJobReport | null>("cancel_analysis", { jobId }),
};

/** A port for a build with no native side: nothing can be started. */
export const noAnalysis: AnalysisPort = {
  available: false,
  start: () => Promise.reject(new Error("Analyses need the desktop app.")),
  read: () => Promise.resolve(null),
  cancel: () => Promise.resolve(null),
};

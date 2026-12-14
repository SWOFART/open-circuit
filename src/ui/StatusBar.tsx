import type { SimulationState } from "../store/simulation";

/**
 * The run state as the status bar names it (docs/contracts/stage-19-interface-design.md
 * section 2): in words, so it never rests on a colour.
 */
export function runStateText(state: SimulationState): string {
  if (state.stopped !== null) return "Stopped on an error";
  switch (state.status) {
    case "idle":
      return "Not running";
    case "loading":
      return "Preparing the simulation";
    case "failed":
      return "The circuit cannot be simulated";
    case "unavailable":
      return "Simulation unavailable";
    case "ready":
      return state.paused ? "Paused" : "Running";
  }
}

/** The simulated time of the snapshot on screen, in seconds with a fixed precision. */
export function simulatedTimeText(state: SimulationState): string | null {
  if (state.status !== "ready" || state.snapshot === null) return null;
  const seconds = state.snapshot.metadata.simulationTimeSeconds;
  return Number.isFinite(seconds) ? `t = ${seconds.toFixed(3)} s` : null;
}

export interface StatusBarProps {
  readonly simulation: SimulationState;
  /** The speed is shown only when the backend can change it. */
  readonly showSpeed: boolean;
  readonly dirty: boolean;
  readonly autosaveNotice: string | null;
  readonly symbolStandard: string;
  /**
   * What a development build says about itself, or null. The text comes from the caller, behind
   * the build-time development flag, so a production bundle does not carry it
   * (scripts/check-production-bundle.mjs).
   */
  readonly developmentNote: string | null;
}

/**
 * The status bar: the run state, the simulated time and the speed on the left; transient
 * messages in the middle; the symbol standard on the right.
 */
export function StatusBar({
  simulation,
  showSpeed,
  dirty,
  autosaveNotice,
  symbolStandard,
  developmentNote,
}: StatusBarProps) {
  const time = simulatedTimeText(simulation);
  return (
    <footer className="status-bar">
      <div className="status-bar-section" role="status">
        <span className="status-bar-run">{runStateText(simulation)}</span>
        {time !== null && <span className="status-bar-number">{time}</span>}
        {showSpeed && simulation.status === "ready" && (
          <span className="status-bar-number">{simulation.playbackSpeed}×</span>
        )}
      </div>
      <div className="status-bar-section status-bar-messages">
        {simulation.playbackError !== null && (
          <span role="alert">{simulation.playbackError}</span>
        )}
        {autosaveNotice && (
          <span className="autosave-notice" role="status">
            {autosaveNotice}
          </span>
        )}
        {dirty && <span>Unsaved changes</span>}
        {developmentNote !== null && (
          <span role="status">{developmentNote}</span>
        )}
      </div>
      <div className="status-bar-section">
        <span>{symbolStandard === "gost" ? "GOST ESKD" : "IEC 60617"}</span>
      </div>
    </footer>
  );
}

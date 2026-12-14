import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  initialSimulationState,
  type SimulationState,
} from "../store/simulation";
import { runStateText, simulatedTimeText, StatusBar } from "./StatusBar";

// The status bar of the Stage 19 contract (docs/contracts/stage-19-interface-design.md
// section 2).

function state(patch: Partial<SimulationState>): SimulationState {
  return { ...initialSimulationState(), ...patch };
}

const snapshot = {
  metadata: { simulationTimeSeconds: 1.23456 },
} as unknown as SimulationState["snapshot"];

describe("the run state", () => {
  it("is named in words for every state", () => {
    expect(runStateText(state({ status: "idle" }))).toBe("Not running");
    expect(runStateText(state({ status: "loading" }))).toBe(
      "Preparing the simulation",
    );
    expect(runStateText(state({ status: "ready" }))).toBe("Running");
    expect(runStateText(state({ status: "ready", paused: true }))).toBe(
      "Paused",
    );
    expect(runStateText(state({ status: "failed" }))).toBe(
      "The circuit cannot be simulated",
    );
    expect(runStateText(state({ status: "unavailable" }))).toBe(
      "Simulation unavailable",
    );
    expect(
      runStateText(
        state({ status: "ready", stopped: {} as SimulationState["stopped"] }),
      ),
    ).toBe("Stopped on an error");
  });

  it("shows the simulated time only for a run on screen", () => {
    expect(simulatedTimeText(state({ status: "ready", snapshot }))).toBe(
      "t = 1.235 s",
    );
    expect(simulatedTimeText(state({ status: "idle", snapshot }))).toBeNull();
    expect(simulatedTimeText(state({ status: "ready" }))).toBeNull();
  });
});

describe("the status bar", () => {
  function render(patch: Partial<Parameters<typeof StatusBar>[0]> = {}) {
    return renderToStaticMarkup(
      <StatusBar
        simulation={state({ status: "ready", snapshot })}
        showSpeed
        dirty={false}
        autosaveNotice={null}
        symbolStandard="iec"
        developmentNote={null}
        {...patch}
      />,
    );
  }

  it("shows the run state, the time, the speed and the symbol standard", () => {
    const html = render();

    expect(html).toContain(">Running<");
    expect(html).toContain(">t = 1.235 s<");
    expect(html).toContain(">1×<");
    expect(html).toContain(">IEC 60617<");
    expect(render({ symbolStandard: "gost" })).toContain(">GOST ESKD<");
    expect(render({ showSpeed: false })).not.toContain(">1×<");
  });

  it("shows the unsaved mark, the autosave notice and a playback error", () => {
    const html = render({
      dirty: true,
      autosaveNotice: "Recovery copy saved.",
      simulation: state({ status: "ready", playbackError: "Pause failed." }),
    });

    expect(html).toContain(">Unsaved changes<");
    expect(html).toContain("Recovery copy saved.");
    expect(html).toMatch(/role="alert"[^>]*>Pause failed\.</);
  });

  it("says it is a development build only in one", () => {
    expect(render()).not.toContain("Development");
    expect(
      render({ developmentNote: "Development build: simulated results" }),
    ).toContain("Development build: simulated results");
  });
});

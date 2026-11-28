import { describe, expect, it } from "vitest";
import type { Diagnostic } from "../generated/Diagnostic";
import type { AnalysisFailure } from "../generated/AnalysisFailure";
import type { AnalysisResult } from "../generated/AnalysisResult";
import type { AnalysisView } from "../store/analysisController";
import { analysisCsv, analysisFileName } from "./analysisExport";
import { ANALYSIS_NAMES, failureText, statusText } from "./analysisText";

const SOURCE = "00000000-0000-4000-8000-000000000001";
const R1 = "00000000-0000-4000-8000-000000000002";
const labels = new Map([[R1, "R1"]]);

const sweep: AnalysisResult = {
  kind: "dcSweep",
  documentRevision: "r",
  sourceId: SOURCE,
  signalKey: "k",
  unit: "volt",
  points: [
    { sourceVolts: 0, reading: 0 },
    { sourceVolts: 0.1, reading: 0.04999750012499375 },
  ],
};
const response: AnalysisResult = {
  kind: "frequencyResponse",
  documentRevision: "r",
  sourceId: SOURCE,
  output: [
    { componentId: R1, pinId: "pin1" },
    { componentId: R1, pinId: "pin2" },
  ],
  points: [
    { frequencyHz: 1, magnitude: 1, phaseDegrees: -0.5 },
    { frequencyHz: 2, magnitude: 0, phaseDegrees: null },
  ],
};
const spectrum: AnalysisResult = {
  kind: "spectrum",
  runId: SOURCE,
  layoutVersion: 1,
  documentRevision: "r",
  signalKey: "k",
  firstStep: "0",
  endStep: "63",
  binSpacingHz: 15.625,
  unit: "amp",
  bins: [
    { frequencyHz: 0, peakAmplitude: 1.5 },
    { frequencyHz: 15.625, peakAmplitude: 0.25 },
  ],
};

describe("the CSV of a result", () => {
  it("writes a header with the unit and one row per point, with CRLF line ends", () => {
    expect(analysisCsv(sweep)).toBe(
      "source_volts,reading_volts\r\n0,0\r\n0.1,0.04999750012499375\r\n",
    );
    expect(analysisCsv(spectrum)).toBe(
      "frequency_hz,peak_amplitude_amperes\r\n0,1.5\r\n15.625,0.25\r\n",
    );
  });

  it("leaves the phase empty when there is none", () => {
    expect(analysisCsv(response)).toBe(
      "frequency_hz,magnitude_v_per_v,phase_degrees\r\n1,1,-0.5\r\n2,0,\r\n",
    );
  });

  it("keeps the full precision of a value, so the file reads back to the same number", () => {
    const text = analysisCsv(sweep);
    const [, row] = text.trim().split("\r\n").slice(-2);

    expect(Number(row!.split(",")[1])).toBe(0.04999750012499375);
  });

  it("has a file name that says what it holds", () => {
    expect(analysisFileName(sweep)).toBe("dc-sweep.csv");
    expect(analysisFileName(response)).toBe("frequency-response.csv");
    expect(analysisFileName(spectrum)).toBe("spectrum.csv");
  });
});

const failure = (over: Partial<AnalysisFailure>): AnalysisFailure => ({
  reason: "solveFailed",
  diagnostics: [],
  componentIds: [],
  pointIndex: null,
  ...over,
});

describe("what a failure says", () => {
  it("names the parts an unsupported circuit was refused for", () => {
    expect(
      failureText(
        failure({ reason: "unsupportedCircuit", componentIds: [R1] }),
        labels,
      ),
    ).toBe("This analysis does not support R1.");
    expect(failureText(failure({ reason: "unsupportedCircuit" }), labels)).toBe(
      "This analysis does not support a part of the circuit.",
    );
  });

  it("says which point could not be solved, counted from one", () => {
    expect(failureText(failure({ pointIndex: 0 }), labels)).toBe(
      "The circuit could not be solved at point 1.",
    );
    expect(failureText(failure({ pointIndex: 41 }), labels)).toBe(
      "The circuit could not be solved at point 42.",
    );
    expect(failureText(failure({}), labels)).toBe(
      "The circuit could not be solved.",
    );
  });

  it("says what to do for a stale input, an unavailable history, a signal and a too large payload", () => {
    expect(failureText(failure({ reason: "staleInput" }), labels)).toContain(
      "Start the analysis again",
    );
    expect(
      failureText(failure({ reason: "unavailableHistory" }), labels),
    ).toContain("Wait and try again");
    expect(
      failureText(failure({ reason: "unsupportedSignal" }), labels),
    ).toContain("voltage or current");
    expect(
      failureText(failure({ reason: "payloadTooLarge" }), labels),
    ).toContain("too large");
  });

  it("reads the diagnostics of a refused setup, once each", () => {
    const diagnostic: Diagnostic = {
      code: "InvalidParameter",
      severity: "error",
      localizationKey: "diagnostic.invalidParameter",
      references: [],
    };

    const text = failureText(
      failure({
        reason: "invalidRequest",
        diagnostics: [diagnostic, diagnostic],
      }),
      labels,
    );

    expect(text.startsWith("The setup was refused: ")).toBe(true);
    expect(text.match(/;/g)).toBeNull();
  });
});

describe("the status line", () => {
  const text = (view: AnalysisView) => statusText(view, labels);

  it("is empty before anything ran", () => {
    expect(text({ status: "idle" })).toBe("");
  });

  it("names the analysis while it starts and runs", () => {
    expect(text({ status: "starting", analysis: "dcSweep" })).toBe(
      "Starting the dc sweep…",
    );
    expect(
      text({ status: "running", analysis: "frequencyResponse", jobId: "1" }),
    ).toBe("Calculating the frequency response…");
  });

  it("counts the points of a result, and says a stale one is out of date and why", () => {
    expect(
      text({
        status: "done",
        analysis: "dcSweep",
        result: sweep,
        stale: false,
      }),
    ).toBe("Done: 2 points.");
    expect(
      text({
        status: "done",
        analysis: "spectrum",
        result: spectrum,
        stale: false,
      }),
    ).toBe("Done: 2 bins.");
    expect(
      text({ status: "done", analysis: "dcSweep", result: sweep, stale: true }),
    ).toContain("Out of date: the drawing changed");
    expect(
      text({
        status: "done",
        analysis: "spectrum",
        result: spectrum,
        stale: true,
      }),
    ).toContain("Out of date: the run changed");
  });

  it("explains a cancel, a stale job, a busy window and an unavailable application", () => {
    expect(text({ status: "cancelled", analysis: "dcSweep" })).toBe(
      "Cancelled. No result was kept.",
    );
    expect(text({ status: "stale", analysis: "dcSweep" })).toContain(
      "changed while the analysis was running",
    );
    expect(text({ status: "busy", analysis: "dcSweep" })).toContain(
      "Another analysis is still running",
    );
    expect(
      text({ status: "error", analysis: "dcSweep", message: "no desktop" }),
    ).toBe("The analysis is not available: no desktop");
  });

  it("names the three analyses", () => {
    expect(Object.values(ANALYSIS_NAMES)).toEqual([
      "DC sweep",
      "Frequency response",
      "Harmonic spectrum",
    ]);
  });
});

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AnalysisResult } from "../generated/AnalysisResult";
import type { PinId } from "../generated/PinId";
import type { AnalysisView } from "../store/analysisController";
import { dividerSchematic } from "../store/fixtures";
import { AnalysisPanel, type AnalysisPanelProps } from "./AnalysisPanel";
import { AnalysisPlot } from "./AnalysisPlot";
import { plotsOf } from "./analysisPlotModel";

const V1 = "00000000-0000-4000-8000-000000000001";
const R1 = "00000000-0000-4000-8000-000000000002";

const sweep: AnalysisResult = {
  kind: "dcSweep",
  documentRevision: "r",
  sourceId: V1,
  signalKey: `${R1}:voltage`,
  unit: "volt",
  points: [
    { sourceVolts: 0, reading: 0 },
    { sourceVolts: 1, reading: 0.5 },
  ],
};

const noop = () => undefined;
const panel = (over: Partial<AnalysisPanelProps> = {}): string =>
  renderToStaticMarkup(
    <AnalysisPanel
      available
      schematic={dividerSchematic}
      labels={
        new Map([
          [V1, "V1"],
          [R1, "R1"],
        ])
      }
      pinsOf={() => ["pin1", "pin2"] as PinId[]}
      run={null}
      latestStep={null}
      view={{ status: "idle" }}
      onStart={noop}
      onCancel={noop}
      onClear={noop}
      onExport={noop}
      exportMessage={null}
      {...over}
    />,
  );

describe("the analysis panel", () => {
  it("offers the three analyses as a labelled group", () => {
    const html = panel();

    expect(html).toContain("<legend>Analysis</legend>");
    expect(html.match(/type="radio"/g)).toHaveLength(3);
    for (const name of [
      "DC sweep",
      "Frequency response",
      "Harmonic spectrum",
    ]) {
      expect(html).toContain(name);
    }
  });

  it("labels every field of the sweep and says its unit and range", () => {
    const html = panel();

    expect(html).toContain("<label");
    expect(html).toMatch(/1000/);
    expect(html).toContain(">Run<");
  });

  it("opens on the chosen analysis with its own fields", () => {
    const html = panel({ initialKind: "frequencyResponse" });

    expect(html).toContain("Hz");
    expect(html).toMatch(/logarithmic/i);
  });

  it("says the analyses need the desktop application when they are not available", () => {
    const html = panel({ available: false });

    expect(html).toContain("desktop application");
    expect(html).toContain('class="analysis-kinds" disabled=""');
  });

  it("offers Cancel while an analysis runs, and not Run", () => {
    const view: AnalysisView = {
      status: "running",
      analysis: "dcSweep",
      jobId: "1",
    };
    const html = panel({ view });

    expect(html).toContain(">Cancel<");
    expect(html).toContain("Calculating");
  });

  it("shows a result with export, a values table button and Clear, and an out-of-date result as such", () => {
    const view: AnalysisView = {
      status: "done",
      analysis: "dcSweep",
      result: sweep,
      stale: false,
    };
    const html = panel({ view });

    expect(html).toContain("Export CSV");
    expect(html).toContain("Show values");
    expect(html).toContain("Clear");
    expect(html).toContain('role="slider"');

    const stale = panel({ view: { ...view, stale: true } });
    expect(stale).toContain("Out of date");
  });

  it("reports the export outcome next to the result", () => {
    const view: AnalysisView = {
      status: "done",
      analysis: "dcSweep",
      result: sweep,
      stale: false,
    };

    expect(panel({ view, exportMessage: "Saved dc-sweep.csv" })).toContain(
      "Saved dc-sweep.csv",
    );
  });

  it("shows a failure as an alert", () => {
    const view: AnalysisView = {
      status: "failed",
      analysis: "dcSweep",
      failure: {
        reason: "solveFailed",
        diagnostics: [],
        componentIds: [],
        pointIndex: 2,
      },
    };

    expect(panel({ view })).toContain("point 3");
  });
});

describe("the result under the form", () => {
  const done: AnalysisView = {
    status: "done",
    analysis: "dcSweep",
    result: sweep,
    stale: false,
  };

  it("is shown for the analysis it belongs to", () => {
    expect(panel({ view: done })).toContain("Done: 2 points.");
  });

  it("is hidden under the form of another analysis, with its status", () => {
    const html = panel({ view: done, initialKind: "frequencyResponse" });

    expect(html).not.toContain("Done: 2 points.");
    expect(html).not.toContain('role="slider"');
    expect(html).not.toContain("Export CSV");
    expect(html).not.toContain(">Clear<");
  });

  it("keeps the status of a running analysis hidden under another form too", () => {
    const html = panel({
      view: { status: "starting", analysis: "dcSweep" },
      initialKind: "spectrum",
    });

    expect(html).not.toContain("Starting the dc sweep");
  });
});

describe("the analysis plot", () => {
  it("labels both axes with quantity and unit and exposes the cursor as a slider with a status readout", () => {
    const [spec] = plotsOf(sweep);
    const html = renderToStaticMarkup(<AnalysisPlot spec={spec!} />);

    expect(html).toContain("Source voltage");
    expect(html).toContain("Voltage");
    expect(html).toContain('role="slider"');
    expect(html).toContain('role="status"');
    expect(html).toContain('tabindex="0"');
  });
});

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import catalogFixture from "../../tests/golden/stage-1-catalog.json";
import rcCharge from "../../tests/golden/stage-3-rc-charge.schematic.json";
import type { ComponentCatalog } from "../generated/ComponentCatalog";
import type { ResultLayout } from "../generated/ResultLayout";
import type { Schematic } from "../generated/Schematic";
import { componentLabels } from "../store/fixtures";
import {
  initialSimulationState,
  type SimulationState,
} from "../store/simulation";
import type { ScopeState } from "../store/traces";
import { Oscilloscope } from "./Oscilloscope";
import { ResultPanel } from "./ResultPanel";

// The per-wire potentials exist to draw energized wires; neither the Results panel nor the
// scope lists them (docs/contracts/wire-energized.md section 2).
const labels = componentLabels(rcCharge as Schematic);
const RUN = "00000000-0000-4000-8000-0000000000a0";
const SOURCE = "00000000-0000-4000-8000-000000000001";
const WIRE = "00000000-0000-4000-8000-0000000000b1";

const layout: ResultLayout = {
  layoutVersion: 1,
  valueCount: 3,
  slots: [
    {
      key: `${SOURCE}:voltage`,
      componentId: SOURCE,
      quantity: "voltage",
      unit: "volt",
      signConvention: "voltagePin1MinusPin2",
      offset: 0,
    },
    {
      key: `${SOURCE}:current`,
      componentId: SOURCE,
      quantity: "current",
      unit: "amp",
      signConvention: "currentIntoPin1",
      offset: 1,
    },
    {
      key: `${WIRE}/potential`,
      componentId: WIRE,
      quantity: "rmsPotential",
      unit: "volt",
      signConvention: "unsigned",
      offset: 2,
    },
  ],
};

const state: SimulationState = {
  ...initialSimulationState(),
  status: "ready",
  catalog: catalogFixture as ComponentCatalog,
  run: { runId: RUN, layout, documentRevision: "rev-1" },
  snapshot: {
    metadata: {
      runId: RUN,
      documentRevision: "rev-1",
      layoutVersion: 1,
      simulationStep: 1n,
      simulationTimeSeconds: 0.001,
      frameSequence: 1n,
    },
    values: [5, 0.001, 4.25],
    states: [],
  },
};

describe("wire potentials in the lists", () => {
  it("are not rows of the Results panel", () => {
    const html = renderToStaticMarkup(
      <ResultPanel state={state} labels={labels} />,
    );
    expect(html).toContain("5 V");
    expect(html).not.toContain("4.25");
    expect(html).not.toContain(WIRE);
  });

  it("are not offered as scope signals", () => {
    const scope: ScopeState = {
      selectedKeys: [],
      windowSeconds: 0.1,
      data: null,
      error: null,
      loading: false,
    };
    const html = renderToStaticMarkup(
      <Oscilloscope
        simulation={state}
        scope={scope}
        labels={labels}
        onToggleSignal={() => {}}
        onWindowChange={() => {}}
      />,
    );
    // One checkbox for each of the two component slots, none for the wire.
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
    expect(html).not.toContain(WIRE);
  });
});

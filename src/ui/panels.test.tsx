import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import catalogFixture from "../../tests/golden/stage-1-catalog.json";
import losslessLc from "../../tests/golden/stage-3-lossless-lc.schematic.json";
import rcCharge from "../../tests/golden/stage-3-rc-charge.schematic.json";
import expectedFixture from "../../tests/golden/stage-1-divider.expected.json";
import type { ComponentCatalog } from "../generated/ComponentCatalog";
import type { Diagnostic } from "../generated/Diagnostic";
import type { Schematic } from "../generated/Schematic";
import type { ResultLayout } from "../generated/ResultLayout";
import {
  DIVIDER_OUTPUT_COMPONENT_ID,
  componentLabels,
  dividerSchematic,
} from "../store/fixtures";
import {
  initialSimulationState,
  type SimulationState,
} from "../store/simulation";
import { SchematicDocumentStore } from "../store/document";
import { Inspector } from "./Inspector";
import { optionalToggle } from "./OptionalParameterField";
import { ResultPanel } from "./ResultPanel";

const R1 = "00000000-0000-4000-8000-000000000002";
const R2 = "00000000-0000-4000-8000-000000000003";
const RUN_ID = "00000000-0000-4000-8000-0000000000a0";
const labels = componentLabels(dividerSchematic);

const layout: ResultLayout = {
  layoutVersion: 1,
  valueCount: 2,
  slots: [
    {
      key: "r1.voltage",
      componentId: R1,
      quantity: "voltage",
      unit: "volt",
      signConvention: "voltagePin1MinusPin2",
      offset: 0,
    },
    {
      key: "r2.voltage",
      componentId: R2,
      quantity: "voltage",
      unit: "volt",
      signConvention: "voltagePin1MinusPin2",
      offset: 1,
    },
  ],
};

function readyState(values: number[]): SimulationState {
  return {
    ...initialSimulationState(),
    status: "ready",
    catalog: catalogFixture as ComponentCatalog,
    run: { runId: RUN_ID, layout, documentRevision: "rev-1" },
    snapshot: {
      metadata: {
        runId: RUN_ID,
        documentRevision: "rev-1",
        layoutVersion: 1,
        simulationStep: 0n,
        simulationTimeSeconds: 0,
        frameSequence: 0n,
      },
      values,
      states: [],
    },
  };
}

const noCommit = () => {};

describe("ResultPanel", () => {
  it("shows the values the backend reported, formatted for reading", () => {
    const markup = renderToStaticMarkup(
      <ResultPanel
        state={readyState([
          expectedFixture.equalResistors.resistor1VoltageVolts,
          expectedFixture.equalResistors.resistor2VoltageVolts,
        ])}
        labels={labels}
      />,
    );

    expect(markup).toContain("R1 voltage");
    expect(markup).toContain("R2 voltage");
    expect(markup).toContain("2.499875 V");
    expect(markup).toContain("Simulation time 0.000 s");
  });

  it("keeps the divider's output component tied to R2, as the contract defines Vout", () => {
    expect(DIVIDER_OUTPUT_COMPONENT_ID).toBe(R2);
    expect(labels.get(DIVIDER_OUTPUT_COMPONENT_ID)).toBe("R2");
    expect(
      dividerSchematic.components.find(
        (component) => component.id === DIVIDER_OUTPUT_COMPONENT_ID,
      )?.typeId,
    ).toBe("resistor");
  });

  it("shows Vout first, as the voltage across the output component", () => {
    const markup = renderToStaticMarkup(
      <ResultPanel
        state={readyState([
          expectedFixture.equalResistors.resistor1VoltageVolts,
          expectedFixture.equalResistors.resistor2VoltageVolts,
        ])}
        labels={labels}
        outputComponentId={R2}
      />,
    );

    expect(markup).toContain("Vout (across R2)");
    expect(markup).toContain("<strong>2.499875 V</strong>");
    expect(markup.indexOf("Vout (across R2)")).toBeLessThan(
      markup.indexOf("R1 voltage"),
    );
  });

  it("omits Vout when the layout has no voltage for the output component", () => {
    const markup = renderToStaticMarkup(
      <ResultPanel
        state={readyState([1, 2])}
        labels={labels}
        outputComponentId="00000000-0000-4000-8000-0000000000ee"
      />,
    );

    expect(markup).not.toContain("Vout");
  });

  it("shows no Vout before there is a result", () => {
    const markup = renderToStaticMarkup(
      <ResultPanel
        state={initialSimulationState()}
        labels={labels}
        outputComponentId={R2}
      />,
    );

    expect(markup).not.toContain("Vout");
  });

  it("never renders NaN or Infinity as a reading", () => {
    const markup = renderToStaticMarkup(
      <ResultPanel
        state={readyState([Number.NaN, Number.POSITIVE_INFINITY])}
        labels={labels}
      />,
    );

    expect(markup).not.toContain("NaN");
    expect(markup).not.toContain("Infinity");
    expect(markup).toContain("—");
  });

  it("shows a missing backend as an error with no readings", () => {
    const markup = renderToStaticMarkup(
      <ResultPanel
        state={{
          ...initialSimulationState(),
          status: "unavailable",
          error: "The simulation backend is not connected yet.",
        }}
        labels={labels}
      />,
    );

    expect(markup).toContain('role="alert"');
    expect(markup).toContain("The simulation backend is not connected yet.");
    expect(markup).not.toContain("<dl");
  });

  it("explains an engine rejection with prose and the affected component", () => {
    const diagnostic: Diagnostic = {
      code: "SingularSystem",
      severity: "error",
      localizationKey: "diagnostic.singularSystem",
      references: [{ kind: "component", componentId: R1 }],
    };
    const markup = renderToStaticMarkup(
      <ResultPanel
        state={{
          ...initialSimulationState(),
          status: "failed",
          diagnostics: [diagnostic],
        }}
        labels={labels}
      />,
    );

    expect(markup).toContain(
      "The simulation could not calculate this circuit.",
    );
    expect(markup).toContain("The circuit cannot be solved as drawn.");
    expect(markup).toContain("(R1)");
    expect(markup).not.toContain("diagnostic.singularSystem");
  });

  it("names shorted phases and the marked wire beside a no-result diagnostic", () => {
    const source = "00000000-0000-4000-8000-000000000001";
    const wire = "00000000-0000-4000-8000-000000000017";
    const diagnostic: Diagnostic = {
      code: "ShortCircuit",
      severity: "error",
      localizationKey: "diagnostic.shortCircuit",
      references: [
        { kind: "pin", componentId: source, pinId: "l1" },
        { kind: "pin", componentId: source, pinId: "l2" },
        { kind: "wire", wireId: wire },
      ],
    };
    const markup = renderToStaticMarkup(
      <ResultPanel
        state={{
          ...initialSimulationState(),
          status: "failed",
          diagnostics: [diagnostic],
        }}
        labels={new Map([[source, "G1"]])}
        wireNumbers={new Map([[wire, "17"]])}
      />,
    );

    expect(markup).toContain("There is no result");
    expect(markup).toContain("Remove the direct connection");
    expect(markup).toContain("G1 L1, G1 L2, wire 17");
    expect(markup).not.toContain("<dl");
  });

  it("names an unconnected wire in a warning", () => {
    const wire = "00000000-0000-4000-8000-000000000017";
    const diagnostic: Diagnostic = {
      code: "UnconnectedWire",
      severity: "warning",
      localizationKey: "diagnostic.unconnectedWire",
      references: [{ kind: "wire", wireId: wire }],
    };
    const markup = renderToStaticMarkup(
      <ResultPanel
        state={{ ...initialSimulationState(), diagnostics: [diagnostic] }}
        labels={new Map()}
        wireNumbers={new Map([[wire, "17"]])}
      />,
    );

    expect(markup).toContain("diagnostic-warning");
    expect(markup).toContain("This wire is not connected to any component.");
    expect(markup).toContain("(wire 17)");
  });

  it("names a detached ground marker or junction so it can be found and fixed", () => {
    const diagnostics: Diagnostic[] = [
      {
        code: "DetachedReferenceMarker",
        severity: "error",
        localizationKey: "diagnostic.detachedReferenceMarker",
        references: [
          {
            kind: "referenceMarker",
            referenceMarkerId: "00000000-0000-4000-8000-0000000001b1",
          },
        ],
      },
      {
        code: "InvalidGeometry",
        severity: "error",
        localizationKey: "diagnostic.invalidGeometry",
        references: [
          {
            kind: "junction",
            junctionId: "00000000-0000-4000-8000-0000000001a1",
          },
        ],
      },
    ];
    const markup = renderToStaticMarkup(
      <ResultPanel
        state={{ ...initialSimulationState(), status: "failed", diagnostics }}
        labels={labels}
      />,
    );

    expect(markup).toContain("A ground marker is not placed on a wire or pin.");
    expect(markup).toContain("(ground marker)");
    expect(markup).toContain("(junction)");
  });

  it("keeps showing the last result while reporting a failed update", () => {
    const markup = renderToStaticMarkup(
      <ResultPanel
        state={{
          ...readyState([2.5, 2.5]),
          error: "The bridge is down.",
          updating: true,
        }}
        labels={labels}
      />,
    );

    expect(markup).toContain("2.5 V");
    expect(markup).toContain("Update failed: The bridge is down.");
    expect(markup).toContain("Updating");
  });
});

describe("Inspector", () => {
  it("offers both resistors with values shown in convenient units", () => {
    const markup = renderToStaticMarkup(
      <Inspector
        state={readyState([1, 2])}
        schematic={dividerSchematic}
        labels={labels}
        onCommit={noCommit}
      />,
    );

    expect(markup).toContain("R1 resistance");
    expect(markup).toContain("R2 resistance");
    expect(markup.match(/value="1 kΩ"/g)).toHaveLength(2);
    expect(markup).not.toContain("disabled");
  });

  it("offers every catalog parameter of the voltage source", () => {
    const markup = renderToStaticMarkup(
      <Inspector
        state={readyState([1, 2])}
        schematic={dividerSchematic}
        labels={labels}
        onCommit={noCommit}
      />,
    );

    expect(markup).toContain("V1 voltage");
    expect(markup).toContain("V1 internal resistance");
    expect(markup).toContain('value="5 V"');
  });

  it("keeps fields editable when the engine rejects the circuit", () => {
    const markup = renderToStaticMarkup(
      <Inspector
        state={{ ...readyState([1, 2]), status: "failed" }}
        schematic={dividerSchematic}
        labels={labels}
        onCommit={noCommit}
      />,
    );

    expect(markup).toContain("R1 resistance");
    expect(markup).not.toContain("disabled");
  });

  it("points to the palette when the schematic is empty", () => {
    const markup = renderToStaticMarkup(
      <Inspector
        state={readyState([1, 2])}
        schematic={{ ...dividerSchematic, components: [] }}
        labels={labels}
        onCommit={noCommit}
      />,
    );

    expect(markup).toContain("No components yet.");
    expect(markup).not.toContain("<input");
  });

  it("keeps document editing available when simulation is unavailable", () => {
    const markup = renderToStaticMarkup(
      <Inspector
        state={{ ...readyState([1, 2]), status: "unavailable" }}
        schematic={dividerSchematic}
        labels={labels}
        onCommit={noCommit}
      />,
    );

    expect(markup).not.toContain("disabled");
  });

  it("waits for the initial compile before forwarding document edits", () => {
    const markup = renderToStaticMarkup(
      <Inspector
        state={{ ...readyState([1, 2]), status: "loading" }}
        schematic={dividerSchematic}
        labels={labels}
        onCommit={noCommit}
      />,
    );

    // V1 voltage and internal resistance, R1, and R2.
    expect(markup.match(/disabled/g)).toHaveLength(4);
  });

  it("locks parameter fields while a project operation is pending", () => {
    const markup = renderToStaticMarkup(
      <Inspector
        state={readyState([1, 2])}
        schematic={dividerSchematic}
        labels={labels}
        disabled
        onCommit={noCommit}
      />,
    );

    expect(markup.match(/disabled/g)).toHaveLength(4);
  });

  it("says so when the catalog could not be loaded", () => {
    const markup = renderToStaticMarkup(
      <Inspector
        state={{
          ...initialSimulationState(),
          status: "unavailable",
          error: "The simulation is only available in the desktop app.",
        }}
        schematic={dividerSchematic}
        labels={labels}
        onCommit={noCommit}
      />,
    );

    expect(markup).toContain("The component catalog is unavailable.");
    expect(markup).not.toContain("Waiting for the component catalog.");
  });

  it("waits for the catalog before offering any field", () => {
    const markup = renderToStaticMarkup(
      <Inspector
        state={initialSimulationState()}
        schematic={dividerSchematic}
        labels={labels}
        onCommit={noCommit}
      />,
    );

    expect(markup).toContain("Waiting for the component catalog.");
    expect(markup).not.toContain("<input");
  });
});

describe("names after a component is deleted", () => {
  function afterDeletingR1() {
    const store = new SchematicDocumentStore(dividerSchematic);
    store.removeComponent(R1);

    return store.getState();
  }

  it("keeps naming the output component R2 in the Vout reading", () => {
    const { labels: current } = afterDeletingR1();
    const markup = renderToStaticMarkup(
      <ResultPanel
        state={readyState([
          expectedFixture.equalResistors.resistor1VoltageVolts,
          expectedFixture.equalResistors.resistor2VoltageVolts,
        ])}
        labels={current}
        outputComponentId={R2}
      />,
    );

    expect(markup).toContain("Vout (across R2)");
    expect(markup).not.toContain("Vout (across R1)");
  });

  it("still calls the deleted component R1 in a result that mentions it", () => {
    const { labels: current } = afterDeletingR1();
    const markup = renderToStaticMarkup(
      <ResultPanel
        state={readyState([1, 2])}
        labels={current}
        outputComponentId={R2}
      />,
    );

    expect(markup).toContain("R1 voltage");
    expect(markup).toContain("R2 voltage");
  });

  it("labels the remaining resistor R2 in the Inspector", () => {
    const { schematic, labels: current } = afterDeletingR1();
    const markup = renderToStaticMarkup(
      <Inspector
        state={readyState([1, 2])}
        schematic={schematic}
        labels={current}
        onCommit={noCommit}
      />,
    );

    expect(markup).toContain("R2 resistance");
    expect(markup).not.toContain("R1 resistance");
  });
});

describe("Inspector for capacitors and inductors", () => {
  const rcSchematic = rcCharge as Schematic;
  const lcSchematic = losslessLc as Schematic;

  function inspect(schematic: Schematic) {
    return renderToStaticMarkup(
      <Inspector
        state={readyState([1, 2])}
        schematic={schematic}
        labels={componentLabels(schematic)}
        onCommit={noCommit}
      />,
    );
  }

  it("edits the capacitance in convenient units", () => {
    const markup = inspect(rcSchematic);

    expect(markup).toContain("C1 capacitance");
    expect(markup).toContain('value="10 µF"');
  });

  it("shows a set initial voltage with its sign reference", () => {
    const markup = inspect(rcSchematic);

    expect(markup).toContain("Set C1 initial voltage");
    expect(markup).toMatch(/type="checkbox"[^>]*checked=""/);
    expect(markup).toContain("C1 initial voltage");
    expect(markup).toContain("Voltage V(pin1) − V(pin2) at time zero.");
  });

  it("shows an inductor's inductance and initial current", () => {
    const markup = inspect(lcSchematic);

    expect(markup).toContain("L1 inductance");
    expect(markup).toContain('value="100 mH"');
    expect(markup).toContain("Set L1 initial current");
    expect(markup).toContain("Current entering pin1 at time zero.");
  });

  it("offers an unset initial condition as an unchecked choice, with no stored value", () => {
    const unset: Schematic = {
      ...lcSchematic,
      components: lcSchematic.components.map((component) =>
        component.typeId === "inductor"
          ? {
              ...component,
              parameters: {
                inductanceHenries: component.parameters.inductanceHenries,
              },
            }
          : component,
      ),
    };
    const markup = inspect(unset);

    expect(markup).toContain("Set L1 initial current");
    expect(markup).toContain("Not set: starts from the operating point.");
    // Only the capacitor's initial voltage field is left, plus the two values.
    expect(markup.match(/type="checkbox"[^>]*checked=""/g)).toHaveLength(1);
    // No value field for it: the only "L1 initial current" label is the choice.
    expect(markup).not.toContain(">L1 initial current</label>");
  });

  it("disables the choice and the fields while the catalog is loading", () => {
    const markup = renderToStaticMarkup(
      <Inspector
        state={{ ...readyState([1, 2]), status: "loading" }}
        schematic={lcSchematic}
        labels={componentLabels(lcSchematic)}
        onCommit={noCommit}
      />,
    );

    expect(markup.match(/disabled=""/g)?.length).toBeGreaterThanOrEqual(4);
  });
});

describe("turning an initial condition on or off", () => {
  const definition = (id: "initialVoltageVolts" | "initialCurrentAmps") =>
    (catalogFixture as ComponentCatalog).componentTypes
      .flatMap((entry) => entry.parameters)
      .find((item) => item.id === id);

  it("offers the catalog's value when turned on, and removes the parameter when turned off", () => {
    const voltage = definition("initialVoltageVolts");
    const current = definition("initialCurrentAmps");
    if (!voltage || !current) throw new Error("Catalog entries are missing.");

    expect(optionalToggle(true, voltage)).toEqual({
      kind: "set",
      value: voltage.defaultValue,
    });
    expect(optionalToggle(true, current)).toEqual({
      kind: "set",
      value: current.defaultValue,
    });
    expect(optionalToggle(false, voltage)).toEqual({ kind: "clear" });
  });
});

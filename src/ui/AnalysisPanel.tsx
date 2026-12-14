import { useId, useState } from "react";
import { buildGeometryEnvelope } from "../editor/geometry";
import type { AnalysisKind } from "../generated/AnalysisKind";
import type { AnalysisRequest } from "../generated/AnalysisRequest";
import type { AnalysisResult } from "../generated/AnalysisResult";
import type { AnalysisSpacing } from "../generated/AnalysisSpacing";
import type { PinId } from "../generated/PinId";
import type { ResultLayout } from "../generated/ResultLayout";
import type { Schematic } from "../generated/Schematic";
import type { StableId } from "../generated/StableId";
import type { AnalysisView, StaleAnchor } from "../store/analysisController";
import { visibleErrors, type Refusal } from "../store/analysisSetup";
import {
  FREQUENCY_MAX_HZ,
  FREQUENCY_MIN_HZ,
  MAX_POINTS,
  MIN_POINTS,
  SAMPLE_COUNTS,
  SWEEP_MAX_VOLTS,
  validateDcSweep,
  validateFrequencyResponse,
  validateSpectrum,
  type DcSweepDraft,
  type FrequencyDraft,
  type SetupContext,
  type SpectrumDraft,
} from "../store/analysisSetup";
import { symbols } from "../symbols";
import { AnalysisPlot } from "./AnalysisPlot";
import { plotsOf } from "./analysisPlotModel";
import { ANALYSIS_NAMES, statusText } from "./analysisText";
import { slotLabel } from "./slotLabels";
import { unitSymbols } from "./units";
import { Panel } from "./Panel";

/** The run a spectrum reads, as the panel is given it. */
export interface AnalysisRun {
  readonly runId: StableId;
  readonly layout: ResultLayout;
  readonly documentRevision: string;
}

export interface AnalysisPanelProps {
  /** False in the web build: the analyses need the desktop application. */
  readonly available: boolean;
  readonly schematic: Schematic;
  readonly labels: ReadonlyMap<StableId, string>;
  /** The pins the catalog gives a component. */
  readonly pinsOf: (componentId: StableId) => readonly PinId[];
  readonly run: AnalysisRun | null;
  /** The newest public step the run has reached, or null before the first frame. */
  readonly latestStep: number | bigint | null;
  readonly view: AnalysisView;
  readonly disabled?: boolean;
  readonly onStart: (request: AnalysisRequest, anchor: StaleAnchor) => void;
  readonly onCancel: () => void;
  readonly onClear: () => void;
  readonly onExport: (result: AnalysisResult) => void;
  /** What the last export said: where the file went, or why it did not. */
  readonly exportMessage: string | null;
  /** The analysis the panel opens on; a DC sweep when left out. */
  readonly initialKind?: AnalysisKind;
}

let revisionCounter = 0;
/** A label for one snapshot of the drawing; the result carries it back. */
function nextRevision(): string {
  revisionCounter += 1;
  return `analysis-${revisionCounter}`;
}

const INITIAL_SWEEP: DcSweepDraft = {
  sourceId: "",
  signalKey: "",
  start: "0",
  stop: "10",
  points: "51",
};
const INITIAL_RESPONSE: FrequencyDraft = {
  sourceId: "",
  outputComponentId: "",
  firstPin: "",
  secondPin: "",
  start: "10",
  stop: "10k",
  points: "50",
  spacing: "logarithmic",
};
const INITIAL_SPECTRUM: SpectrumDraft = { signalKey: "", sampleCount: "256" };

interface FieldProps {
  readonly label: string;
  readonly hint?: string;
  readonly error?: string;
  readonly children: (ids: {
    id: string;
    describedBy: string | undefined;
    invalid: boolean;
  }) => React.ReactNode;
}

/** A labelled field: the hint and the error are tied to the control, and the error is announced. */
function Field({ label, hint, error, children }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy =
    [hint ? hintId : null, error ? errorId : null]
      .filter((value) => value !== null)
      .join(" ") || undefined;

  return (
    <div className="analysis-field">
      <label htmlFor={id}>{label}</label>
      {children({ id, describedBy, invalid: Boolean(error) })}
      {hint && (
        <p id={hintId} className="parameter-hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="panel-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function optionOf(value: string, label: string) {
  return (
    <option key={value} value={value}>
      {label}
    </option>
  );
}

/**
 * Setup, run and result of the three extra analyses (docs/contracts/stage-17-extra-analyses.md):
 * a DC sweep, a frequency response and a harmonic spectrum. Every field names its unit and range
 * and says what is wrong in words; a result is drawn with labelled axes and a cursor the keyboard
 * can move, can be read as a table and exported as CSV, and is marked out of date when the drawing
 * or the run changes.
 */
export function AnalysisPanel({
  available,
  schematic,
  labels,
  pinsOf,
  run,
  latestStep,
  view,
  disabled = false,
  onStart,
  onCancel,
  onClear,
  onExport,
  exportMessage,
  initialKind = "dcSweep",
}: AnalysisPanelProps) {
  const headingId = useId();
  const [kind, setKind] = useState<AnalysisKind>(initialKind);
  const [sweep, setSweep] = useState(INITIAL_SWEEP);
  const [response, setResponse] = useState(INITIAL_RESPONSE);
  const [spectrum, setSpectrum] = useState(INITIAL_SPECTRUM);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [showValues, setShowValues] = useState(false);

  const sources = schematic.components.filter(
    (component) => component.typeId === "dc_voltage_source",
  );
  const signals = (run?.layout.slots ?? []).filter(
    (slot) =>
      (slot.quantity === "voltage" && slot.unit === "volt") ||
      (slot.quantity === "current" && slot.unit === "amp"),
  );
  const signalKeys = signals.map((slot) => slot.key);
  const sourceIds = sources.map((source) => source.id);
  const running = view.status === "starting" || view.status === "running";

  // A choice that is no longer in the drawing falls back to the first one there is.
  const pick = (value: string, options: readonly string[]) =>
    options.includes(value) ? value : (options[0] ?? "");
  const sweepNow = {
    ...sweep,
    sourceId: pick(sweep.sourceId, sourceIds),
    signalKey: pick(sweep.signalKey, signalKeys),
  };
  const outputComponent = pick(
    response.outputComponentId,
    schematic.components.map((component) => component.id),
  );
  const outputPins = outputComponent ? pinsOf(outputComponent) : [];
  const responseNow = {
    ...response,
    sourceId: pick(response.sourceId, sourceIds),
    outputComponentId: outputComponent,
    firstPin: pick(response.firstPin, outputPins),
    secondPin: pick(
      response.secondPin,
      outputPins.filter((pin) => pin !== pick(response.firstPin, outputPins)),
    ),
  };
  const spectrumNow = {
    ...spectrum,
    signalKey: pick(spectrum.signalKey, signalKeys),
  };

  // The refusals belong to the setup they were made for: an edit of it takes them off.
  const draftKey = JSON.stringify([
    kind,
    kind === "dcSweep"
      ? sweepNow
      : kind === "frequencyResponse"
        ? responseNow
        : spectrumNow,
  ]);
  const errors = visibleErrors(refusal, draftKey);

  const run_ = (): void => {
    let context: SetupContext;
    try {
      context = {
        schematic,
        geometry: buildGeometryEnvelope(schematic, symbols),
        revision: nextRevision(),
        pinsOf,
      };
    } catch (error) {
      setRefusal({
        key: draftKey,
        errors: {
          form:
            error instanceof Error
              ? error.message
              : "The drawing has no valid geometry yet.",
        },
      });
      return;
    }

    const checked =
      kind === "dcSweep"
        ? validateDcSweep(sweepNow, signalKeys, context)
        : kind === "frequencyResponse"
          ? validateFrequencyResponse(responseNow, context)
          : validateSpectrum(
              spectrumNow,
              signalKeys,
              run && {
                runId: run.runId,
                layoutVersion: run.layout.layoutVersion,
                documentRevision: run.documentRevision,
                latestStep,
              },
            );

    if (!checked.ok) {
      setRefusal({
        key: draftKey,
        errors: checked.errors as Record<string, string>,
      });
      return;
    }

    setRefusal(null);
    onStart(
      checked.request,
      kind === "spectrum" && run
        ? { kind: "run", runId: run.runId, revision: run.documentRevision }
        : { kind: "document", schematic },
    );
  };

  // What is shown under the form is the analysis the form is set for; another one's stays hidden.
  const shown: AnalysisView =
    view.status !== "idle" && view.analysis !== kind
      ? { status: "idle" }
      : view;
  const result = shown.status === "done" ? shown.result : null;
  const stale = shown.status === "done" && shown.stale;
  const plots = result ? plotsOf(result) : [];
  const status = statusText(shown, labels);
  const nameOf = (id: StableId) => labels.get(id) ?? "Part";

  return (
    <Panel
      id="analyses"
      title="Analyses"
      headingId={headingId}
      className="analysis-panel"
    >
      {!available && (
        <p className="panel-note" role="status">
          The analyses need the desktop application.
        </p>
      )}
      <fieldset className="analysis-kinds" disabled={running || !available}>
        <legend>Analysis</legend>
        {(Object.keys(ANALYSIS_NAMES) as AnalysisKind[]).map((name) => (
          <label key={name}>
            <input
              type="radio"
              name="analysis-kind"
              value={name}
              checked={kind === name}
              onChange={() => {
                setKind(name);
                setRefusal(null);
              }}
            />{" "}
            {ANALYSIS_NAMES[name]}
          </label>
        ))}
      </fieldset>

      <form
        className="analysis-setup"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          run_();
        }}
      >
        <fieldset disabled={running || !available || disabled}>
          <legend>{ANALYSIS_NAMES[kind]} setup</legend>

          {kind === "dcSweep" && (
            <>
              <p className="panel-note">
                Varies one DC voltage source and reads one voltage or current of
                the circuit at each step. The source keeps its internal
                resistance.
              </p>
              <Field label="Source to vary" error={errors.sourceId}>
                {(ids) => (
                  <select
                    id={ids.id}
                    aria-describedby={ids.describedBy}
                    aria-invalid={ids.invalid}
                    value={sweepNow.sourceId}
                    onChange={(event) =>
                      setSweep({ ...sweepNow, sourceId: event.target.value })
                    }
                  >
                    {sources.length === 0 && optionOf("", "No DC source")}
                    {sources.map((source) =>
                      optionOf(source.id, nameOf(source.id)),
                    )}
                  </select>
                )}
              </Field>
              <Field
                label="Reading"
                error={errors.signalKey}
                hint={
                  run ? undefined : "Start the simulation to choose a reading."
                }
              >
                {(ids) => (
                  <select
                    id={ids.id}
                    aria-describedby={ids.describedBy}
                    aria-invalid={ids.invalid}
                    value={sweepNow.signalKey}
                    onChange={(event) =>
                      setSweep({ ...sweepNow, signalKey: event.target.value })
                    }
                  >
                    {signals.length === 0 && optionOf("", "No signals yet")}
                    {signals.map((slot) =>
                      optionOf(
                        slot.key,
                        `${slotLabel(slot, labels)} (${unitSymbols[slot.unit]})`,
                      ),
                    )}
                  </select>
                )}
              </Field>
              <Field
                label="Start voltage (V)"
                error={errors.start}
                hint={`${-SWEEP_MAX_VOLTS} V to ${SWEEP_MAX_VOLTS} V, for example 0 or 500m`}
              >
                {(ids) => (
                  <input
                    id={ids.id}
                    type="text"
                    inputMode="decimal"
                    aria-describedby={ids.describedBy}
                    aria-invalid={ids.invalid}
                    value={sweep.start}
                    onChange={(event) =>
                      setSweep({ ...sweepNow, start: event.target.value })
                    }
                  />
                )}
              </Field>
              <Field label="Stop voltage (V)" error={errors.stop}>
                {(ids) => (
                  <input
                    id={ids.id}
                    type="text"
                    inputMode="decimal"
                    aria-describedby={ids.describedBy}
                    aria-invalid={ids.invalid}
                    value={sweep.stop}
                    onChange={(event) =>
                      setSweep({ ...sweepNow, stop: event.target.value })
                    }
                  />
                )}
              </Field>
              <Field
                label="Points"
                error={errors.points}
                hint={`${MIN_POINTS} to ${MAX_POINTS}, evenly spaced, the ends included`}
              >
                {(ids) => (
                  <input
                    id={ids.id}
                    type="text"
                    inputMode="numeric"
                    aria-describedby={ids.describedBy}
                    aria-invalid={ids.invalid}
                    value={sweep.points}
                    onChange={(event) =>
                      setSweep({ ...sweepNow, points: event.target.value })
                    }
                  />
                )}
              </Field>
            </>
          )}

          {kind === "frequencyResponse" && (
            <>
              <p className="panel-note">
                Applies a small signal at one DC source and shows the response
                across two pins of a part: the voltage at the first pin minus
                the second, for a linear circuit of sources, resistors,
                capacitors and inductors.
              </p>
              <Field label="Input source" error={errors.sourceId}>
                {(ids) => (
                  <select
                    id={ids.id}
                    aria-describedby={ids.describedBy}
                    aria-invalid={ids.invalid}
                    value={responseNow.sourceId}
                    onChange={(event) =>
                      setResponse({
                        ...responseNow,
                        sourceId: event.target.value,
                      })
                    }
                  >
                    {sources.length === 0 && optionOf("", "No DC source")}
                    {sources.map((source) =>
                      optionOf(source.id, nameOf(source.id)),
                    )}
                  </select>
                )}
              </Field>
              <Field label="Measure across" error={errors.outputComponentId}>
                {(ids) => (
                  <select
                    id={ids.id}
                    aria-describedby={ids.describedBy}
                    aria-invalid={ids.invalid}
                    value={responseNow.outputComponentId}
                    onChange={(event) =>
                      setResponse({
                        ...responseNow,
                        outputComponentId: event.target.value,
                        firstPin: "",
                        secondPin: "",
                      })
                    }
                  >
                    {schematic.components.length === 0 &&
                      optionOf("", "No parts")}
                    {schematic.components.map((component) =>
                      optionOf(component.id, nameOf(component.id)),
                    )}
                  </select>
                )}
              </Field>
              <Field label="First pin (+)" error={errors.firstPin}>
                {(ids) => (
                  <select
                    id={ids.id}
                    aria-describedby={ids.describedBy}
                    aria-invalid={ids.invalid}
                    value={responseNow.firstPin}
                    onChange={(event) =>
                      setResponse({
                        ...responseNow,
                        firstPin: event.target.value,
                      })
                    }
                  >
                    {outputPins.map((pin) => optionOf(pin, pin))}
                  </select>
                )}
              </Field>
              <Field label="Second pin (−)" error={errors.secondPin}>
                {(ids) => (
                  <select
                    id={ids.id}
                    aria-describedby={ids.describedBy}
                    aria-invalid={ids.invalid}
                    value={responseNow.secondPin}
                    onChange={(event) =>
                      setResponse({
                        ...responseNow,
                        secondPin: event.target.value,
                      })
                    }
                  >
                    {outputPins.map((pin) => optionOf(pin, pin))}
                  </select>
                )}
              </Field>
              <Field
                label="Start frequency (Hz)"
                error={errors.start}
                hint={`${FREQUENCY_MIN_HZ} Hz to ${FREQUENCY_MAX_HZ.toLocaleString("en-US")} Hz, for example 10 or 1k`}
              >
                {(ids) => (
                  <input
                    id={ids.id}
                    type="text"
                    inputMode="decimal"
                    aria-describedby={ids.describedBy}
                    aria-invalid={ids.invalid}
                    value={response.start}
                    onChange={(event) =>
                      setResponse({
                        ...responseNow,
                        start: event.target.value,
                      })
                    }
                  />
                )}
              </Field>
              <Field label="Stop frequency (Hz)" error={errors.stop}>
                {(ids) => (
                  <input
                    id={ids.id}
                    type="text"
                    inputMode="decimal"
                    aria-describedby={ids.describedBy}
                    aria-invalid={ids.invalid}
                    value={response.stop}
                    onChange={(event) =>
                      setResponse({ ...responseNow, stop: event.target.value })
                    }
                  />
                )}
              </Field>
              <Field
                label="Points"
                error={errors.points}
                hint={`${MIN_POINTS} to ${MAX_POINTS}, the ends included`}
              >
                {(ids) => (
                  <input
                    id={ids.id}
                    type="text"
                    inputMode="numeric"
                    aria-describedby={ids.describedBy}
                    aria-invalid={ids.invalid}
                    value={response.points}
                    onChange={(event) =>
                      setResponse({
                        ...responseNow,
                        points: event.target.value,
                      })
                    }
                  />
                )}
              </Field>
              <Field label="Spacing" error={errors.spacing}>
                {(ids) => (
                  <select
                    id={ids.id}
                    aria-describedby={ids.describedBy}
                    aria-invalid={ids.invalid}
                    value={response.spacing}
                    onChange={(event) =>
                      setResponse({
                        ...responseNow,
                        spacing: event.target.value as AnalysisSpacing,
                      })
                    }
                  >
                    {optionOf("logarithmic", "Logarithmic")}
                    {optionOf("linear", "Linear")}
                  </select>
                )}
              </Field>
            </>
          )}

          {kind === "spectrum" && (
            <>
              <p className="panel-note">
                Shows the harmonic content of the newest samples the running
                simulation has recorded, one per millisecond, up to 500 Hz. A
                Hann window is applied, so a tone between two bins spreads into
                its neighbors.
              </p>
              <Field
                label="Signal"
                error={errors.signalKey}
                hint={
                  run ? undefined : "Start the simulation to choose a signal."
                }
              >
                {(ids) => (
                  <select
                    id={ids.id}
                    aria-describedby={ids.describedBy}
                    aria-invalid={ids.invalid}
                    value={spectrumNow.signalKey}
                    onChange={(event) =>
                      setSpectrum({
                        ...spectrumNow,
                        signalKey: event.target.value,
                      })
                    }
                  >
                    {signals.length === 0 && optionOf("", "No signals yet")}
                    {signals.map((slot) =>
                      optionOf(
                        slot.key,
                        `${slotLabel(slot, labels)} (${unitSymbols[slot.unit]})`,
                      ),
                    )}
                  </select>
                )}
              </Field>
              <Field
                label="Samples"
                error={errors.sampleCount}
                hint={`${SAMPLE_COUNTS.join(", ")}; the bins are ${(1000 / Number(spectrumNow.sampleCount || 256)).toPrecision(4)} Hz apart`}
              >
                {(ids) => (
                  <select
                    id={ids.id}
                    aria-describedby={ids.describedBy}
                    aria-invalid={ids.invalid}
                    value={spectrum.sampleCount}
                    onChange={(event) =>
                      setSpectrum({
                        ...spectrumNow,
                        sampleCount: event.target.value,
                      })
                    }
                  >
                    {SAMPLE_COUNTS.map((count) =>
                      optionOf(String(count), String(count)),
                    )}
                  </select>
                )}
              </Field>
            </>
          )}

          {errors.form && (
            <p className="panel-error" role="alert">
              {errors.form}
            </p>
          )}
          <div className="analysis-actions">
            <button type="submit" className="toolbar-button">
              Run
            </button>
          </div>
        </fieldset>
        {running && (
          <div className="analysis-actions">
            <button type="button" className="toolbar-button" onClick={onCancel}>
              Cancel
            </button>
          </div>
        )}
      </form>

      <p className="analysis-status" role="status" aria-live="polite">
        {status}
      </p>

      {result && (
        <div className="analysis-result">
          {stale && (
            <p className="panel-error analysis-stale-note">
              Out of date. These values no longer answer what is on screen.
            </p>
          )}
          {plots.map((spec) => (
            <AnalysisPlot key={spec.title} spec={spec} stale={stale} />
          ))}
          <div className="analysis-actions">
            <button
              type="button"
              className="toolbar-button"
              onClick={() => onExport(result)}
            >
              Export CSV
            </button>
            <button
              type="button"
              className="toolbar-button"
              aria-expanded={showValues}
              onClick={() => setShowValues(!showValues)}
            >
              {showValues ? "Hide values" : "Show values"}
            </button>
            <button type="button" className="toolbar-button" onClick={onClear}>
              Clear
            </button>
          </div>
          {exportMessage && (
            <p className="panel-note" role="status">
              {exportMessage}
            </p>
          )}
          {showValues && <ValuesTable result={result} />}
        </div>
      )}
      {!result &&
        shown.status !== "idle" &&
        shown.status !== "running" &&
        shown.status !== "starting" && (
          <div className="analysis-actions">
            <button type="button" className="toolbar-button" onClick={onClear}>
              Clear
            </button>
          </div>
        )}
    </Panel>
  );
}

/** The values of a result as a table, for a reader who cannot use the plot. */
function ValuesTable({ result }: { readonly result: AnalysisResult }) {
  const head: string[] =
    result.kind === "dcSweep"
      ? ["Source (V)", `Reading (${unitSymbols[result.unit]})`]
      : result.kind === "frequencyResponse"
        ? ["Frequency (Hz)", "Magnitude (V/V)", "Phase (°)"]
        : ["Frequency (Hz)", `Peak (${unitSymbols[result.unit]})`];
  const rows: (number | null)[][] =
    result.kind === "dcSweep"
      ? result.points.map((point) => [point.sourceVolts, point.reading])
      : result.kind === "frequencyResponse"
        ? result.points.map((point) => [
            point.frequencyHz,
            point.magnitude,
            point.phaseDegrees,
          ])
        : result.bins.map((bin) => [bin.frequencyHz, bin.peakAmplitude]);

  return (
    <div
      className="analysis-table-wrap"
      tabIndex={0}
      role="region"
      aria-label="Values of the result"
    >
      <table className="analysis-table">
        <caption>{ANALYSIS_NAMES[result.kind]} values</caption>
        <thead>
          <tr>
            {head.map((name) => (
              <th key={name} scope="col">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, index) => (
            <tr key={index}>
              {cells.map((cell, at) => (
                <td key={at}>
                  {cell === null ? "—" : Number(cell.toPrecision(8))}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

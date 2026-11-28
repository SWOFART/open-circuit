import type { AnalysisRequest } from "../generated/AnalysisRequest";
import type { AnalysisSpacing } from "../generated/AnalysisSpacing";
import type { GeometryEnvelope } from "../generated/GeometryEnvelope";
import type { PinId } from "../generated/PinId";
import type { Schematic } from "../generated/Schematic";
import type { StableId } from "../generated/StableId";
import { parseSi } from "../ui/units";

// The setup of an analysis (docs/contracts/stage-17-extra-analyses.md sections 1 to 4): what the
// user types, and the checks the interface makes before it asks. The Engine validates every
// request again and refuses what it does not accept; these checks only tell the user early and in
// words which field is wrong, with the range the contract allows.

/** The bounds of the contract, in the units the fields use. */
export const SWEEP_MAX_VOLTS = 1000;
export const FREQUENCY_MIN_HZ = 0.01;
export const FREQUENCY_MAX_HZ = 100_000;
export const MIN_POINTS = 2;
export const MAX_POINTS = 257;
/** The sample counts of a spectrum: the powers of two from 64 to 4096. */
export const SAMPLE_COUNTS: readonly number[] = [
  64, 128, 256, 512, 1024, 2048, 4096,
];

export type SetupResult<Field extends string> =
  | { readonly ok: true; readonly request: AnalysisRequest }
  | {
      readonly ok: false;
      readonly errors: Readonly<Partial<Record<Field, string>>>;
    };

/** What a setup needs to know about the open document and run. */
export interface SetupContext {
  readonly schematic: Schematic;
  readonly geometry: GeometryEnvelope;
  /** The label of this snapshot of the drawing: a result carries it back, so it can be told stale. */
  readonly revision: string;
  /** The pins the catalog gives a component, in the order it lists them. */
  readonly pinsOf: (componentId: StableId) => readonly PinId[];
}

export interface DcSweepDraft {
  readonly sourceId: string;
  readonly signalKey: string;
  readonly start: string;
  readonly stop: string;
  readonly points: string;
}
export type DcSweepField = keyof DcSweepDraft;

export interface FrequencyDraft {
  readonly sourceId: string;
  readonly outputComponentId: string;
  readonly firstPin: string;
  readonly secondPin: string;
  readonly start: string;
  readonly stop: string;
  readonly points: string;
  readonly spacing: AnalysisSpacing;
}
export type FrequencyField = keyof FrequencyDraft;

export interface SpectrumDraft {
  readonly signalKey: string;
  readonly sampleCount: string;
}
export type SpectrumField = keyof SpectrumDraft;

/** A whole number of points in the contract's range, or why not. */
export function parsePointCount(text: string): number | string {
  const trimmed = text.trim();
  if (trimmed === "") {
    return "Enter a number of points.";
  }
  if (!/^\d+$/.test(trimmed)) {
    return "Use a whole number of points.";
  }

  const count = Number(trimmed);
  return count >= MIN_POINTS && count <= MAX_POINTS
    ? count
    : `Use ${MIN_POINTS} to ${MAX_POINTS} points.`;
}

function parseQuantity(
  text: string,
  unit: "volt" | "hertz",
  describe: string,
): number | string {
  const parsed = parseSi(text, unit);
  if (parsed.ok) {
    return parsed.value;
  }

  return parsed.reason === "empty"
    ? `Enter ${describe}.`
    : parsed.reason === "not-finite"
      ? "That number is too large."
      : `Enter ${describe} as a number, for example ${unit === "volt" ? "2.5 or 500m" : "50 or 1k"}.`;
}

function sourceError(schematic: Schematic, id: string): string | null {
  const source = schematic.components.find((component) => component.id === id);
  if (!source) {
    return "Choose a DC voltage source.";
  }
  return source.typeId === "dc_voltage_source"
    ? null
    : "The input must be a DC voltage source.";
}

/**
 * A DC sweep (section 2): one DC source is varied between two endpoints in 2 to 257 even steps
 * and one voltage or current of the run is read at each. The endpoints are finite, distinct and
 * within 1,000 V; ascending and descending are both allowed.
 */
export function validateDcSweep(
  draft: DcSweepDraft,
  signals: readonly string[],
  context: SetupContext,
): SetupResult<DcSweepField> {
  const errors: Partial<Record<DcSweepField, string>> = {};

  const source = sourceError(context.schematic, draft.sourceId);
  if (source) errors.sourceId = source;
  if (!signals.includes(draft.signalKey)) {
    errors.signalKey = "Choose the voltage or current to read.";
  }

  const start = parseQuantity(draft.start, "volt", "the start voltage");
  const stop = parseQuantity(draft.stop, "volt", "the stop voltage");
  if (typeof start === "string") errors.start = start;
  if (typeof stop === "string") errors.stop = stop;
  if (typeof start === "number" && Math.abs(start) > SWEEP_MAX_VOLTS) {
    errors.start = `Use ${-SWEEP_MAX_VOLTS} V to ${SWEEP_MAX_VOLTS} V.`;
  }
  if (typeof stop === "number" && Math.abs(stop) > SWEEP_MAX_VOLTS) {
    errors.stop = `Use ${-SWEEP_MAX_VOLTS} V to ${SWEEP_MAX_VOLTS} V.`;
  }
  if (
    !errors.start &&
    !errors.stop &&
    typeof start === "number" &&
    typeof stop === "number" &&
    start === stop
  ) {
    errors.stop = "The stop voltage must differ from the start voltage.";
  }

  const points = parsePointCount(draft.points);
  if (typeof points === "string") errors.points = points;

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    request: {
      kind: "dcSweep",
      schematic: context.schematic,
      geometry: context.geometry,
      documentRevision: context.revision,
      sourceId: draft.sourceId,
      signalKey: draft.signalKey,
      startVolts: start as number,
      stopVolts: stop as number,
      pointCount: points as number,
    },
  };
}

/**
 * A frequency response (section 3): the response of one pair of pins to a unit signal at one DC
 * source, between two frequencies of 0.01 Hz to 100 kHz in 2 to 257 linear or logarithmic steps.
 * The output is the voltage at the first pin minus the voltage at the second.
 */
export function validateFrequencyResponse(
  draft: FrequencyDraft,
  context: SetupContext,
): SetupResult<FrequencyField> {
  const errors: Partial<Record<FrequencyField, string>> = {};

  const source = sourceError(context.schematic, draft.sourceId);
  if (source) errors.sourceId = source;

  const component = context.schematic.components.find(
    (candidate) => candidate.id === draft.outputComponentId,
  );
  const pins = component ? context.pinsOf(component.id) : [];
  if (!component) {
    errors.outputComponentId = "Choose the component to measure across.";
  }
  const first = pins.find((pin) => pin === draft.firstPin);
  const second = pins.find((pin) => pin === draft.secondPin);
  if (component && !first) errors.firstPin = "Choose the first pin.";
  if (component && !second) errors.secondPin = "Choose the second pin.";
  if (first && second && first === second) {
    errors.secondPin = "The two pins must be different.";
  }

  const range = `${FREQUENCY_MIN_HZ} Hz to ${FREQUENCY_MAX_HZ.toLocaleString("en-US")} Hz`;
  const start = parseQuantity(draft.start, "hertz", "the start frequency");
  const stop = parseQuantity(draft.stop, "hertz", "the stop frequency");
  if (typeof start === "string") errors.start = start;
  if (typeof stop === "string") errors.stop = stop;
  if (
    typeof start === "number" &&
    (start < FREQUENCY_MIN_HZ || start > FREQUENCY_MAX_HZ)
  ) {
    errors.start = `Use ${range}.`;
  }
  if (
    typeof stop === "number" &&
    (stop < FREQUENCY_MIN_HZ || stop > FREQUENCY_MAX_HZ)
  ) {
    errors.stop = `Use ${range}.`;
  }
  if (
    !errors.start &&
    !errors.stop &&
    typeof start === "number" &&
    typeof stop === "number" &&
    start >= stop
  ) {
    errors.stop = "The stop frequency must be higher than the start frequency.";
  }

  const points = parsePointCount(draft.points);
  if (typeof points === "string") errors.points = points;
  if (draft.spacing !== "linear" && draft.spacing !== "logarithmic") {
    errors.spacing = "Choose linear or logarithmic spacing.";
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    request: {
      kind: "frequencyResponse",
      schematic: context.schematic,
      geometry: context.geometry,
      documentRevision: context.revision,
      sourceId: draft.sourceId,
      output: [
        { componentId: draft.outputComponentId, pinId: first as PinId },
        { componentId: draft.outputComponentId, pinId: second as PinId },
      ],
      startHz: start as number,
      stopHz: stop as number,
      pointCount: points as number,
      spacing: draft.spacing,
    },
  };
}

/** The run a spectrum reads: which run, which layout, and how far it has got. */
export interface SpectrumRun {
  readonly runId: StableId;
  readonly layoutVersion: number;
  readonly documentRevision: string;
  /** The newest public step known, or null before a frame has arrived. */
  readonly latestStep: number | bigint | null;
}

/**
 * A harmonic spectrum (section 4): the newest `sampleCount` public-step samples of one voltage or
 * current of the active run, 64 to 4096 of them in powers of two. The request names the run and
 * the layout, so a different run is refused as stale.
 */
export function validateSpectrum(
  draft: SpectrumDraft,
  signals: readonly string[],
  run: SpectrumRun | null,
): SetupResult<SpectrumField> {
  const errors: Partial<Record<SpectrumField, string>> = {};

  if (!run) {
    errors.signalKey =
      "Start a simulation first: a spectrum reads its recorded samples.";
  } else if (!signals.includes(draft.signalKey)) {
    errors.signalKey = "Choose the voltage or current to analyze.";
  }

  const count = /^\d+$/.test(draft.sampleCount.trim())
    ? Number(draft.sampleCount.trim())
    : Number.NaN;
  if (!SAMPLE_COUNTS.includes(count)) {
    errors.sampleCount = `Use 64, 128, 256, 512, 1024, 2048 or 4096 samples.`;
  }
  // Steps are counted in a number that can be larger than a JavaScript number holds, so the
  // comparison is exact.
  const latest = run?.latestStep == null ? null : BigInt(run.latestStep);
  if (run && !errors.sampleCount) {
    if (latest === null || latest + 1n < BigInt(count)) {
      errors.sampleCount = `The run has recorded ${latest === null ? 0 : (latest + 1n).toString()} samples; wait for ${count}.`;
    }
  }

  if (Object.keys(errors).length > 0 || !run || latest === null) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    request: {
      kind: "spectrum",
      runId: run.runId,
      layoutVersion: run.layoutVersion,
      documentRevision: run.documentRevision,
      signalKey: draft.signalKey,
      // A step crosses as a decimal string: it can be larger than a JavaScript number holds.
      endStep: latest.toString(),
      sampleCount: count,
    },
  };
}

/** The messages of a refused Run, with the setup (as a key) they were made for. */
export interface Refusal {
  readonly key: string;
  readonly errors: Readonly<Record<string, string>>;
}

const NO_ERRORS: Readonly<Record<string, string>> = {};

/** The refusals to show for the setup now: none once the setup differs from the refused one. */
export function visibleErrors(
  refusal: Refusal | null,
  key: string,
): Readonly<Record<string, string>> {
  return refusal !== null && refusal.key === key ? refusal.errors : NO_ERRORS;
}

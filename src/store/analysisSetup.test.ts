import { describe, expect, it } from "vitest";
import { buildGeometryEnvelope } from "../editor/geometry";
import type { PinId } from "../generated/PinId";
import { symbols } from "../symbols";
import {
  parsePointCount,
  validateDcSweep,
  validateFrequencyResponse,
  validateSpectrum,
  visibleErrors,
  type DcSweepDraft,
  type FrequencyDraft,
  type SetupContext,
  type SpectrumDraft,
  type SpectrumRun,
} from "./analysisSetup";
import { dividerSchematic } from "./fixtures";

// The setup checks of docs/contracts/stage-17-extra-analyses.md sections 2 to 4, on the divider:
// V1 (a DC source), R1 and R2.

const V1 = "00000000-0000-4000-8000-000000000001";
const R1 = "00000000-0000-4000-8000-000000000002";
const R2 = "00000000-0000-4000-8000-000000000003";
const SIGNALS = [`${R2}:voltage`, `${R1}:current`];

const context: SetupContext = {
  schematic: dividerSchematic,
  geometry: buildGeometryEnvelope(dividerSchematic, symbols),
  revision: "analysis-1",
  pinsOf: () => ["pin1", "pin2"] as PinId[],
};

const sweep: DcSweepDraft = {
  sourceId: V1,
  signalKey: SIGNALS[0]!,
  start: "-5",
  stop: "5",
  points: "11",
};
const response: FrequencyDraft = {
  sourceId: V1,
  outputComponentId: R2,
  firstPin: "pin1",
  secondPin: "pin2",
  start: "10",
  stop: "10k",
  points: "50",
  spacing: "logarithmic",
};
const spectrumRun: SpectrumRun = {
  runId: "00000000-0000-4000-8000-0000000000aa",
  layoutVersion: 1,
  documentRevision: "rev-3",
  latestStep: 500,
};
const spectrum: SpectrumDraft = { signalKey: SIGNALS[0]!, sampleCount: "256" };

describe("the number of points", () => {
  it.each(["2", "11", "257", " 100 "])("accepts %j", (text) => {
    expect(typeof parsePointCount(text)).toBe("number");
  });

  it.each([
    ["", "Enter a number of points."],
    ["1", "Use 2 to 257 points."],
    ["258", "Use 2 to 257 points."],
    ["0", "Use 2 to 257 points."],
    ["2.5", "Use a whole number of points."],
    ["-3", "Use a whole number of points."],
    ["ten", "Use a whole number of points."],
    ["1e2", "Use a whole number of points."],
  ])("refuses %j with a reason", (text, reason) => {
    expect(parsePointCount(text)).toBe(reason);
  });
});

describe("a DC sweep setup", () => {
  it("builds the request of the contract, with the endpoints as typed", () => {
    const result = validateDcSweep(sweep, SIGNALS, context);

    expect(result).toEqual({
      ok: true,
      request: {
        kind: "dcSweep",
        schematic: dividerSchematic,
        geometry: context.geometry,
        documentRevision: "analysis-1",
        sourceId: V1,
        signalKey: SIGNALS[0],
        startVolts: -5,
        stopVolts: 5,
        pointCount: 11,
      },
    });
  });

  it("reads units and prefixes: 500m is half a volt and 1.5 V is one and a half", () => {
    const result = validateDcSweep(
      { ...sweep, start: "500m", stop: "1.5 V" },
      SIGNALS,
      context,
    );

    expect(result.ok && result.request).toMatchObject({
      startVolts: 0.5,
      stopVolts: 1.5,
    });
  });

  it("allows a descending sweep and the endpoints at the limits", () => {
    expect(
      validateDcSweep(
        { ...sweep, start: "1000", stop: "-1000" },
        SIGNALS,
        context,
      ),
    ).toMatchObject({ ok: true });
    expect(
      validateDcSweep({ ...sweep, start: "5", stop: "0" }, SIGNALS, context),
    ).toMatchObject({ ok: true });
  });

  it("refuses each wrong field with a message that names the range", () => {
    const result = validateDcSweep(
      {
        sourceId: R1,
        signalKey: "nothing",
        start: "1001",
        stop: "-1001",
        points: "1",
      },
      SIGNALS,
      context,
    );

    expect(result).toEqual({
      ok: false,
      errors: {
        sourceId: "The input must be a DC voltage source.",
        signalKey: "Choose the voltage or current to read.",
        start: "Use -1000 V to 1000 V.",
        stop: "Use -1000 V to 1000 V.",
        points: "Use 2 to 257 points.",
      },
    });
  });

  it("refuses equal endpoints and text that is not a number", () => {
    const equal = validateDcSweep(
      { ...sweep, start: "3", stop: "3" },
      SIGNALS,
      context,
    );
    expect(equal).toMatchObject({
      ok: false,
      errors: { stop: "The stop voltage must differ from the start voltage." },
    });

    const text = validateDcSweep(
      { ...sweep, start: "five", stop: "" },
      SIGNALS,
      context,
    );
    expect(text).toMatchObject({
      ok: false,
      errors: {
        start: expect.stringContaining("Enter the start voltage"),
        stop: "Enter the stop voltage.",
      },
    });
  });

  it("refuses a source that is not in the drawing", () => {
    expect(
      validateDcSweep(
        { ...sweep, sourceId: "00000000-0000-4000-8000-0000000000ff" },
        SIGNALS,
        context,
      ),
    ).toMatchObject({
      ok: false,
      errors: { sourceId: "Choose a DC voltage source." },
    });
  });

  it("refuses a number too large to be a number", () => {
    expect(
      validateDcSweep({ ...sweep, start: "1e999" }, SIGNALS, context),
    ).toMatchObject({
      ok: false,
      errors: { start: "That number is too large." },
    });
  });
});

describe("a frequency response setup", () => {
  it("builds the request with the output pins in the order given and the spacing chosen", () => {
    const result = validateFrequencyResponse(response, context);

    expect(result).toEqual({
      ok: true,
      request: {
        kind: "frequencyResponse",
        schematic: dividerSchematic,
        geometry: context.geometry,
        documentRevision: "analysis-1",
        sourceId: V1,
        output: [
          { componentId: R2, pinId: "pin1" },
          { componentId: R2, pinId: "pin2" },
        ],
        startHz: 10,
        stopHz: 10_000,
        pointCount: 50,
        spacing: "logarithmic",
      },
    });
  });

  it("accepts the limits of 0.01 Hz and 100 kHz", () => {
    expect(
      validateFrequencyResponse(
        { ...response, start: "0.01", stop: "100k", spacing: "linear" },
        context,
      ),
    ).toMatchObject({ ok: true });
  });

  it("refuses frequencies outside the range, equal or reversed", () => {
    const outside = validateFrequencyResponse(
      { ...response, start: "0.001", stop: "200k" },
      context,
    );
    expect(outside).toMatchObject({
      ok: false,
      errors: {
        start: "Use 0.01 Hz to 100,000 Hz.",
        stop: "Use 0.01 Hz to 100,000 Hz.",
      },
    });

    for (const [start, stop] of [
      ["100", "100"],
      ["1k", "100"],
    ] as const) {
      expect(
        validateFrequencyResponse({ ...response, start, stop }, context),
      ).toMatchObject({
        ok: false,
        errors: {
          stop: "The stop frequency must be higher than the start frequency.",
        },
      });
    }
  });

  it("needs two different pins of a component of the drawing, and a DC source as the input", () => {
    expect(
      validateFrequencyResponse({ ...response, secondPin: "pin1" }, context),
    ).toMatchObject({
      ok: false,
      errors: { secondPin: "The two pins must be different." },
    });
    expect(
      validateFrequencyResponse(
        { ...response, firstPin: "n", secondPin: "p" },
        context,
      ),
    ).toMatchObject({
      ok: false,
      errors: {
        firstPin: "Choose the first pin.",
        secondPin: "Choose the second pin.",
      },
    });
    expect(
      validateFrequencyResponse(
        { ...response, outputComponentId: "", sourceId: R1 },
        context,
      ),
    ).toMatchObject({
      ok: false,
      errors: {
        outputComponentId: "Choose the component to measure across.",
        sourceId: "The input must be a DC voltage source.",
      },
    });
  });

  it("refuses a spacing that is not linear or logarithmic and a point count out of range", () => {
    expect(
      validateFrequencyResponse(
        { ...response, spacing: "cubic" as never, points: "300" },
        context,
      ),
    ).toMatchObject({
      ok: false,
      errors: {
        spacing: "Choose linear or logarithmic spacing.",
        points: "Use 2 to 257 points.",
      },
    });
  });
});

describe("a spectrum setup", () => {
  it("asks for the newest samples of the run, with the step as a decimal string", () => {
    const result = validateSpectrum(spectrum, SIGNALS, spectrumRun);

    expect(result).toEqual({
      ok: true,
      request: {
        kind: "spectrum",
        runId: spectrumRun.runId,
        layoutVersion: 1,
        documentRevision: "rev-3",
        signalKey: SIGNALS[0],
        endStep: "500",
        sampleCount: 256,
      },
    });
  });

  it.each(["64", "128", "256", "512", "1024", "2048", "4096"])(
    "accepts %s samples when the run has them",
    (sampleCount) => {
      expect(
        validateSpectrum({ ...spectrum, sampleCount }, SIGNALS, {
          ...spectrumRun,
          latestStep: 9999,
        }),
      ).toMatchObject({ ok: true });
    },
  );

  it.each(["63", "100", "0", "8192", "x", ""])(
    "refuses %j as a sample count",
    (sampleCount) => {
      expect(
        validateSpectrum({ ...spectrum, sampleCount }, SIGNALS, spectrumRun),
      ).toMatchObject({
        ok: false,
        errors: {
          sampleCount: "Use 64, 128, 256, 512, 1024, 2048 or 4096 samples.",
        },
      });
    },
  );

  it("waits until the run has recorded that many samples", () => {
    expect(
      validateSpectrum(spectrum, SIGNALS, { ...spectrumRun, latestStep: 100 }),
    ).toMatchObject({
      ok: false,
      errors: {
        sampleCount: "The run has recorded 101 samples; wait for 256.",
      },
    });
    expect(
      validateSpectrum(spectrum, SIGNALS, { ...spectrumRun, latestStep: null }),
    ).toMatchObject({
      ok: false,
      errors: { sampleCount: "The run has recorded 0 samples; wait for 256." },
    });
    // Exactly enough: steps 0 to 255 are 256 samples.
    expect(
      validateSpectrum(spectrum, SIGNALS, { ...spectrumRun, latestStep: 255 }),
    ).toMatchObject({ ok: true });
  });

  it("needs a run and a signal of it", () => {
    expect(validateSpectrum(spectrum, SIGNALS, null)).toMatchObject({
      ok: false,
      errors: { signalKey: expect.stringContaining("Start a simulation") },
    });
    expect(
      validateSpectrum({ ...spectrum, signalKey: "x" }, SIGNALS, spectrumRun),
    ).toMatchObject({
      ok: false,
      errors: { signalKey: "Choose the voltage or current to analyze." },
    });
  });

  it("keeps a step beyond the safe integer range exact in its request", () => {
    const result = validateSpectrum(spectrum, SIGNALS, {
      ...spectrumRun,
      latestStep: 9_007_199_254_740_991,
    });

    expect(
      result.ok && result.request.kind === "spectrum" && result.request.endStep,
    ).toBe("9007199254740991");
  });
});

describe("the refusals of a Run", () => {
  const refusal = {
    key: "setup-a",
    errors: { stop: "Use -1000 V to 1000 V." },
  };

  it("are shown while the setup is the one that was refused", () => {
    expect(visibleErrors(refusal, "setup-a")).toEqual(refusal.errors);
  });

  it("go away when the setup is edited, and come back only if it is refused again", () => {
    expect(visibleErrors(refusal, "setup-b")).toEqual({});
    expect(visibleErrors(refusal, "setup-a")).toEqual(refusal.errors);
  });

  it("are none when nothing was refused", () => {
    expect(visibleErrors(null, "setup-a")).toEqual({});
  });
});

import { describe, expect, it } from "vitest";
import type { AnalysisFailure } from "../generated/AnalysisFailure";
import type { AnalysisJobReport } from "../generated/AnalysisJobReport";
import type { AnalysisOutcome } from "../generated/AnalysisOutcome";
import type { AnalysisRequest } from "../generated/AnalysisRequest";
import type { AnalysisStart } from "../generated/AnalysisStart";
import type { Schematic } from "../generated/Schematic";
import {
  ANALYSIS_POLL_MS,
  AnalysisController,
  type AnalysisClock,
  type CurrentInputs,
  type StaleAnchor,
} from "./analysisController";
import type { AnalysisPort } from "./analysisPort";
import { dividerSchematic } from "./fixtures";

// Following one analysis job (docs/contracts/stage-17-extra-analyses.md section 5): start, poll,
// cancel, and never show a result of an old drawing or an old run as current.

const SOURCE = "00000000-0000-4000-8000-000000000001";
const RUN = "00000000-0000-4000-8000-0000000000aa";

class FakeClock implements AnalysisClock {
  private nextId = 1;
  private readonly timers = new Map<number, () => void>();
  setTimeout(callback: () => void): unknown {
    const id = this.nextId++;
    this.timers.set(id, callback);
    return id;
  }
  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number);
  }
  get pending(): number {
    return this.timers.size;
  }
  /** Runs the timers that are set now, and waits for what they started. */
  async tick(): Promise<void> {
    const due = [...this.timers.values()];
    this.timers.clear();
    due.forEach((callback) => callback());
    await flush();
  }
}

async function flush(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
}

const sweepRequest = (
  schematic: Schematic = dividerSchematic,
): AnalysisRequest => ({
  kind: "dcSweep",
  schematic,
  geometry: { components: [] },
  documentRevision: "analysis-1",
  sourceId: SOURCE,
  signalKey: "k",
  startVolts: 0,
  stopVolts: 1,
  pointCount: 2,
});

const succeeded: AnalysisOutcome = {
  status: "succeeded",
  result: {
    kind: "dcSweep",
    documentRevision: "analysis-1",
    sourceId: SOURCE,
    signalKey: "k",
    unit: "volt",
    points: [
      { sourceVolts: 0, reading: 0 },
      { sourceVolts: 1, reading: 0.5 },
    ],
  },
};

function report(outcome: AnalysisOutcome, jobId = "1"): AnalysisJobReport {
  return {
    jobId,
    analysis: "dcSweep",
    documentRevision: "analysis-1",
    outcome,
  };
}

function setup(
  over: {
    start?: () => Promise<AnalysisStart>;
    reads?: (AnalysisJobReport | null)[];
    inputs?: CurrentInputs;
  } = {},
) {
  const clock = new FakeClock();
  const calls = { start: 0, read: 0, cancel: [] as string[] };
  const reads = [...(over.reads ?? [report({ status: "running" })])];
  const port: AnalysisPort = {
    available: true,
    start: () => {
      calls.start += 1;
      return (
        over.start?.() ??
        Promise.resolve({ status: "started", jobId: "1", analysis: "dcSweep" })
      );
    },
    read: () => {
      calls.read += 1;
      return Promise.resolve(reads.length > 1 ? reads.shift()! : reads[0]!);
    },
    cancel: (jobId) => {
      calls.cancel.push(jobId);
      return Promise.resolve(report({ status: "running" }, jobId));
    },
  };
  let current: CurrentInputs = over.inputs ?? {
    schematic: dividerSchematic,
    run: null,
  };
  const controller = new AnalysisController(port, () => current, clock);
  const views: string[] = [];
  controller.subscribe(() => views.push(controller.getView().status));
  return {
    controller,
    clock,
    calls,
    views,
    change: (next: CurrentInputs) => {
      current = next;
      controller.notifyChange();
    },
  };
}

const documentAnchor: StaleAnchor = {
  kind: "document",
  schematic: dividerSchematic,
};
const runAnchor: StaleAnchor = { kind: "run", runId: RUN, revision: "rev-1" };

describe("following a job", () => {
  it("goes from starting to running to done, polling every 100 ms", async () => {
    const { controller, clock, calls, views } = setup({
      reads: [
        report({ status: "pending" }),
        report({ status: "running" }),
        report(succeeded),
      ],
    });

    await controller.start(sweepRequest(), documentAnchor);
    expect(controller.getView()).toEqual({
      status: "running",
      analysis: "dcSweep",
      jobId: "1",
    });
    expect(ANALYSIS_POLL_MS).toBe(100);

    await clock.tick();
    await clock.tick();
    expect(calls.read).toBe(2);
    expect(controller.getView().status).toBe("running");
    await clock.tick();

    expect(controller.getView()).toMatchObject({
      status: "done",
      analysis: "dcSweep",
      stale: false,
    });
    expect(views).toEqual(["starting", "running", "done"]);
    // Polling stopped with the end of the job.
    expect(clock.pending).toBe(0);
  });

  it("does not start a second job while one runs", async () => {
    const { controller, calls } = setup();

    await controller.start(sweepRequest(), documentAnchor);
    await controller.start(sweepRequest(), documentAnchor);

    expect(calls.start).toBe(1);
  });

  it("shows busy when the application says another job of the window is active", async () => {
    const { controller, clock } = setup({
      start: () => Promise.resolve({ status: "busy" }),
    });

    await controller.start(sweepRequest(), documentAnchor);

    expect(controller.getView()).toEqual({
      status: "busy",
      analysis: "dcSweep",
    });
    expect(clock.pending).toBe(0);
  });

  it("shows a refused request as a failure with its reason", async () => {
    const failure: AnalysisFailure = {
      reason: "payloadTooLarge",
      diagnostics: [],
      componentIds: [],
      pointIndex: null,
    };
    const { controller } = setup({
      start: () => Promise.resolve({ status: "rejected", failure }),
    });

    await controller.start(sweepRequest(), documentAnchor);

    expect(controller.getView()).toEqual({
      status: "failed",
      analysis: "dcSweep",
      failure,
    });
  });

  it("shows the failure of a job with its reason and no points", async () => {
    const failure: AnalysisFailure = {
      reason: "solveFailed",
      diagnostics: [],
      componentIds: [],
      pointIndex: 3,
    };
    const { controller, clock } = setup({
      reads: [report({ status: "failed", failure })],
    });

    await controller.start(sweepRequest(), documentAnchor);
    await clock.tick();

    expect(controller.getView()).toEqual({
      status: "failed",
      analysis: "dcSweep",
      failure,
    });
  });

  it("says why when the application cannot be reached", async () => {
    const { controller } = setup({
      start: () =>
        Promise.reject(
          new Error("Analyses are available in the desktop app only."),
        ),
    });

    await controller.start(sweepRequest(), documentAnchor);

    expect(controller.getView()).toEqual({
      status: "error",
      analysis: "dcSweep",
      message: "Analyses are available in the desktop app only.",
    });
  });

  it("asks the application to cancel and shows the cancelled end it reports", async () => {
    const { controller, clock, calls } = setup({
      reads: [report({ status: "running" }), report({ status: "cancelled" })],
    });
    await controller.start(sweepRequest(), documentAnchor);

    await controller.cancel();
    expect(calls.cancel).toEqual(["1"]);
    await clock.tick();
    await clock.tick();

    expect(controller.getView()).toEqual({
      status: "cancelled",
      analysis: "dcSweep",
    });
  });

  it("treats a job the application no longer has as stale, not as a result", async () => {
    const { controller, clock } = setup({ reads: [null] });
    await controller.start(sweepRequest(), runAnchor);

    await clock.tick();

    expect(controller.getView()).toEqual({
      status: "stale",
      analysis: "dcSweep",
    });
  });

  it("can be cleared once it has ended, but not while it runs", async () => {
    const { controller, clock } = setup({ reads: [report(succeeded)] });
    await controller.start(sweepRequest(), documentAnchor);
    controller.clear();
    expect(controller.getView().status).toBe("running");

    await clock.tick();
    controller.clear();

    expect(controller.getView()).toEqual({ status: "idle" });
  });
});

describe("stale results", () => {
  it("cancels a running job when the drawing changes and never shows its result", async () => {
    const { controller, clock, calls, change } = setup({
      reads: [report({ status: "running" }), report(succeeded)],
    });
    await controller.start(sweepRequest(), documentAnchor);

    change({ schematic: { ...dividerSchematic }, run: null });
    await flush();

    expect(controller.getView()).toEqual({
      status: "stale",
      analysis: "dcSweep",
    });
    expect(calls.cancel).toEqual(["1"]);
    // The job's later answer is dropped, and polling has stopped.
    await clock.tick();
    expect(controller.getView().status).toBe("stale");
    expect(calls.read).toBe(0);
  });

  it("marks a shown result out of date when the drawing changes", async () => {
    const { controller, clock, change } = setup({ reads: [report(succeeded)] });
    await controller.start(sweepRequest(), documentAnchor);
    await clock.tick();
    expect(controller.getView()).toMatchObject({
      status: "done",
      stale: false,
    });

    change({ schematic: { ...dividerSchematic }, run: null });

    expect(controller.getView()).toMatchObject({ status: "done", stale: true });
  });

  it("marks a result of a drawing that changed while it ran as out of date at once", async () => {
    const { controller, clock } = setup({ reads: [report(succeeded)] });
    // The anchor is a drawing that is no longer the current one when the result arrives.
    await controller.start(sweepRequest(), {
      kind: "document",
      schematic: { ...dividerSchematic },
    });
    await clock.tick();

    expect(controller.getView()).toMatchObject({ status: "done", stale: true });
  });

  it("keeps a spectrum current while its run is the run on screen, and stales it for another run or revision", async () => {
    const { controller, clock, change } = setup({
      reads: [report(succeeded)],
      inputs: {
        schematic: dividerSchematic,
        run: { runId: RUN, revision: "rev-1" },
      },
    });
    const inputs = (runId: string, revision: string): CurrentInputs => ({
      schematic: dividerSchematic,
      run: { runId, revision },
    });
    await controller.start(sweepRequest(), runAnchor);
    await clock.tick();

    // Edits of the drawing do not stale a spectrum: it answers a run, not the drawing.
    change({
      schematic: { ...dividerSchematic },
      run: { runId: RUN, revision: "rev-1" },
    });
    expect(controller.getView()).toMatchObject({ stale: false });

    change(inputs(RUN, "rev-2"));
    expect(controller.getView()).toMatchObject({ stale: true });
  });

  it("stales a spectrum when its run is replaced or there is no run", async () => {
    const { controller, clock, change } = setup({ reads: [report(succeeded)] });
    await controller.start(sweepRequest(), runAnchor);
    await clock.tick();

    change({
      schematic: dividerSchematic,
      run: { runId: "00000000-0000-4000-8000-0000000000bb", revision: "rev-1" },
    });
    expect(controller.getView()).toMatchObject({ stale: true });
  });

  it("does nothing when nothing it answers has changed", async () => {
    const { controller, clock, calls, change } = setup({
      reads: [report(succeeded)],
    });
    await controller.start(sweepRequest(), documentAnchor);
    await clock.tick();

    change({ schematic: dividerSchematic, run: null });

    expect(controller.getView()).toMatchObject({
      status: "done",
      stale: false,
    });
    expect(calls.cancel).toEqual([]);
  });

  it("ignores the late answer of a job after the controller is disposed", async () => {
    const { controller, clock, calls } = setup({
      reads: [report({ status: "running" }), report(succeeded)],
    });
    await controller.start(sweepRequest(), documentAnchor);

    controller.dispose();
    await clock.tick();

    expect(calls.read).toBe(0);
    expect(controller.getView().status).toBe("running");
  });
  it("cancels a job that starts after an edit came during the start", async () => {
    let answer!: (start: AnalysisStart) => void;
    const { controller, calls, change } = setup({
      start: () => new Promise<AnalysisStart>((resolve) => (answer = resolve)),
    });
    const running = controller.start(sweepRequest(), documentAnchor);

    change({ schematic: { ...dividerSchematic }, run: null });
    answer({ status: "started", jobId: "7", analysis: "dcSweep" });
    await running;

    expect(calls.cancel).toEqual(["7"]);
    expect(controller.getView().status).toBe("stale");
  });

  it("cancels a job that starts after the controller is disposed", async () => {
    let answer!: (start: AnalysisStart) => void;
    const { controller, calls } = setup({
      start: () => new Promise<AnalysisStart>((resolve) => (answer = resolve)),
    });
    const running = controller.start(sweepRequest(), documentAnchor);

    controller.dispose();
    answer({ status: "started", jobId: "8", analysis: "dcSweep" });
    await running;

    expect(calls.cancel).toEqual(["8"]);
  });
});

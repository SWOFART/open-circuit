import type { AnalysisFailure } from "../generated/AnalysisFailure";
import type { AnalysisKind } from "../generated/AnalysisKind";
import type { AnalysisRequest } from "../generated/AnalysisRequest";
import type { AnalysisResult } from "../generated/AnalysisResult";
import type { Schematic } from "../generated/Schematic";
import type { StableId } from "../generated/StableId";
import type { AnalysisPort } from "./analysisPort";

// One analysis job as the interface sees it (docs/contracts/stage-17-extra-analyses.md section 5):
// start it, follow it until it ends, cancel it, and tell a result that no longer answers the
// drawing or the run on screen. The Engine and the application own the job; this owns only what
// is shown.

export const ANALYSIS_POLL_MS = 100;

/** What a result answers, so it can be told stale when that changes. */
export type StaleAnchor =
  /** A DC sweep or a frequency response answers one snapshot of the drawing. */
  | { readonly kind: "document"; readonly schematic: Schematic }
  /** A spectrum answers one run of one document revision. */
  | {
      readonly kind: "run";
      readonly runId: StableId;
      readonly revision: string;
    };

/** What the host says is current now. */
export interface CurrentInputs {
  readonly schematic: Schematic;
  readonly run: { readonly runId: StableId; readonly revision: string } | null;
}

export type AnalysisView =
  | { readonly status: "idle" }
  | { readonly status: "starting"; readonly analysis: AnalysisKind }
  | {
      readonly status: "running";
      readonly analysis: AnalysisKind;
      readonly jobId: string;
    }
  | {
      readonly status: "done";
      readonly analysis: AnalysisKind;
      readonly result: AnalysisResult;
      /** The drawing or the run changed after this result: it is shown as out of date. */
      readonly stale: boolean;
    }
  | {
      readonly status: "failed";
      readonly analysis: AnalysisKind;
      readonly failure: AnalysisFailure;
    }
  | { readonly status: "cancelled"; readonly analysis: AnalysisKind }
  /** The job was cancelled, or its result discarded, because its inputs were replaced. */
  | { readonly status: "stale"; readonly analysis: AnalysisKind }
  /** Another job of this window is still running. */
  | { readonly status: "busy"; readonly analysis: AnalysisKind }
  | {
      readonly status: "error";
      readonly analysis: AnalysisKind;
      readonly message: string;
    };

export interface AnalysisClock {
  setTimeout(callback: () => void, delayMs: number): unknown;
  clearTimeout(handle: unknown): void;
}

const SYSTEM_CLOCK: AnalysisClock = {
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (handle) =>
    clearTimeout(handle as ReturnType<typeof setTimeout>),
};

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isCurrent(anchor: StaleAnchor, now: CurrentInputs): boolean {
  return anchor.kind === "document"
    ? anchor.schematic === now.schematic
    : now.run !== null &&
        now.run.runId === anchor.runId &&
        now.run.revision === anchor.revision;
}

export class AnalysisController {
  private view: AnalysisView = { status: "idle" };
  private anchor: StaleAnchor | null = null;
  private jobId: string | null = null;
  // Each start has its own number, so a late answer of an earlier one is ignored.
  private generation = 0;
  private timer: unknown = null;
  private readonly listeners = new Set<() => void>();
  private readonly clock: AnalysisClock;

  constructor(
    private readonly port: AnalysisPort,
    private readonly current: () => CurrentInputs,
    clock: AnalysisClock = SYSTEM_CLOCK,
  ) {
    this.clock = clock;
  }

  readonly getView = (): AnalysisView => this.view;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private set(view: AnalysisView): void {
    this.view = view;
    for (const listener of [...this.listeners]) listener();
  }

  private stopPolling(): void {
    if (this.timer !== null) {
      this.clock.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /** Starts `request`, which answers `anchor`. Starting while one is running is refused. */
  async start(request: AnalysisRequest, anchor: StaleAnchor): Promise<void> {
    if (this.view.status === "starting" || this.view.status === "running") {
      return;
    }

    const analysis = request.kind;
    const generation = ++this.generation;
    this.stopPolling();
    this.anchor = anchor;
    this.jobId = null;
    this.set({ status: "starting", analysis });

    try {
      const started = await this.port.start(request);
      if (generation !== this.generation) {
        // An edit or a disposal came while the start was in flight: nobody owns this job now.
        if (started.status === "started") {
          await this.port.cancel(started.jobId).catch(() => undefined);
        }
        return;
      }

      if (started.status === "busy") {
        this.set({ status: "busy", analysis });
      } else if (started.status === "rejected") {
        this.set({ status: "failed", analysis, failure: started.failure });
      } else {
        this.jobId = started.jobId;
        this.set({ status: "running", analysis, jobId: started.jobId });
        this.schedule(generation);
      }
    } catch (error) {
      if (generation === this.generation) {
        this.set({ status: "error", analysis, message: reasonOf(error) });
      }
    }
  }

  private schedule(generation: number): void {
    this.timer = this.clock.setTimeout(
      () => void this.poll(generation),
      ANALYSIS_POLL_MS,
    );
  }

  private async poll(generation: number): Promise<void> {
    this.timer = null;
    const jobId = this.jobId;
    if (generation !== this.generation || jobId === null) return;

    try {
      const report = await this.port.read(jobId);
      if (generation !== this.generation) return;
      const analysis = report?.analysis ?? this.analysisOfView();

      if (report === null) {
        // The application no longer has the job: a new run replaced what it answered.
        this.jobId = null;
        this.set({ status: "stale", analysis });
        return;
      }

      switch (report.outcome.status) {
        case "pending":
        case "running":
          this.schedule(generation);
          return;
        case "cancelled":
          this.jobId = null;
          this.set({ status: "cancelled", analysis });
          return;
        case "failed":
          this.jobId = null;
          this.set({
            status: "failed",
            analysis,
            failure: report.outcome.failure,
          });
          return;
        case "succeeded": {
          this.jobId = null;
          const stale =
            this.anchor !== null && !isCurrent(this.anchor, this.current());
          this.set({
            status: "done",
            analysis,
            result: report.outcome.result,
            stale,
          });
          return;
        }
      }
    } catch (error) {
      if (generation === this.generation) {
        this.jobId = null;
        this.set({
          status: "error",
          analysis: this.analysisOfView(),
          message: reasonOf(error),
        });
      }
    }
  }

  private analysisOfView(): AnalysisKind {
    return this.view.status === "idle" ? "dcSweep" : this.view.analysis;
  }

  /** Cancels a running job. Its end is read like any other, as `cancelled`. */
  async cancel(): Promise<void> {
    const jobId = this.jobId;
    if (this.view.status !== "running" || jobId === null) return;

    try {
      await this.port.cancel(jobId);
    } catch (error) {
      this.set({
        status: "error",
        analysis: this.analysisOfView(),
        message: reasonOf(error),
      });
    }
  }

  /**
   * The drawing or the run may have changed. A job that no longer answers what is on screen is
   * cancelled and its result will not be shown; a result already shown is marked out of date.
   * Nothing stale is ever shown as current.
   */
  notifyChange(): void {
    if (this.anchor === null || isCurrent(this.anchor, this.current())) return;

    const view = this.view;
    if (view.status === "done" && !view.stale) {
      this.set({ ...view, stale: true });
    } else if (view.status === "running" || view.status === "starting") {
      const jobId = this.jobId;
      const analysis = view.analysis;
      // Whatever the job finishes with is dropped: the generation moves on.
      this.generation += 1;
      this.stopPolling();
      this.jobId = null;
      this.set({ status: "stale", analysis });
      if (jobId !== null) void this.port.cancel(jobId).catch(() => undefined);
    }
  }

  /** Forgets the last outcome, for a new setup. */
  clear(): void {
    if (this.view.status === "starting" || this.view.status === "running")
      return;
    this.anchor = null;
    this.set({ status: "idle" });
  }

  dispose(): void {
    this.generation += 1;
    this.stopPolling();
    this.listeners.clear();
  }
}

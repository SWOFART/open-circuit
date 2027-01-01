import { functionTypeOf } from "../symbols/timeRelayCoil";
import { buildGeometryEnvelope } from "../editor/geometry";
import type { CompileResult } from "../generated/CompileResult";
import type { ComponentCatalog } from "../generated/ComponentCatalog";
import type { FaultSpec } from "../generated/FaultSpec";
import type { DeviceState } from "../generated/DeviceState";
import type { Diagnostic } from "../generated/Diagnostic";
import type { OperatorPosition } from "../generated/OperatorPosition";
import type { ParameterId } from "../generated/ParameterId";
import type { ResultLayout } from "../generated/ResultLayout";
import type { ResultQuantity } from "../generated/ResultQuantity";
import type { ResultSnapshot } from "../generated/ResultSnapshot";
import type { Schematic } from "../generated/Schematic";
import type { SetOperatorStateResult } from "../generated/SetOperatorStateResult";
import type { SetParameterResult } from "../generated/SetParameterResult";
import type { StableId } from "../generated/StableId";
import type { StreamNotice } from "../generated/StreamNotice";
import { symbols, type SymbolRegistry } from "../symbols";
import type {
  EngineAdapter,
  PlaybackAction,
  PlaybackSpeed,
} from "./engineAdapter";

/**
 * - `idle`: not started.
 * - `loading`: waiting for the catalog or the first compile.
 * - `ready`: a valid result is available (warnings may accompany it).
 * - `failed`: the engine rejected the circuit; there is no usable result.
 * - `unavailable`: the backend could not be reached or answered incoherently.
 */
export type SimulationStatus =
  "idle" | "loading" | "ready" | "failed" | "unavailable";

/** What an incoming frame is checked against. */
export interface ActiveRun {
  readonly runId: StableId;
  readonly layout: ResultLayout;
  readonly documentRevision: string;
}

/** A run that stopped on an Engine error: what the stop notice said, for the run on screen. */
export type RunStop = Extract<StreamNotice, { kind: "runStopped" }>;

export interface SimulationState {
  readonly status: SimulationStatus;
  readonly catalog: ComponentCatalog | null;
  readonly run: ActiveRun | null;
  readonly snapshot: ResultSnapshot | null;
  readonly diagnostics: readonly Diagnostic[];
  /** A transport failure, as opposed to engine diagnostics. */
  readonly error: string | null;
  /** A parameter update or a recompile of an edit is waiting for the engine. */
  readonly updating: boolean;
  readonly paused: boolean;
  readonly playbackSpeed: PlaybackSpeed;
  readonly playbackPending: boolean;
  readonly playbackError: string | null;
  /** Frames rejected by `isSnapshotCurrent`. */
  readonly discardedFrames: number;
  /**
   * The run on screen stopped on an Engine error. Its last committed snapshot stays shown;
   * a new compile, or an update that succeeds, ends the stop.
   */
  readonly stopped: RunStop | null;
  /**
   * The engine refused the last live edit (a parameter or a position): it was not applied, the
   * run is as it was, and `diagnostics` say why. It is told apart from a compile that failed
   * (`status` is `failed`, no result) and from a stopped run (`stopped`).
   */
  readonly refusedUpdate: boolean;
}

export function initialSimulationState(): SimulationState {
  return {
    status: "idle",
    catalog: null,
    run: null,
    snapshot: null,
    diagnostics: [],
    error: null,
    updating: false,
    paused: false,
    playbackSpeed: "1",
    playbackPending: false,
    playbackError: null,
    discardedFrames: 0,
    stopped: null,
    refusedUpdate: false,
  };
}

/**
 * The frame acceptance rule from docs/contracts/stage-1.md section 5: the run
 * ID, document revision, and layout version must match the active ones, the
 * payload must fit the layout and be finite, and the sequence must be newer
 * than the last applied frame. Anything else is stale and must be discarded.
 */
export function isSnapshotCurrent(
  run: ActiveRun | null,
  lastApplied: ResultSnapshot | null,
  snapshot: ResultSnapshot,
  schematic?: Schematic,
): boolean {
  return (
    matchesRun(run, snapshot) &&
    (schematic === undefined || statesMatchSchematic(snapshot, schematic)) &&
    (lastApplied === null ||
      snapshot.metadata.frameSequence > lastApplied.metadata.frameSequence)
  );
}

/** Identity, layout, shape, and finiteness: everything but the sequence rule. */
function matchesRun(run: ActiveRun | null, snapshot: ResultSnapshot): boolean {
  if (!run) {
    return false;
  }

  const { metadata, values } = snapshot;

  return (
    metadata.runId === run.runId &&
    metadata.documentRevision === run.documentRevision &&
    metadata.layoutVersion === run.layout.layoutVersion &&
    values.length === run.layout.valueCount &&
    values.every((value) => Number.isFinite(value)) &&
    Number.isFinite(metadata.simulationTimeSeconds)
  );
}

/** Checks that the discrete state side table is complete and belongs to this schematic. */
function statesMatchSchematic(
  snapshot: ResultSnapshot,
  schematic: Schematic,
): boolean {
  const expected = new Map<string, DeviceState["kind"]>();
  for (const component of schematic.components) {
    const kind = STATE_KIND_OF_TYPE[functionTypeOf(component)];
    if (kind) expected.set(component.id, kind);
  }

  if (
    !Array.isArray(snapshot.states) ||
    snapshot.states.length !== expected.size
  ) {
    return false;
  }
  const stateIds: string[] = [];
  for (const state of snapshot.states) {
    const expectedKind = expected.get(state.componentId);
    if (!expectedKind || state.kind !== expectedKind) return false;
    if (!hasKnownValue(state)) return false;
    // The indicators and actuators of Stage 14 carry no transition time.
    const transition =
      "lastTransitionTimeSeconds" in state
        ? state.lastTransitionTimeSeconds
        : undefined;
    if (
      transition !== undefined &&
      (!Number.isFinite(transition) ||
        transition < 0 ||
        transition > snapshot.metadata.simulationTimeSeconds)
    ) {
      return false;
    }
    stateIds.push(state.componentId);
  }
  const expectedIds = [...expected.keys()].sort();
  return stateIds.every((id, index) => id === expectedIds[index]);
}

/** The kind of state record a component type has in the state table, if it has one. */
const STATE_KIND_OF_TYPE: Readonly<
  Partial<
    Record<Schematic["components"][number]["typeId"], DeviceState["kind"]>
  >
> = {
  relay_spdt: "relay",
  limit_switch: "limitSwitch",
  emergency_stop: "emergencyStop",
  selector_switch: "selectorSwitch",
  key_switch: "keySwitch",
  switch_changeover: "selectorSwitch",
  push_button_changeover: "limitSwitch",
  relay_on_delay: "relayOnDelay",
  relay_off_delay: "relayOffDelay",
  relay_pulse_on: "relayPulseOn",
  relay_pulse_off: "relayPulseOff",
  relay_on_off_delay: "relayOnOffDelay",
  relay_flasher: "relayFlasher",
  relay_star_delta: "relayStarDelta",
  relay_control_off_delay: "relayControlOffDelay",
  relay_control_pulse: "relayControlPulse",
  lamp: "lamp",
  indicator: "indicator",
  solenoid: "solenoid",
  valve: "valve",
  buzzer: "buzzer",
  frequency_converter: "frequencyConverter",
  led: "led",
  zener_diode: "zenerDiode",
  mosfet_n: "mosfetN",
  operational_amplifier: "operationalAmplifier",
  fuse: "fuse",
  switch_spst: "switch",
  push_button_no: "pushButton",
  push_button_nc: "pushButton",
  contactor: "contactor",
  // The standalone coil and the contacts it drives each report a relay record.
  control_coil: "relay",
  driven_contact_no: "relay",
  driven_contact_nc: "relay",
  driven_contact_changeover: "relay",
  contactor_three_pole: "contactor",
  breaker_three_pole: "switch",
  // The Stage 13 residual-current devices report a switch record, like the breaker. The earth
  // electrode and the exposed part have no state.
  rcd_two_pole: "switch",
  rcd_four_pole: "switch",
  thermal_overload_three_pole: "fuse",
};

/** A state value that the contract defines for its kind. */
function hasKnownValue(state: DeviceState): boolean {
  switch (state.kind) {
    case "relay":
    case "contactor":
      return state.state === "released" || state.state === "picked";
    case "limitSwitch":
      return state.position === "released" || state.position === "pressed";
    case "emergencyStop":
      return state.position === "armed" || state.position === "latched";
    case "selectorSwitch":
      return (
        state.position === "left" ||
        state.position === "center" ||
        state.position === "right"
      );
    case "keySwitch":
      return state.position === "off" || state.position === "on";
    case "relayOnDelay":
    case "relayOffDelay":
    case "relayPulseOn":
    case "relayPulseOff":
    case "relayOnOffDelay":
    case "relayFlasher":
      return (
        typeof state.energized === "boolean" &&
        typeof state.outputOn === "boolean" &&
        typeof state.timing === "boolean"
      );
    case "relayControlOffDelay":
    case "relayControlPulse":
      return (
        typeof state.energized === "boolean" &&
        typeof state.outputOn === "boolean" &&
        typeof state.timing === "boolean" &&
        typeof state.controlOn === "boolean"
      );
    case "relayStarDelta":
      return (
        typeof state.energized === "boolean" &&
        typeof state.starOn === "boolean" &&
        typeof state.timing === "boolean" &&
        typeof state.deltaOn === "boolean"
      );
    case "lamp":
    case "indicator":
      return typeof state.lit === "boolean";
    case "solenoid":
      return typeof state.energized === "boolean";
    case "valve":
      return state.position === "closed" || state.position === "open";
    case "buzzer":
      return typeof state.active === "boolean";
    case "frequencyConverter":
      return typeof state.enabled === "boolean";
    case "led":
      return typeof state.lit === "boolean";
    case "zenerDiode":
      return typeof state.inBreakdown === "boolean";
    case "mosfetN":
      return typeof state.conducting === "boolean";
    case "operationalAmplifier":
      return (
        state.state === "linear" ||
        state.state === "clippedLow" ||
        state.state === "clippedHigh"
      );
    case "fuse":
      return state.state === "intact" || state.state === "tripped";
    case "switch":
      return (
        (state.position === "open" || state.position === "closed") &&
        typeof state.conducting === "boolean"
      );
    case "pushButton":
      return (
        (state.position === "released" || state.position === "pressed") &&
        typeof state.conducting === "boolean"
      );
  }
}

/**
 * A reply that arrived after a newer frame of the same revision was already
 * applied. Frames and invoke replies travel separately, so a frame produced right
 * after an update can overtake the reply to that update. The reply is then
 * confirmed by the newer frame instead of being stale.
 */
export function isSnapshotSuperseded(
  run: ActiveRun | null,
  lastApplied: ResultSnapshot | null,
  snapshot: ResultSnapshot,
  schematic?: Schematic,
): boolean {
  return (
    lastApplied !== null &&
    matchesRun(run, snapshot) &&
    matchesRun(run, lastApplied) &&
    (schematic === undefined ||
      (statesMatchSchematic(snapshot, schematic) &&
        statesMatchSchematic(lastApplied, schematic))) &&
    lastApplied.metadata.frameSequence >= snapshot.metadata.frameSequence
  );
}

/**
 * Contract section 5: `valueCount` is the number of slots, and the offsets are
 * unique and fill 0 to `valueCount - 1`. A layout that breaks this cannot be
 * used to read a snapshot safely.
 */
export function isLayoutCoherent(layout: ResultLayout): boolean {
  const offsets = new Set(layout.slots.map((slot) => slot.offset));

  return (
    layout.slots.length === layout.valueCount &&
    offsets.size === layout.valueCount &&
    layout.slots.every(
      (slot) =>
        Number.isInteger(slot.offset) &&
        slot.offset >= 0 &&
        slot.offset < layout.valueCount,
    )
  );
}

/** Reads one value through the layout, never by assuming a slot position. */
export function readSlot(
  run: ActiveRun | null,
  snapshot: ResultSnapshot | null,
  componentId: StableId,
  quantity: ResultQuantity,
): number | undefined {
  if (!run || !snapshot) {
    return undefined;
  }

  const slot = run.layout.slots.find(
    (candidate) =>
      candidate.componentId === componentId && candidate.quantity === quantity,
  );

  return slot ? snapshot.values[slot.offset] : undefined;
}

let revisionCounter = 0;

/** An opaque token; the engine only compares revisions for equality. */
function createRevisionToken(): string {
  revisionCounter += 1;
  return `rev-${revisionCounter}-${Math.random().toString(36).slice(2, 8)}`;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const UNCONFIRMED_UPDATE =
  "The simulation's answer did not match the current document and was ignored, so the last update is unconfirmed.";

export interface ParameterUpdate {
  readonly componentId: StableId;
  readonly parameterId: ParameterId;
  readonly value: number;
}

/**
 * A position change of a switch or a push button (docs/contracts/stage-6-control-circuits.md
 * section 4). It is operator state of the run, not an edit of the document.
 */
export interface OperatorUpdate {
  readonly componentId: StableId;
  readonly position: OperatorPosition;
}

type QueuedUpdate = ParameterUpdate | OperatorUpdate;

/**
 * The positions a switch is put in (an absolute choice): of two waiting for one part, only the
 * last matters. A press, a release, a latch and a reset are events, and are all kept.
 */
const SWITCH_POSITIONS: ReadonlySet<OperatorPosition> = new Set([
  "open",
  "closed",
  "left",
  "center",
  "right",
]);

function isOperatorUpdate(update: QueuedUpdate): update is OperatorUpdate {
  return "position" in update;
}

/**
 * Whether two documents hold the same circuit: everything except `documentation`. Each part is
 * compared by identity, because an edit replaces only the lists it changes; a copy that is equal
 * but not shared is conservatively an electrical change.
 */
export function hasSameElectricalPart(a: Schematic, b: Schematic): boolean {
  return (
    a.schemaVersion === b.schemaVersion &&
    a.components === b.components &&
    a.wires === b.wires &&
    a.junctions === b.junctions &&
    a.referenceMarkers === b.referenceMarkers &&
    a.rails === b.rails
  );
}

/**
 * Owns the active run and the latest result. Plain TypeScript
 * with no React or Pixi: React subscribes through `subscribe`/`getState`.
 *
 * Parameter edits are sent one at a time and coalesced, so the engine's state
 * always corresponds to the newest response and an older one can never be
 * applied over a newer one. Any other document change recompiles the whole
 * document; compiles run one at a time and only the newest document is
 * compiled next.
 */
export class SimulationController {
  private state: SimulationState;
  private readonly listeners = new Set<() => void>();
  private started = false;
  private disposed = false;
  private readonly pending = new Map<string, QueuedUpdate>();
  private operatorSequence = 0;
  /**
   * The revisions the engine may be at after a position change whose answer was lost: the
   * run's own revision first, then the revision each unconfirmed request would have adopted.
   * The next answer or frame settles it, and nothing is compiled, because a compile would
   * put every position back to its initial one.
   */
  private ambiguousRevisions: string[] | null = null;
  private drain: Promise<void> | null = null;
  private stopFrames: (() => void) | null = null;
  /** The newest document handed to the controller. */
  private syncedSchematic: Schematic | null = null;
  /** The newest document the engine was asked to adopt. */
  private engineSchematic: Schematic | null = null;
  private compiling: Promise<void> | null = null;
  /** Faults applied to every compile, or none. They are never part of the document. */
  private faults: readonly FaultSpec[] | null = null;
  /**
   * Queued updates come from `syncDocument`, so a failed one must bring the
   * engine back to the document. Updates requested directly through
   * `setParameter` are not tied to a document and are never resynced.
   */
  private documentBackedUpdates = false;

  constructor(
    private readonly adapter: EngineAdapter,
    private readonly registry: SymbolRegistry = symbols,
    private readonly createRevision: () => string = createRevisionToken,
  ) {
    this.state = initialSimulationState();
  }

  readonly getState = (): SimulationState => this.state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  async controlPlayback(action: PlaybackAction): Promise<void> {
    const { run, status, updating, stopped, playbackPending } = this.state;
    if (
      this.disposed ||
      !run ||
      status !== "ready" ||
      updating ||
      stopped ||
      playbackPending ||
      !this.adapter.controlPlayback
    ) {
      return;
    }
    this.setState({ playbackPending: true, playbackError: null });
    try {
      await this.adapter.controlPlayback(
        run.runId,
        run.documentRevision,
        action,
      );
      if (this.disposed || this.state.run?.runId !== run.runId) return;
      if (action === "play" || action === "pause") {
        this.setState({ paused: action === "pause" });
      } else if (action !== "step") {
        this.setState({ playbackSpeed: action });
      }
    } catch (error) {
      if (!this.disposed && this.state.run?.runId === run.runId) {
        this.setState({ playbackError: describeError(error) });
      }
    } finally {
      if (!this.disposed && this.state.run?.runId === run.runId) {
        this.setState({ playbackPending: false });
      }
    }
  }

  /** Loads the catalog and compiles the document. Safe to call once. */
  async start(schematic: Schematic): Promise<void> {
    if (this.started || this.disposed) {
      return;
    }

    this.started = true;
    // A document synced before start is newer than the one start was given.
    this.syncedSchematic ??= schematic;
    this.setState({ status: "loading", error: null });

    let catalog: ComponentCatalog;

    try {
      catalog = await this.adapter.getCatalog();
    } catch (error) {
      this.markUnavailable(error);
      return;
    }

    if (this.disposed) {
      return;
    }

    this.setState({ catalog });
    await this.requestCompile();
  }

  /**
   * Brings the engine to `schematic`, the current document. Pass `parameter`
   * when that parameter edit is the only change since the previous document:
   * it is then sent as a lightweight update. Any other change recompiles the
   * whole document. Resolves once the engine has answered.
   */
  syncDocument(
    schematic: Schematic,
    parameter?: ParameterUpdate,
  ): Promise<void> {
    if (this.disposed || schematic === this.syncedSchematic) {
      return Promise.resolve();
    }

    const previous = this.syncedSchematic;

    // A documentation edit changes no circuit (docs/contracts/stage-12-cabinet-documentation.md
    // section 2.3): the Engine is sent nothing and the run, its traces and its operator
    // positions stay. The document the run was built from stays the tracked one, so a result
    // still in flight is not taken for a stale one.
    if (previous !== null && hasSameElectricalPart(previous, schematic)) {
      return this.compiling ?? Promise.resolve();
    }

    this.syncedSchematic = schematic;

    if (!this.started || this.state.catalog === null) {
      // start() compiles the newest synced document once the catalog arrives.
      return Promise.resolve();
    }

    if (
      parameter &&
      this.state.status === "ready" &&
      this.compiling === null &&
      this.engineSchematic === previous
    ) {
      this.engineSchematic = schematic;
      this.documentBackedUpdates = true;
      return this.setParameter(
        parameter.componentId,
        parameter.parameterId,
        parameter.value,
      );
    }

    return this.requestCompile();
  }

  /**
   * Compiles the document with `faults` applied (or without any, for `null`), the way the
   * Engine applies a fault overlay (docs/contracts/stage-5-assignments.md section 5.3). The
   * faults belong to the controller, not to the document, and a change recompiles at once.
   */
  setFaults(faults: readonly FaultSpec[] | null): Promise<void> {
    const next = faults === null || faults.length === 0 ? null : faults;

    if (this.disposed || JSON.stringify(next) === JSON.stringify(this.faults)) {
      return Promise.resolve();
    }

    this.faults = next;

    if (!this.started || this.state.catalog === null) {
      // start() compiles with whatever faults are set when the catalog arrives.
      return Promise.resolve();
    }

    // The engine's run was compiled without or with other faults: make it stale.
    this.engineSchematic = null;
    return this.requestCompile();
  }

  /**
   * Requests a parameter change in SI units. Resolves once this edit, and any
   * edit made while it was in flight, has been answered.
   */
  setParameter(
    componentId: StableId,
    parameterId: ParameterId,
    value: number,
  ): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }

    // A newer edit of the same parameter replaces the older one; edits of
    // different parameters are all kept, in the order they were last requested.
    const key = `${componentId}:${parameterId}`;
    this.pending.delete(key);
    this.pending.set(key, { componentId, parameterId, value });
    this.drain ??= this.drainUpdates();
    return this.drain;
  }

  /**
   * Requests a position for a switch or a push button of the active run. Requests are sent
   * in the order they were made, and a press followed by a release is two requests, never
   * merged. Requests for one part that are still waiting are coalesced, so a burst of clicks
   * while the engine is busy is not replayed afterwards: a position that is already the last one
   * waiting for the part is not queued again, and a position of a switch (open, closed, left,
   * center, right) replaces a waiting one of the same part, the last wins. Resolves once this
   * request, and any made while it was in flight, has been answered. The displayed position is
   * whatever the engine last reported, so a refused request needs no undoing.
   */
  setOperatorState(
    componentId: StableId,
    position: OperatorPosition,
  ): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }

    let waiting: [string, OperatorUpdate] | null = null;
    for (const [key, update] of this.pending) {
      if (isOperatorUpdate(update) && update.componentId === componentId) {
        waiting = [key, update];
      }
    }
    if (waiting) {
      const [key, update] = waiting;
      if (update.position === position) {
        // Already the last request waiting for this part: nothing to add.
        return this.drain ?? Promise.resolve();
      }
      if (
        SWITCH_POSITIONS.has(update.position) &&
        SWITCH_POSITIONS.has(position)
      ) {
        this.pending.set(key, { componentId, position });
        return this.drain ?? Promise.resolve();
      }
    }

    this.operatorSequence += 1;
    this.pending.set(`operator:${this.operatorSequence}`, {
      componentId,
      position,
    });
    this.drain ??= this.drainUpdates();
    return this.drain;
  }

  dispose(): void {
    this.disposed = true;
    this.pending.clear();
    this.listeners.clear();
    this.stopFrames?.();
    this.stopFrames = null;
  }

  private requestCompile(): Promise<void> {
    // A recompile carries every parameter, so queued updates are obsolete.
    this.pending.clear();
    // Withdraw the previous document even if an operator request must finish
    // before the new compile can be sent.
    this.stopFrameStream();
    this.setState({
      status: "loading",
      run: null,
      snapshot: null,
      diagnostics: [],
      error: null,
      updating: true,
    });
    this.compiling ??= this.compileNewest().finally(() => {
      this.compiling = null;
    });
    return this.compiling;
  }

  private async compileNewest(): Promise<void> {
    while (
      !this.disposed &&
      this.syncedSchematic !== null &&
      this.syncedSchematic !== this.engineSchematic
    ) {
      // An update already in flight belongs to the run being replaced; let it
      // finish so its answer cannot land on the new run.
      if (this.drain) {
        await this.drain;
        continue;
      }

      const target = this.syncedSchematic;
      this.engineSchematic = target;
      if (!(await this.compileDocument(target))) {
        // The backend could not be reached; the next document change retries.
        this.engineSchematic = null;
        return;
      }
    }
  }

  /** Returns false when the engine could not be reached. */
  private async compileDocument(schematic: Schematic): Promise<boolean> {
    const documentRevision = this.createRevision();
    const faults = this.faults;
    let result: CompileResult;

    try {
      result = await this.adapter.compile({
        schematic,
        geometry: buildGeometryEnvelope(schematic, this.registry),
        documentRevision,
        ...(faults ? { faults: [...faults] } : {}),
      });
    } catch (error) {
      this.stopFrameStream();
      this.markUnavailable(error);
      this.setState({ updating: false });
      return false;
    }

    if (
      this.disposed ||
      schematic !== this.syncedSchematic ||
      faults !== this.faults
    ) {
      // A newer document, or other faults, are waiting; the loop compiles them next.
      return true;
    }

    try {
      if (result.status === "failure") {
        // The document stays editable; only the result is withdrawn.
        this.stopFrameStream();
        this.setState({
          status: "failed",
          run: null,
          snapshot: null,
          diagnostics: result.diagnostics,
          error: null,
          updating: false,
          stopped: null,
          refusedUpdate: false,
        });
        return true;
      }

      const run: ActiveRun = {
        runId: result.runId,
        layout: result.layout,
        documentRevision,
      };

      if (
        !isLayoutCoherent(run.layout) ||
        !isSnapshotCurrent(run, null, result.initialSnapshot, schematic)
      ) {
        this.stopFrameStream();
        this.setState({
          status: "unavailable",
          error:
            "The simulation returned a result that does not match the compiled run.",
          discardedFrames: this.state.discardedFrames + 1,
          updating: false,
        });
        return true;
      }

      this.stopFrameStream();
      this.ambiguousRevisions = null;
      this.setState({
        status: "ready",
        paused: false,
        playbackSpeed: "1",
        playbackPending: false,
        playbackError: null,
        run,
        snapshot: result.initialSnapshot,
        diagnostics: result.diagnostics,
        error: null,
        updating: false,
        stopped: null,
        refusedUpdate: false,
      });
    } catch (error) {
      // A malformed payload must surface as an error, never as a crash.
      this.markUnavailable(
        new Error(
          `The simulation returned an unreadable result: ${describeError(error)}`,
        ),
      );
      this.setState({ updating: false });
      return true;
    }

    await this.openFrameStream(result.runId);
    return true;
  }

  private stopFrameStream(): void {
    this.stopFrames?.();
    this.stopFrames = null;
  }

  /**
   * A live frame from the backend. It is applied only if it passes the contract's
   * acceptance rule. Stale frames (an older revision, another run, a sequence that
   * is not newer) are expected during edits and are dropped without an error.
   */
  private readonly handleFrame = (snapshot: ResultSnapshot): void => {
    if (this.disposed || this.state.status !== "ready") {
      return;
    }

    this.settleAmbiguousRevision(
      snapshot.metadata.runId,
      snapshot.metadata.documentRevision,
    );

    if (
      isSnapshotCurrent(
        this.state.run,
        this.state.snapshot,
        snapshot,
        this.engineSchematic ?? undefined,
      )
    ) {
      this.setState({ snapshot });
    } else {
      this.setState({ discardedFrames: this.state.discardedFrames + 1 });
    }
  };

  /**
   * After a position change whose answer was lost, a frame of this run settles which
   * revision the engine is at; any other revision is left to the usual stale-frame rule.
   */
  private settleAmbiguousRevision(runId: StableId, revision: string): void {
    const { run } = this.state;
    const candidates = this.ambiguousRevisions;

    if (
      run &&
      candidates &&
      runId === run.runId &&
      candidates.includes(revision)
    ) {
      this.ambiguousRevisions = null;
      this.state = {
        ...this.state,
        run: { ...run, documentRevision: revision },
      };
    }
  }

  /**
   * The backend says the run stopped on an Engine error. It is shown only if it belongs to the
   * run and the revision on screen, by the same rule as a frame; a notice of an earlier run or
   * revision is dropped without a trace on the screen. The last committed snapshot stays.
   */
  private readonly handleNotice = (notice: StreamNotice): void => {
    if (this.disposed || this.state.status !== "ready") {
      return;
    }

    this.settleAmbiguousRevision(notice.runId, notice.documentRevision);
    const { run } = this.state;

    if (
      run &&
      notice.runId === run.runId &&
      notice.documentRevision !== run.documentRevision
    ) {
      // A stop of this run at an earlier revision: its notice crossed the reply of an update that
      // has succeeded since, so the Engine run goes on but its stream has ended. Nothing is shown
      // as stopped; the stream is opened again, and a cause that is still there stops it again
      // with a notice of the revision on screen.
      this.setState({ discardedFrames: this.state.discardedFrames + 1 });
      this.stopFrameStream();
      void this.openFrameStream(run.runId);
      return;
    }

    if (!run || notice.runId !== run.runId) {
      this.setState({ discardedFrames: this.state.discardedFrames + 1 });
      return;
    }

    this.setState({
      stopped: notice,
      diagnostics: notice.diagnostics,
      error: null,
    });
  };

  /**
   * An update succeeded on a run that had stopped: the Engine accepted it and its run goes on,
   * but the stream had ended with the stop, so it is opened again. If the cause is still there
   * the Engine stops it again and a new notice says so.
   */
  private resumeAfterStop(runId: StableId): void {
    if (this.state.stopped === null) {
      return;
    }

    this.setState({ stopped: null });
    this.stopFrameStream();
    void this.openFrameStream(runId);
  }

  private readonly handleFrameError = (error: Error): void => {
    if (this.disposed) {
      return;
    }

    this.setState({
      discardedFrames: this.state.discardedFrames + 1,
      error: `A frame from the simulation was unusable: ${error.message}`,
    });
  };

  private async openFrameStream(runId: StableId): Promise<void> {
    try {
      const stop = await this.adapter.startFrames(runId, {
        onFrame: this.handleFrame,
        onNotice: this.handleNotice,
        onError: this.handleFrameError,
      });

      if (this.disposed) {
        stop();
      } else {
        this.stopFrames = stop;
      }
    } catch (error) {
      // The results returned by compile and setParameter stay valid; only the live
      // updates are missing, and the user is told so.
      if (!this.disposed) {
        this.setState({
          error: `Live updates are unavailable: ${describeError(error)}`,
        });
      }
    }
  }

  private async drainUpdates(): Promise<void> {
    let resync = false;

    try {
      while (!this.disposed) {
        const next = this.pending.entries().next();

        if (next.done) {
          break;
        }

        const [key, update] = next.value;
        this.pending.delete(key);

        if (!(await this.applyUpdate(update)) && this.documentBackedUpdates) {
          // The engine does not have this edit, so a later update would only
          // produce a result that leaves it out. Drop the rest and resync.
          this.pending.clear();
          resync = true;
          break;
        }
      }
    } finally {
      this.drain = null;
      this.documentBackedUpdates = false;
    }

    // A compile already waiting for this drain picks the document up itself.
    if (resync && !this.disposed && this.compiling === null) {
      await this.requestCompile();
    }
  }

  /**
   * Sends one update. Returns false when the engine certainly or possibly does
   * not have it afterwards: it was rejected, failed, or could not be confirmed.
   * A position change never returns false: the engine's run is the only owner of
   * positions, so there is nothing in the document to bring back to it.
   */
  private async applyUpdate(update: QueuedUpdate): Promise<boolean> {
    const { run } = this.state;

    if (this.state.status !== "ready" || !run || this.compiling) {
      return true;
    }

    const operator = isOperatorUpdate(update);
    const candidates = this.ambiguousRevisions ?? [run.documentRevision];
    const revision = this.createRevision();
    const sentRun: ActiveRun = { ...run, documentRevision: revision };
    let result: SetParameterResult | SetOperatorStateResult | null = null;
    let sentWith = candidates[0]!;

    this.setState({ updating: true, run: sentRun });

    try {
      // Normally there is one candidate. After a lost answer there can be several: an
      // answer that names a stale revision rules one out and the next is tried.
      for (const expected of candidates) {
        sentWith = expected;
        result = await this.sendUpdate(update, expected, revision);

        if (
          result.status === "success" ||
          !result.diagnostics.some(
            (diagnostic) => diagnostic.code === "StaleDocumentRevision",
          ) ||
          expected === candidates[candidates.length - 1]
        ) {
          break;
        }
      }
    } catch (error) {
      if (this.disposed || this.compiling) {
        return true;
      }
      if (operator) {
        // The request may or may not have been applied. The next answer or frame says.
        this.ambiguousRevisions = [...candidates, revision];
        this.setState({
          updating: false,
          run: { ...run, documentRevision: candidates[0]! },
          error: describeError(error),
        });
        return true;
      }

      this.engineMayDifferFromDocument();
      this.setState({
        updating: false,
        run,
        error: describeError(error),
      });
      return false;
    }

    if (this.disposed || this.compiling || !result) {
      return true;
    }

    // The request was answered, so the run's revision is known again.
    const settledRun: ActiveRun = { ...run, documentRevision: sentWith };

    try {
      if (result.status === "failure") {
        // A rejected update leaves the previous valid state and result in place.
        // An answered refusal says which revision the engine is at: the one it was sent.
        this.ambiguousRevisions = null;
        if (!operator) {
          this.engineMayDifferFromDocument();
        }
        this.setState({
          updating: false,
          run: settledRun,
          // A refusal of a stale revision or run says nothing about the circuit: it must not wipe
          // the marks of the diagnostics that still hold.
          diagnostics: result.diagnostics.every(
            ({ code }) =>
              code === "StaleDocumentRevision" || code === "StaleRun",
          )
            ? this.state.diagnostics
            : result.diagnostics,
          error: null,
          refusedUpdate: true,
        });
        return operator;
      }

      const schematic = this.engineSchematic ?? undefined;
      if (
        isSnapshotSuperseded(
          sentRun,
          this.state.snapshot,
          result.snapshot,
          schematic,
        )
      ) {
        // A newer frame of this revision is already on screen, so the update is
        // confirmed; only the document has to follow.
        this.ambiguousRevisions = null;
        this.setState({
          updating: false,
          run: sentRun,
          diagnostics: result.diagnostics,
          error: null,
          refusedUpdate: false,
        });
        this.resumeAfterStop(run.runId);
        return true;
      }

      if (
        !isSnapshotCurrent(
          sentRun,
          this.state.snapshot,
          result.snapshot,
          schematic,
        )
      ) {
        // The engine may have applied the change, but its answer cannot be
        // trusted for this document, so the update is reported as unconfirmed.
        if (operator) {
          this.ambiguousRevisions = [sentWith, revision];
          this.setState({
            updating: false,
            run: settledRun,
            error: UNCONFIRMED_UPDATE,
            discardedFrames: this.state.discardedFrames + 1,
          });
          return true;
        }

        this.engineMayDifferFromDocument();
        this.setState({
          updating: false,
          run: settledRun,
          error: UNCONFIRMED_UPDATE,
          discardedFrames: this.state.discardedFrames + 1,
        });
        return false;
      }

      this.ambiguousRevisions = null;
      this.setState({
        updating: false,
        run: sentRun,
        snapshot: result.snapshot,
        diagnostics: result.diagnostics,
        error: null,
        refusedUpdate: false,
      });
      this.resumeAfterStop(run.runId);
      return true;
    } catch (error) {
      // A malformed payload must surface as an error, never as a crash.
      if (!operator) {
        this.engineMayDifferFromDocument();
      }
      this.setState({
        updating: false,
        run: settledRun,
        error: `The simulation returned an unreadable result: ${describeError(error)}`,
      });
      return operator;
    }
  }

  private sendUpdate(
    update: QueuedUpdate,
    expectedDocumentRevision: string,
    documentRevision: string,
  ): Promise<SetParameterResult | SetOperatorStateResult> {
    const { run } = this.state;

    if (!run) {
      return Promise.reject(new Error("There is no active run."));
    }

    // The engine checks the expected revision against its active snapshot, then adopts
    // the new one; both are compared by equality only.
    const common = {
      runId: run.runId,
      expectedDocumentRevision,
      documentRevision,
      componentId: update.componentId,
    };

    return isOperatorUpdate(update)
      ? this.adapter.setOperatorState({ ...common, position: update.position })
      : this.adapter.setParameter({
          ...common,
          parameterId: update.parameterId,
          value: update.value,
        });
  }

  /**
   * An update did not certainly reach the engine, so the engine is resynced
   * with a full compile, and a later document sync never sends a lightweight
   * update on top of it.
   */
  private engineMayDifferFromDocument(): void {
    this.engineSchematic = null;
  }

  private markUnavailable(error: unknown): void {
    if (this.disposed) {
      return;
    }

    this.setState({ status: "unavailable", error: describeError(error) });
  }

  private setState(patch: Partial<SimulationState>): void {
    this.state = { ...this.state, ...patch };

    for (const listener of [...this.listeners]) {
      listener();
    }
  }
}

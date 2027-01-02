# ARCHITECTURE.md

An open-source educational electrical circuit simulator (a FluidSIM alternative).
Stack: **Rust (physics) + TypeScript/React/PixiJS (editor) + Tauri 2 (desktop)**.
Repository: **a single monorepo** (Cargo workspace + pnpm).

Document status: living. Any change to an architectural decision is recorded
here (or in `docs/adr/`) first, then in code.

---

## 0. Core principles

1. **Physics lives in one place (`crates/engine`) and is verified independently of the UI.**
   Code is partly written by AI, so physics bugs look plausible.
   Tests must catch them, not eyeballs.
2. **One source of truth for every fact.** A device's electrical behavior: Rust.
   A device's drawing: TS. File format: the drawn schematic plus a version, never computed values.
3. **Every physical model is accepted only together with a test against a known answer.**
4. **Layer boundaries are strict.** `engine` knows nothing about Tauri or the UI.
5. **Simple first.** Fixed time step, dense matrices, simple wire routing.
   We add complexity only when it is measured and needed.

---

## 1. Three layers

```
┌─────────────────────────── Tauri application ──────────────────────────┐
│  UI (TypeScript)                  Bridge (crates/app)    Engine (Rust) │
│  ┌──────────────┐  commands       ┌────────────┐        ┌───────────┐  │
│  │ React panels │ ─────────────▶  │ Tauri cmds │ ─────▶ │  engine   │  │
│  │ EditorCore   │                 │ sim thread │        │ (pure     │  │
│  │ (PixiJS)     │ ◀───────────────│ Channel    │ ◀───── │  Rust)    │  │
│  └──────────────┘  frames ~60 Hz  └────────────┘        └───────────┘  │
└────────────────────────────────────────────────────────────────────────┘
```

| Decision | Why | Cost |
|---|---|---|
| `engine` does not depend on Tauri/UI | `cargo test` in seconds, CLI, CI, optional WASM later | A thin adapter layer (`app`) |
| UI stores the schematic as a drawing, Rust treats it as a circuit | Connectivity detection is part of the physics; a bug here yields wrong voltages with no error message | Rust receives raw components and wires |
| Monorepo | A data-format change touches Rust and TS at once: one commit, one CI run | Requires boundary discipline (see section 9) |

---

## 2. Repository structure

```
circuit-sim/
├── Cargo.toml                  ← workspace
├── package.json                ← pnpm workspace
├── pnpm-workspace.yaml
├── rust-toolchain.toml         ← pinned Rust version
├── .github/
│   ├── workflows/ci.yml
│   ├── CODEOWNERS
│   └── pull_request_template.md
├── crates/
│   ├── engine/                 ← physics (pure Rust, no Tauri)
│   │   ├── src/
│   │   │   ├── lib.rs
│   │   │   ├── engine.rs       ← compile, update, advance, and snapshot API
│   │   │   ├── schematic.rs    ← input format: components + wires
│   │   │   ├── netlist.rs      ← connectivity, nodes, per-wire currents
│   │   │   ├── devices/        ← one file per device type
│   │   │   │   ├── mod.rs      ← Device trait, catalog
│   │   │   │   ├── resistor.rs
│   │   │   │   ├── source.rs
│   │   │   │   ├── capacitor.rs
│   │   │   │   ├── inductor.rs
│   │   │   │   ├── lamp.rs
│   │   │   │   ├── switch.rs
│   │   │   │   ├── relay.rs
│   │   │   │   └── motor.rs
│   │   │   ├── mna.rs          ← builds the G·x = b system
│   │   │   ├── solver.rs       ← LU behind a trait (replaceable)
│   │   │   ├── transient.rs    ← time stepping, integration
│   │   │   ├── newton.rs       ← iterations for nonlinear devices
│   │   │   ├── events.rs       ← relays, switches, burn-outs
│   │   │   ├── diagnostics.rs  ← short circuit, floating node, etc.
│   │   │   └── snapshot.rs     ← per-step result + frame layout map
│   │   └── tests/              ← integration + proptest
│   ├── engine-cli/             ← headless runner, SPICE export
│   └── app/                    ← Tauri: commands, sim thread, Channel
├── src/                        ← frontend
│   ├── editor/                 ← EditorCore (no React), tools
│   ├── symbols/                ← IEC 60617 and GOST ESKD drawings + shared pin positions
│   ├── ui/                     ← React: panels, inspector, palette
│   ├── store/                  ← UI state
│   └── generated/              ← types generated from Rust (DO NOT edit by hand)
├── tests/golden/               ← reference circuits (.json) + ngspice results
├── docs/
│   ├── adr/                    ← architecture decision records
│   ├── contracts/              ← versioned cross-layer contracts
│   │   ├── stage-1.md
│   │   ├── stage-2-editor.md
│   │   ├── stage-3-dynamics.md
│   │   ├── stage-4-components.md
│   │   ├── stage-5-assignments.md
│   │   ├── stage-6-control-circuits.md
│   │   ├── stage-7-nonlinear-circuits.md
│   │   └── stage-8-supply-rails.md ← DC rail contract; staged implementation
│   └── devices.md              ← how to add a new device
├── ARCHITECTURE.md
├── CONTRIBUTING.md
└── LICENSE                     ← GPL-3.0-or-later
```

**Dependency rule (enforced in CI):**

```
src/ (TS)  ──▶  crates/app  ──▶  crates/engine
                                       ▲
                 crates/engine-cli ────┘
```

- `engine` imports nothing from `app`, `engine-cli`, or `src/`.
- `src/` talks to Rust only through generated types and Tauri commands.
- `src/editor/` does not import React.

---

## 3. Engine

### 3.1 Data and behavior are separate

```
ComponentSpec (enum, serializable)  ──compile──▶  Box<dyn Device>
 Resistor { ohms }                                 stamp(), update_state()
 Lamp { volts, watts }
 Relay { coil_ohms, pull_in, drop_out, ... }
```

- The schematic file stores only `ComponentSpec`: simple and versionable.
- Behavior is created when the schematic is "compiled", so models can change without breaking old files.
- A `Device` trait instead of one giant `match`: **one device = one file**, the solver is never edited.

### 3.2 Method: modified nodal analysis (MNA)

Ohm's law and Kirchhoff's laws are assembled into `G·x = b`. Each device "stamps"
its contribution into the matrix. This is the method used by SPICE and Falstad, so
results can be compared against ngspice. There are no separate formulas for
"series/parallel sections": they break on bridges and relays.

Stage 1 uses a dense matrix with partial-pivoted LU. Resistors stamp conductance, finite
Thevenin sources use their Norton equivalent, and ideal voltage sources add an MNA branch
current unknown. Numerical tolerances and accepted divider values are documented in
[`docs/solver/stage-1-resistive.md`](docs/solver/stage-1-resistive.md).

### 3.3 One mode: transient analysis

There is no separate DC/AC mode. DC is simply a source that does not change.
By default, initialize C/L state from the DC operating point, then advance in
time. In that operating point, capacitors are open circuits and inductors are
short circuits; their resulting voltages and currents seed the transient run.
An explicit user-specified capacitor voltage or inductor current overrides
that component's operating-point state and is treated as a transient initial
state, not as a requirement that the circuit be in DC equilibrium. Unspecified
C/L states use their operating-point values. If the resulting initial state
conflicts with ideal algebraic circuit constraints, return a structured
initialization diagnostic. Impulse currents and voltages are not modeled.
User-specified initial conditions are schematic inputs; evolving simulation
state remains runtime data and is not serialized. Lamps warm up, relays click,
motors spin up. Alternating current is calculated in the time domain by this
same engine (Stage 9, [`docs/contracts/stage-9-three-phase-foundation.md`](docs/contracts/stage-9-three-phase-foundation.md));
a phasor/frequency-domain mode is not part of Stages 9 to 16, and a frequency
response is a separate analysis (Stage 17).

### 3.4 Time and integration

- C and L: **companion models** (resistor + source), trapezoidal rule.
- The PMDC motor's armature current and rotor speed are solved together with the circuit using an **implicit trapezoidal** step. The next-step back EMF uses the next-step speed, and next-step torque uses the next-step current; coupling through only the previous state is not allowed. Its dynamic modes contribute to the existing deterministic internal-substep rate bound.
- After an event (relay, switch), take one **backward Euler** step: otherwise the trapezoidal rule produces spurious ringing.
- Start with a fixed physics step of **1 ms** (`timeStepSeconds = 0.001`), with sub-steps only if needed. "Slow down 100x" is the ratio of model time to wall-clock time, not a different step.
- The lossless parallel LC regression fixture uses C = 100 µF, L = 100 mH,
  initial capacitor voltage 10 V, and initial inductor current 0 A. Its exact
  period is 19.8691765 ms and its initial stored energy is 5 mJ. Require period
  error no greater than 0.25% for this fixture; with trapezoidal integration
  this requires an internal step no larger than 0.5 ms. Preserve the ideal
  fixture's total stored energy within numerical tolerance. This is a
  fixture-specific accuracy target, not a universal maximum step; faster
  circuits may require smaller sub-steps. Do not apply event-related backward
  Euler startup to this source-free initial-state fixture.
- The initialization procedure, the deterministic sub-step rule, and the
  oscilloscope trace semantics are specified in
  [`docs/contracts/stage-3-dynamics.md`](docs/contracts/stage-3-dynamics.md);
  the numerical acceptance of the C/L fixtures is in
  [`docs/physics/models.md`](docs/physics/models.md).
- Stage 4's relay, fuse, motor, meter, state-frame, and known-answer decisions
  are specified in [`docs/contracts/stage-4-components.md`](docs/contracts/stage-4-components.md).

### 3.5 Nonlinear elements

Newton–Raphson inside each step: limit voltage jumps across junctions, with a fallback
(gradually added conductance to ground) if convergence fails.

Stage 7 fixes the details in
[`docs/contracts/stage-7-nonlinear-circuits.md`](docs/contracts/stage-7-nonlinear-circuits.md):
the first nonlinear devices are a generic diode and generic NPN and PNP transistors (the
Shockley diode law and the transport form of Ebers–Moll, at a fixed 27 °C, with a fixed
`1e-12 S` conductance across each junction as part of the model). The solve is bounded and
deterministic: SPICE3-style junction limiting, tight update and residual tests with the
residual taken on the original equations, at most 100 iterations, and a fixed conductance
ladder from `1e-2 S` to `1e-12 S` that is only an aid and never reaches a reported result.
A solve that fails commits nothing: an `advance` stops the run at its last committed step, and
an update is refused with the run unchanged. The contract adds two diagnostics
(`NonConvergence`, `ModelRangeExceeded`), optional `minimumValue` and `maximumValue` fields
to the catalog's parameter definitions, a requirement that the application tells the user when
a run stops on an Engine error (a JSON `StreamNotice` on the frame channel, not a new channel),
and no new frame or state kind.

The #117 clarification preserves the MNA current convention: nonlinear equivalent
injections are `G V* - I(V*)`. Mixed motor islands also check angular-speed
updates in rad/s and mechanical residuals in torque units, as specified by Stage 7.
The owner-approved #118 correction adds a finite, stamp-derived floating-point
evaluation allowance to residual tests; it keeps physical scales, fixed tolerances,
model equations and fixture accuracy targets unchanged.

Issue 445 adds the error of the stored potentials to that allowance (the machine epsilon times the
largest potential, times the conductances of the node row): a settled solution on a node tied by a
10 S contact could miss the femtoampere floor by rounding alone and stop the run with
`NonConvergence`. The same issue reads the leakage drift of motor windings in the initial-state
check (`InconsistentState`) against a tolerance relative to at least one ampere, as its rounding
term already was. The fixed floors, the update test and the model equations are unchanged
(`docs/contracts/stage-7-nonlinear-circuits.md`).

### 3.6 Events: relays, burn-out, fuses

Non-smooth behavior lives in state machines around the solver:

1. Solve an internal step, update continuous device state such as lamp heating,
   then evaluate relay thresholds and fuse I²t using that accepted
   pre-transition solution.
2. Collect simultaneous transitions in canonical component-ID order and apply
   them together at the same simulation time.
3. Rebuild and resolve at that time until the discrete state is stable. A
   repeated state vector or need for a 17th state-changing re-solve produces
   `EventChatter`, retains the last committed snapshot, and stops the run.
4. After a relay contact transition or fuse trip, use backward Euler for the
   first internal step that advances time. Same-time re-solves do not consume
   that step.

The full event and fuse rules are in
[`docs/contracts/stage-4-components.md`](docs/contracts/stage-4-components.md).

The accepted [distributed supply and controls contract](docs/contracts/distributed-supply-and-controls.md)
adds a v4 project representation. The distributed supply drawing relocates
the pins of one existing three-phase source. PE requires an explicit bond
through the Stage 13 earth model. A separately placed contact stores the
stable ID of its driving coil and displays its designator. This link
propagates an atomic Engine event across islands without joining their
electrical nodes. Existing compact devices and assignment envelopes retain
their behavior.

The [three-terminal induction motor contract](docs/contracts/three-terminal-induction-motor.md)
adds one catalog part, `induction_motor_three_terminal` (pins `t1`, `t2`, `t3` and `pe`), beside
the unchanged six-terminal motor. It reuses the six-winding machine; the star or delta
connection is a compile-only parameter made inside the Engine, with one internal island node
for a star point that no pin, wire or diagnostic can reach. The `pe` pin is the frame of the
machine, an exposed conductive part of Stage 13 (a fixed 1 GΩ to the island reference, a touch
voltage reading, the same warnings), and the motor runs with it unconnected. The project
schema stays at version 4 (additive) and assignments do not offer the part yet.

### 3.7 Motor

The first motor is a linear permanent-magnet DC model with armature voltage
`v = R i + L di/dt + k ω` and rotor equation
`J dω/dt = k i − b ω + τ_external`. Angular velocity is an unknown inside the
same equation system as the circuit. Solve the current and speed implicitly
together each step; the shared SI constant `k` couples back EMF and torque.
Initial speed/current, loading, units, and the analytical startup fixture are
defined by [`docs/contracts/stage-4-components.md`](docs/contracts/stage-4-components.md).

Motor rotation markers use the Engine's existing signed `angularVelocity`
slot in rad/s for both PMDC and three-phase induction motors. The editor takes
the sign from the accepted snapshot. The marker is a direction indicator with
a fixed visual cadence, independent of the simulated shaft speed.

### 3.8 Unrealistic circuits and diagnostics

- Sources have a default internal resistance (e.g. 0.1 Ω): a short circuit produces a large current, not `NaN`. More physical, and it is exactly what students should learn.
- Structured diagnostics include `ShortCircuit`, `FloatingNode`, `UnconnectedWire`, `NoGroundReference`, and Stage 4's `EventChatter` and `NonFiniteState`. Each unmarked electrical island with component pins gets its own local numerical reference; disconnected islands are never joined. An ordinary wire island without component pins is skipped with a warning and has no numerical reference. The Results panel presents the cause and affected references above any retained readings. The editor highlights the referenced parts, conductors and markers without changing the selection.

### 3.9 Wire currents (for animation)

The solver knows device currents but not the current of an individual wire segment.
`netlist.rs` derives conductor nodes and electrical islands; later, it can build a spanning
tree per node and distribute pin currents using Kirchhoff's current law. This is engine math,
not UI. The UI only draws moving dots.

### 3.10 Units

SI everywhere in `f64` (V, A, Ω, F, H, s, rad/s, N·m, kg·m², and derived units).
Prefixes (kΩ, µF) only in UI input/display.

### 3.11 Cross-layer contract types

`crates/engine` owns serializable schematic, catalog, diagnostic, layout, numeric snapshot,
and discrete device-state DTOs.
Generate their TypeScript declarations from the Rust definitions with `ts-rs`; check in
the output under `src/generated/` and verify it with `pnpm types:check`. Do not hand-edit or
duplicate these DTOs in TypeScript. The engine remains transport-independent: Tauri commands
and frame delivery belong to `crates/app`, which may return engine-owned DTOs. We use
`ts-rs` rather than `tauri-specta` because the shared types must be generated by the pure
Engine crate without introducing a Tauri dependency; `ts-rs` supports the Serde-tagged
representations used by the schematic contract.

---

## 4. Rust ↔ TS bridge

```
UI ──commands──▶ [queue] ──▶ simulation thread (owns Engine)
                                   │ ~16 ms
                                   ▼
                        latest-snapshot buffer
                                   │
        Tauri Channel (binary) ────┘──▶ UI (decoded numeric values + state)
```

- Simulation runs in a **separate thread**; the UI never blocks physics.
- Only the **latest** snapshot is kept: a lagging UI skips frames instead of building a queue.
- UI delivery is throttled independently to at most **60 frames per wall-clock second** (nominally 16.67 ms). It never changes the 1 ms physics step; a frame may contain a later simulation step than the previous frame.
- Frames use the versioned OCF2 binary envelope: a contiguous numeric `f64` payload plus a bounded typed state table for relays and fuses. When a schematic is compiled, the UI receives a "component → offset" map once. No JSON is sent per frame.
- The Engine keeps a bounded per-run ring of signal samples at every public 1 ms step (up to 10,000 samples and 16 MiB of values; each retained document revision is at most 256 bytes). The app exposes history and incremental reads through a separate binary Tauri Channel; responses carry run/layout metadata, preserve peaks when decimated, and require acknowledgement before another response is sent.
- Rust → TS types are generated automatically (`tauri-specta` or `ts-rs`). CI checks that `src/generated/` is up to date.
- `set_param(id, value)`: a lightweight command that only rebuilds stamps.
- Topology change: a fast recompile. **State transfer** keyed by component ID (capacitor charge, relay position, fuse I²t, and motor speed) is deferred: through Stage 4 every successful compile starts a new run at time zero, initialized as described in [`docs/contracts/stage-3-dynamics.md`](docs/contracts/stage-3-dynamics.md) and [`docs/contracts/stage-4-components.md`](docs/contracts/stage-4-components.md).
- Assignments (Stage 5): an assignment is a separate versioned file (`.ocassignment`), never part of the saved project. The Engine validates it, applies **faults** as an optional overlay of the compile request (never saved into the schematic), evaluates **checks** on a student's circuit in a fresh run of its own, and compares a fault-finding diagnosis with the faults; the app carries the files and requests and runs a check on a separate Engine instance, never on the one that owns the live run; the UI presents the Engine's structured results and enforces editor restrictions. The rules are in [`docs/contracts/stage-5-assignments.md`](docs/contracts/stage-5-assignments.md); Stage 13 adds the `leak` fault and opens the three-phase and protection devices to fault-finding tasks only ([`docs/contracts/stage-13-protection-and-safety.md`](docs/contracts/stage-13-protection-and-safety.md) section 3.4).
- Wire potentials (issue #379): the result layout carries one extra slot per wire, `<wireId>/potential`, quantity `rmsPotential` in volts: the smoothed RMS potential against the display reference (ground marker, then star neutral, then the minus of a DC source, then a local numerical reference). Groups cut off from every source report zero. The Engine reports the value, which is compared by the interface with a 0.5 V threshold to draw energized wires thicker and in a state colour. The frame envelope and `layoutVersion` are unchanged (a layout is rebuilt at every compile). The editor does not derive the net. Preferences, colours and the threshold are interface-only; the rules are in [`docs/contracts/wire-energized.md`](docs/contracts/wire-energized.md).
- Operator state (Stage 6): the position of a switch or push button is an input of a run, owned by the Engine's run, changed through a `set_operator_state` command that follows the `set_parameter` rules (the same run, revision, and stale-frame handling, taking effect from the start of the current public step). It is never a schematic parameter, never an undo entry, and never saved; a project stores only a switch's optional initial position. The interface sends requests and shows the position and `conducting` state the Engine reports; it never decides what conducts. The same contract adds, additively, the catalog unit `dimensionless`, the numeric domain `zero_or_one`, and three discrete state kinds (and a second flag bit) to the OCF2 frame, whose magic stays `OCF2` because the application and its interface ship together and no frame is stored. The rules are in [`docs/contracts/stage-6-control-circuits.md`](docs/contracts/stage-6-control-circuits.md).

> **Verify in the prototype (step 1):** how well binary transfer through the Tauri 2 `Channel`
> works in the chosen version. Fallback: a shared buffer via a command returning `Vec<u8>`/`ArrayBuffer` on a timer.
>
> **Result (Stage 1):** the `Channel` works and the fallback is not needed; see
> [`docs/adr/0001-binary-channel-frames.md`](docs/adr/0001-binary-channel-frames.md) and the frame
> format in [`docs/contracts/stage-1.md`](docs/contracts/stage-1.md) section 8.

---

## 5. Frontend

Stage 2 editor gestures, document history, dirty-state semantics, and project
lifecycle are specified in
[docs/contracts/stage-2-editor.md](docs/contracts/stage-2-editor.md). The
document store is separate from simulation snapshots and runtime state; an
incomplete but structurally valid schematic remains editable when the Engine
reports electrical diagnostics.

`src/store/document.ts` owns the immutable editable schematic, its undo/redo
patch history, saved-state comparison, and the display names of components
(`src/store/labels.ts`: a name is given once per stable ID and never reused or
saved). `src/store/simulation.ts` owns only
catalog, run, diagnostics, snapshot, and frame-delivery state. UI parameter
edits are committed to the document store first, then sent through the Engine
adapter; an Engine rejection leaves the editable document intact.

The oscilloscope is a separate application store, `src/store/traces.ts`
(`OscilloscopeController`, plain TypeScript, with its React panel in
`src/ui/Oscilloscope.tsx`); it neither imports nor is imported by
`src/editor`. It follows the active run of `SimulationController` and reads
bounded trace responses through the Engine adapter (`readTraces`, decoded by
`src/store/traceCodec.ts`). It keeps only the latest decimated response for the
selected signals and the chosen window, never the history; it drops all data when
the run or layout changes and discards a response that does not belong to the
current run and selection. The selected signals and window are editor state and
are not saved with the project.

`src/editor/interaction.ts` owns the canvas view transform, pan and zoom
gestures, the snapped pointer position, the single selection, the active tool,
drags, and the wire route being drawn, with no PixiJS, DOM, or React
dependency. `src/editor/canvasInput.ts` feeds it canvas
pointer, wheel, and keyboard events, and `EditorCore` renders its state.
Completed gestures leave the canvas as intents; `src/editor/commands.ts` turns
them into document commands (placement, a component transform together with
the wires that follow its pins, wire, junction, and reference-marker edits,
deletion, undo, redo), which the application applies to the document store.
`src/editor/connectivity.ts` derives drawing hints from the geometry (where a
route may end, where a junction can go, connection dots, detached markers).
A rail is one more conductor there, a closed vertical segment; its name is a
label and supplies no attachment. The scene draws each rail as a line, a marker
on each end and its name above the top end (plain text, never an identity), and
shows a rail that a diagnostic names as a warning. In Select the hit priority is
markers, components, rails, then wires; `railHandleAt` answers the selected
rail's end handles, which come first. The rail tool (two clicks at one x, a
20-unit preview before the first), dragging a rail or an end, and deleting one
are document commands (`addRail`, `editRail`, `deleteRail`), one history entry
each; a rename, move, resize or delete recompiles from time zero and moves no
wire, part or marker. The DC rails panel offers the same actions with the
keyboard and validates names against the contract's grammar. The hints only guide the user; the Rust Engine alone
decides connectivity, and `tests/golden/stage-2-connectivity.json` and
`tests/golden/stage-8-connectivity.json` check both against the same
drawings. `SimulationController.syncDocument` then brings
the Engine to the new document: a lone parameter edit uses the lightweight
parameter update (except an initial condition of a capacitor or inductor, which
always recompiles), and any other change recompiles the whole document, one
compile at a time and always for the newest document. If a lightweight update
does not reach the Engine (rejected, failed, or unconfirmed), the updates
queued behind it are dropped and the current document is compiled at once, so a
result is never shown for a document the Engine has not accepted.

- **`EditorCore`** is a plain TS class using PixiJS, with no React. React handles panels only. Reasons: performance with thousands of objects, and editor logic can be tested in Vitest without a browser.
- **Immutable document, history via `immer`** (patches and inverse patches): undo/redo works automatically for any change, with no hand-written do/undo pairs.
- **Tools are finite state machines** (select, wire, place, pan) with explicit states. "Comfortable drawing mechanics" is hundreds of small behaviors; without state machines they become a tangle of flags.
- **Symbols:** The editor offers IEC 60617 and GOST ESKD notation. IEC 60617
  remains the default. The notation is an application preference used by the
  editor, parts previews and drawing exports. Both sets in `src/symbols/` share
  the same pin identifiers and coordinates so switching preserves connectivity
  and requires no project format change. The [catalog symbol reference](docs/contracts/schematic-symbol-references.md)
  targets the [IEC 60617:2025-06 database snapshot](https://library.iec.ch/grasymb/grasymb.nsf/22FB7068C475C7A0C1258CFB00239022/%24FILE/IEC60617_Snapshot_2025-06-03.pdf)
  and the amended GOST ESKD texts for each part family. For motors, use
  [GOST 2.722-68](https://meganorm.ru/Data2/1/4294845/4294845186.htm),
  Table 2, entry 2 for the six-terminal induction machine and entry 18 for
  the permanent-magnet DC machine. Clause 6 permits leads on either side.
- **Wires:** orthogonal routing (L/Z routes), junctions created automatically, "rubber-band" wires while dragging. Spatial index via `rbush`. A* routing is deferred.
- **Device catalog** comes from Rust at startup; the property inspector is generated from it automatically (units, ranges, defaults).

---

## 6. File format

The native project is a single UTF-8 JSON schematic file with the .ocircuit
extension. Native dialogs and filesystem access belong to crates/app;
version-aware validation and migrations are pure Engine logic. Stage 2
interaction and persistence rules are specified in
[docs/contracts/stage-2-editor.md](docs/contracts/stage-2-editor.md).

JSON with `schemaVersion` and migration functions (`migrations/` in `engine`).
Only what was drawn is stored: components, parameters, wires, junction/reference markers,
and positions.
**Nodes, currents, and simulation state are not saved**; they are computed.
Export to a SPICE netlist (for ngspice and interchange).

The Stage 8 contract adds named vertical rails as drawn input and a
project-schema v2 boundary, with strict Engine-owned v1-to-v2 migration. Names
are unique labels, not nonlocal net aliases; only geometric contacts and the
existing explicit-reference rules connect rails. The schema layer (#130) reads
strict v1 projects and normalizes them to v2; newly saved projects use v2.
Assignment-v1 files retain legacy rail-free embedded
schematics through explicit Engine conversions; rail use in assignments is
deferred. The baseline was published by human-merged contract PR #136 (#128).
Changes to these decisions require both workstreams' review of
[`docs/contracts/stage-8-supply-rails.md`](docs/contracts/stage-8-supply-rails.md)
before implementation. The Engine netlist (#131) normalizes each rail into one
exact-grid conductor segment before the existing MNA assembly. Derived nodes
retain sorted pin, wire and rail identities; names never enter electrical union
or numerical equations. Pinless conductor islands fail with `FloatingNode`,
including when explicitly referenced. Rails add no result slot, device state,
trace quantity or conductor-current model. Canvas authoring remains #133–#134.

The Stage 3 additions (capacitor and inductor components with optional initial
conditions, which are the only schematic fields for transient state) are
specified in [`docs/contracts/stage-3-dynamics.md`](docs/contracts/stage-3-dynamics.md);
the computed state and the oscilloscope traces are never saved.

The Stage 1 schematic, connectivity, Engine API, diagnostics, and result-layout
contract is specified in [`docs/contracts/stage-1.md`](docs/contracts/stage-1.md).
That document elaborates this architecture for the first end-to-end milestone;
it must not override the layer boundaries or physics decisions above.

---

## 7. Testing

| Level | Where | What it checks |
|---|---|---|
| Unit | `crates/engine` | Ohm's law, divider, bridge, RC time constant |
| Property-based (`proptest`) | `crates/engine/tests` | Sum of currents at a node = 0; power delivered = power consumed |
| Golden | `tests/golden/` | ngspice results on the same circuits, tolerance set in the file |
| Editor | `src/**/*.test.ts` (Vitest) | Tool state machines, undo/redo, snapping |
| Contract | `crates/app` + `src/` | Every device type in Rust has a symbol with the same pin count |
| Build | CI | Windows, Linux, macOS |

**Rule:** a model without a known-answer test is not accepted in a PR.

---

## 8. CI (minimum to start)

One workflow `ci.yml`, matrix `windows-latest`, `ubuntu-latest`, `macos-latest`:

1. `cargo fmt --check`
2. `cargo clippy --all-targets -- -D warnings`
3. `cargo test --workspace`
4. `pnpm install --frozen-lockfile`
5. `pnpm lint` and `pnpm typecheck`
6. `pnpm test` (Vitest)
7. Check that `src/generated/` is current (regenerate and `git diff --exit-code`)
8. Tauri build (no publishing)

Also: a dependency-rule check (`engine` must not pull in Tauri), e.g. via `cargo tree`.

---

## 9. Working in one repository

### 9.1 Branches and commits

- `main` is always green and protected: merge only via PR with passing CI.
- Branches: `feat/…`, `fix/…`, `docs/…`, `refactor/…`.
- Short-lived branches, small PRs. One PR = one idea.
- Conventional Commits with a scope:
  `feat(engine): add RC companion model`, `fix(editor): snap wire end to pin`,
  `docs(arch): clarify event loop`.
- Scopes: `engine`, `app`, `editor`, `ui`, `symbols`, `bridge`, `format`, `ci`, `docs`.

### 9.2 Ownership (`CODEOWNERS`)

```
/crates/engine/      @physics-owner
/crates/app/         @bridge-owner
/src/editor/         @editor-owner
/src/symbols/        @editor-owner
/tests/golden/       @physics-owner
/ARCHITECTURE.md     @all-reviewers
```

Changes to `ARCHITECTURE.md`, the file format, and the public `engine` interface require owner review.

### 9.3 What counts as a breaking change

A **contract** changes, and the PR must say so explicitly, if it touches:

- the public `engine` API (the `Device` trait, `Snapshot`, commands);
- the frame format or layout map;
- the schematic file format (`schemaVersion`);
- the device catalog (type ids, parameter names).

For contracts, a single PR updates Rust, generated types, TS consumers, migrations, and tests.

### 9.4 ADRs

Major decisions are recorded in `docs/adr/NNNN-title.md`:
context → decision → alternatives → consequences. Short format, one page.

### 9.5 How to add a new device (checklist)

1. `crates/engine/src/devices/<name>.rs`: a `ComponentSpec` variant, a `Device` implementation (`stamp`, `update_state`), and parameter descriptions (units, range, default).
2. Register it in the catalog (`devices/mod.rs`).
3. A known-answer test in `crates/engine` (plus a golden reference in `tests/golden/` where applicable).
4. A symbol in `src/symbols/<name>.svg` with pin positions.
5. Regenerate types so the contract test passes.
6. Update `docs/devices.md`.

The solver and editor are **not edited** in the process. This is the test that the architecture holds.

### 9.6 Working with AI-generated code

- Every generated piece of physics comes with a test; nothing is committed without green tests.
- The PR author is responsible for understanding the model (formulas go in a comment on `stamp`).
- Larger models (relay, motor) are first described briefly (equations, assumptions) in a module comment or ADR, then implemented.

### 9.7 License

GPL-3.0-or-later. It allows porting ideas from GPL projects (e.g. Falstad CircuitJS) and prevents closed forks. Dependencies are checked for license compatibility.

---

## 10. Deliberately deferred

- Sparse matrices (the solver sits behind a `Solver` trait).
- WASM/web version (the architecture allows it, but it is an extra build for now).
- Adaptive time step.
- State transfer across recompiles (through Stage 3 every compile restarts at time zero).
- Phasor (frequency-domain) analysis. Time-domain alternating current arrives in Stage 9.
- AI explanations, collaboration, electro-pneumatics. (Assignment mode and fault finding are Stage 5; see [`docs/contracts/stage-5-assignments.md`](docs/contracts/stage-5-assignments.md).)
- Smart A* wire routing.

---

## 11. Known risks

1. **WebView on Linux (WebKitGTK):** canvas/WebGL can be slower. Check in the first week; keep a Canvas2D renderer as a fallback.
2. **Relay and motor physics:** models are tuned iteratively; golden tests are mandatory.
3. **Binary Tauri → UI channel:** verified for Stage 1 on Windows (see section 4); Linux and macOS are still to be observed.
4. **Project scope:** the main risk. Follow the plan below strictly.

---

## 12. Plan and definition of done

| # | Stage | Done when |
|---|---|---|
| 1 | End-to-end skeleton: battery + 2 resistors, UI shows voltage from Rust | Changing a resistor in the UI changes the number; Ohm's-law test is green; CI is green on 3 OSes |
| 2 | Editor: grid, parts, wires, undo/redo, saving | A user can create or edit a Stage 1 circuit, save and reopen it, and recover the same schematic; editor and file-contract tests are green |
| 3 | Dynamics: C, L, oscilloscope | The RC curve matches ngspice within tolerance |
| 4 | Relay, motor, fuse, measuring instruments | A relay self-latching circuit works; voltmeter and ammeter show correct values |
| 5 | Assignments and fault finding | A teacher creates an assignment, a student completes it and gets checked |
| 6 | Switches, push buttons, and controlled contacts (control circuits) | A start/stop self-latching circuit with push buttons and a contactor works, with the operator's switch state shown and recalculated by the Engine |
| 7 | Diodes, transistors, extended models | Golden tests on nonlinear circuits pass |
| 8 | Supply rails (L1, L2, L3, N, PE) and cabinet-style drawing | A control circuit is drawn between named rails and solves like the same circuit drawn with wires; three-phase supply arrives in Stage 9 (time-domain AC) |
| 9 | Three-phase foundation: sinusoidal sources, three-phase source with neutral, RMS and power measurements | A balanced and an unbalanced three-phase load match independent analytical and ngspice references; the Engine reports RMS, phase, frequency, P, Q, S and cos φ |
| 10 | Three-phase equipment: multi-pole contactor, breaker, thermal overload relay, induction motor, transformer, three-phase loads | A direct-on-line starter with overload protection and a star-delta starter are drawn from blank documents and run as the independent references say |
| 11 | Parts drawer and double-click editing | A sliding drawer with categories and search places any catalog part, and a double-click on a part edits its parameters; neither adds UI-side physics |
| 12 | Cabinet documentation: editable designators, terminals, wire numbers, bill of materials, export, title block, sheets | A drawn cabinet circuit is documented, exported to PNG, PDF and SVG, saved and reopened with the same names and numbers |
| 13 | Protection and safety: PE conductor, RCD, short circuit, trip curves, touch voltage | An earth fault trips the protective device as the references say; fault-finding assignments work on three-phase circuits |
| 14 | More parts and controls: time relays, sensors and operator devices, lamps, solenoids, LED, zener, MOSFET, operational amplifier, simplified frequency converter | Each part passes known-answer tests and a canonical control circuit that uses it works |
| 15 | Teaching tools: virtual multimeter with probes, step mode, example library, hints and scoring | A student measures a circuit with the virtual multimeter, steps through it and is scored against an assignment |
| 16 | Editor and application improvements: multi-select, copy and paste, groups, rotate and mirror, canvas search, history panel, themes, autosave, shortcut window | Each feature works with undo and redo, saving and the assignment restrictions, with tests |
| 17 | Extra analyses: DC sweep, frequency response, harmonic spectrum | Each analysis matches an independent reference and leaves the fixed-step simulation unchanged |
| 18 | Distribution: Windows installers and updates; macOS and Linux builds when they are reached | A Windows installer installs and runs, accepts a verified Tauri update and supports manual rollback; the platforms added later get their own acceptance |
| 20 | Time relay functions: pulse, on/off delay, flasher, star-delta, control input, separately drawn timed contacts | Each function matches independent timing fixtures and a canonical control circuit that uses it works |

Stages 6 to 18 and Stage 20 each need a contract (a `docs/contracts/` document) before implementation and an acceptance record before stage closure. Their scope is only what the table says; the notes below describe that intent.

- **Stage 6, switches and buttons.** A switch or push button is a contact that is closed or open, with a small closed resistance and no conduction when open. The operator's position (a held push button, a latching switch) is interactive state, like a fuse's state but set by the user, so the contract must decide what is saved in a project, how a change reaches a running simulation without a recompile, and how it is shown. A separately drawn control coil (with pins A1 and A2) uses the Stage 6 mean-square detector on AC and DC. Its linked contacts follow the existing relay event rules. Symbols follow the electrical-schematic convention.
- **Stage 8, supply rails.** The contract is
  [`docs/contracts/stage-8-supply-rails.md`](docs/contracts/stage-8-supply-rails.md)
  (issue #128, human-merged PR #136). A rail is a
  named vertical conductor, powered only by an explicitly wired existing DC
  source. Names, including L1/L2/L3/N/PE, carry no source, phase, neutral,
  numerical-reference or protective-earth behavior. The proposal settles
  exact-grid wire/pin/junction/reference attachment, unique names without
  nonlocal aliases, project v2 migration, bounded rail input/work, diagnostics
  without new numeric/state/frame slots, and transactional cabinet-style
  editing with fixed wires during rail transforms. The three-phase/PE
  continuation requires separately accepted AC/analysis architecture; DC rails
  add no multi-pole power contacts. Executable fixtures, schema, Engine,
  bridge/editor and final acceptance are tracked by #129–#135. The schema layer
  does not claim rail solving/drawing or completed Stage 8 acceptance.

- **Stages 9 and following, the AC decision.** Alternating current is calculated **in the time domain, by the existing transient engine**: sinusoidal sources with an RMS amplitude, a frequency and a phase, solved by the same fixed 1 ms public step, trapezoidal integration, deterministic internal substeps and event rules as everything else. No phasor (frequency-domain) mode is added in Stages 9 to 16; a frequency response, if wanted, is a separate analysis with its own contract in Stage 17 and does not change the fixed-step simulation. The contract of Stage 9 must settle what 1 ms means for 50 Hz (exactly 20 public steps per period) and for 60 Hz (not a whole number), how the Engine takes RMS, phase and power from time samples over a stated window, and the tolerances against the references. A three-phase source is a multi-pin Engine device (L1, L2, L3 and an optional neutral N, star or delta), not three independent sources; N is then a real conductor, while PE stays a label until Stage 13 gives it a safety meaning. Rust owns every equation and every measurement; the application carries Engine types and the interface only draws inputs and shows results.
- **Stage 10, three-phase equipment.** The [proposed contract](docs/contracts/stage-10-three-phase-equipment.md)
  defines ordered pin groups and atomic Engine-owned contact states using the
  existing frame and trace envelopes. The equipment uses time-domain coil and
  protection detectors, coupled transformer banks and a three-winding induction
  motor with an implicit rotor and shaft solve. For #387, ordinary motor
  starters use the contact model’s finite open resistance for inductive
  interruption, as specified in the Stage 10 contract. The numerical and parameter
  decisions in the proposal require owner acceptance before implementation.
- **Stage 11, drawer and double-click editing.** The contract is [`docs/contracts/stage-11-drawer-and-editing.md`](docs/contracts/stage-11-drawer-and-editing.md) (issue #182). The categories, search keywords and display names of the drawer come from the Rust catalog (no hand-kept parts list in the interface). Symbol pictures are supplied by the project owner and are placeholders until then; adding a picture changes no model. A double-click on a part opens a parameter editor that uses the same catalog metadata, units, ranges and validation as the inspector and sends the same commands, so a load such as a motor torque or a lamp can be changed live without a second code path. Renaming a part by double-click waits for the names contract of Stage 12.
- **Stage 12, cabinet drawing exports.** One static drawing page description feeds SVG, PNG, and the native vector PDF writer. On a project without sheets, automatic sizing tries A4, then A3. A size must fit the drawing at 5 mm per grid unit and keep the title block clear. If neither size fits, the user needs sheets. See [Stage 12 contract §§7.4 and 9](docs/contracts/stage-12-cabinet-documentation.md).
- **Stage 13, protection and safety.** The [proposed contract](docs/contracts/stage-13-protection-and-safety.md) (issue #196) gives PE a meaning through a device, not a name: an `earth_electrode` is a resistor to the earth node (the reference all ground markers already denote), a PE net is a net that contains one, and a rail named `PE` stays a label. Earth faults are a `leak` fault overlay (an insulation resistance from a named pin to a named exposed part, the frame, never saved), the RCD takes the sum of its pole currents through a mean-square detector, breaker trip classes B, C and D sit behind an optional parameter that leaves the Stage 10 breaker unchanged, and touch voltage is an Engine measurement of an `exposed_part` against the earth node over the Stage 9 window. No new solver, frame kind or schematic field is added, and **no installation-standard compliance is claimed**: every threshold and curve is a teaching parameter. The decisions in the proposal require owner acceptance before implementation.
- **Stage 14, additional teaching devices.** The [accepted contract](docs/contracts/stage-14-more-parts.md) defines the new parts and their verification. The Engine owns relay counters on the existing 1 ms public step, operator transitions in the existing event loop, and the new electrical models. Runtime state stays out of project files.
- **Stage 15, teaching tools.** The [contract](docs/contracts/stage-15-teaching-tools.md) was approved for implementation by the project owner for the Engine and Application, as recorded in [issue #217](https://github.com/SWOFART/open-circuit/issues/217). Probes and assignment scores belong to the Engine. The app schedules the existing 1 ms public steps for playback, pause and single step. The contract also defines a local library of schema-3 drawings and opt-in versioned grading that preserves legacy assignments.
- **Stage 16, editor improvements.** The [proposed contract](docs/contracts/stage-16-editor-improvements.md) (issue #224) keeps the simulation untouched: the selection, the clipboard, the history labels, the theme and the recovery file are editor or application state and never enter a project file, an assignment file or the Engine's input. Its one format change is an optional `mirrored` boolean on a component, additive, proposed with the schema version left at 3 (the first new field of the schematic itself, so an owner decision; an older reader refuses it through its existing unknown-field refusal); the Engine ignores it because pin positions come from the geometry the editor sends. Autosave is a native service of `crates/app` that writes one recovery file with an atomic rename and never touches the project file. The decisions in the proposal require owner acceptance before implementation.
- **Stage 18, distribution.** The [contract](docs/contracts/stage-18-distribution.md) covers per-user Windows NSIS installers from protected `v*` tags and Semantic Versioning from `Cargo.toml`. [ADR 0003](docs/adr/0003-windows-update-signing.md) permits stable releases without Authenticode. Every stable installer requires a version-bound Tauri minisign signature verified in CI and again by the updater in `crates/app` using the embedded public key. The owner publishes manually. Updates use `latest.json` on stable GitHub Releases. No web view network access, telemetry, automatic downgrade or file format change.
- **Stage 19, interface design.** The [proposed contract](docs/contracts/stage-19-interface-design.md) (issue #454) changes presentation only: the regions of the main window (native title with the project name, an in-window menu bar, an icon toolbar, docked panels, a status bar), layout tokens next to the Stage 16 colour tokens, an original icon set licensed with the project, and wording rules. The Engine, the bridge, the formats and every value shown are unchanged, and no command or shortcut is removed. The decisions require owner acceptance before implementation.
- **Stage 20, time relay functions.** The [proposed contract](docs/contracts/stage-20-time-relays.md) (issue #493) adds seven time relay parts to the two of Stage 14, using the same Engine-owned timer on the 1 ms public step and the existing event rules. It also lets separately drawn contacts follow a single-output time relay through the existing `driverCoilId`. New types, links and OCF2 state kinds are additive; the project schema version is unchanged. After review the owner decided that time relays are placed as one coil, `time_relay_coil`, with separately drawn contacts (contract section 9); the parts with built-in contacts remain only for existing drawings. The decisions in the proposal require owner acceptance before implementation.
- **Platforms.** CI keeps running on Windows, Ubuntu and macOS. Native desktop observations on macOS and Linux, and their installers, wait until the project reaches Stage 18; until then an acceptance record says honestly that only CI ran there.

### Stage 17 analyses

The [Stage 17 contract](docs/contracts/stage-17-extra-analyses.md)
defines independent, bounded jobs for DC operating-point sweeps, linear
small-signal frequency response and spectra from recorded public-step
samples. The Engine owns validation, calculations and diagnostics. The
application captures inputs, schedules jobs and carries complete outcomes
through dedicated commands. The fixed-step simulation, its frame and trace
formats, and project persistence keep their existing contracts.

The bridge (`crates/app/src/analysis.rs`, issue #237) is three JSON commands,
`start_analysis`, `read_analysis` and `cancel_analysis`, over request and
outcome DTOs that `ts-rs` generates from `crates/engine/src/analyses/transport.rs`.
Each window has at most one pending or running job, which runs on its own
thread, never on the simulation thread; only the bounded copy of a spectrum's
samples is read there. A window keeps one terminal result, a new run replaces
and invalidates the old jobs and results, requests and responses are bounded to
512 KiB of JSON, and step numbers cross as decimal strings.

### Editor features outside the stages

- **Editable part names.** The names `R1`, `K1` are today numbered by the editor and are not saved (`src/store/labels.ts`). Letting the user rename a part (for example by double-clicking it) means saving the name, so it is a change to the project format (an optional field or a new version, to be decided by a contract), with rules for duplicates and for how assignments refer to parts (they use stable IDs, not names). It is part of Stage 12 (cabinet documentation). The contract is [`docs/contracts/stage-12-cabinet-documentation.md`](docs/contracts/stage-12-cabinet-documentation.md) (issue #188): names are saved as designators in schema version 3, with identification letters from the owner's table carried by the Rust catalog.

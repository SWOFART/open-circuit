# Contract: showing which wires are energized

Issue: SWOFART/open-circuit#379. Status: proposed with the implementation. This contract adds one result quantity to the Engine's result layout (a public contract, so `ARCHITECTURE.md` section 7 is updated in the same change) and a drawing rule in the editor. The interface only draws what the Engine reports.

## 1. What the student sees

While a simulation runs, a wire whose net is energized is drawn in the state colour and thicker; every other wire keeps the normal colour and width. The colour follows the run: when a contact closes, the wires behind it light as the RMS rises; when it opens, groups disconnected from all sources clear immediately. When no run is on screen (stopped, failed, or not started) every wire is drawn normally. A preference (`Show energized wires`, on by default) turns the whole display off. Selection and warning colours (selected wire, a detached marker, a flagged rail) win over the state colour, so a selected wire stays recognizable.

The look never rests on colour alone: an energized wire is also drawn 1.75 times thicker (3.5 px against 2 px on screen). The colour is a second cue. Because the thickness is the primary cue, the display works for colour-blind students and in both themes.

## 2. The Engine result: a potential per wire

Before this change the OCF2 frame carried only per-component voltage and current slots, so the interface could not know a potential against an island reference. The frame record is unchanged (OCF2, the 8-byte `f64` numeric payload, the 32-byte state records). The change is one new slot per wire in the **result layout**, which defines the numeric payload:

| Field | Value |
|---|---|
| `key` | `<wireId>/potential` |
| `componentId` | the wire's UUID (the layout slot's owner may be a wire; the field name is historic) |
| `quantity` | new `rmsPotential` (the `ResultQuantity` enum gains one variant) |
| `unit` | `volt` |
| `signConvention` | `unsigned` (a magnitude, always at least 0) |
| `offset` | after every component slot; wire slots are ordered by canonical wire UUID string, like components |

A schematic with `w` wires has `w` more slots, so `valueCount` grows by `w`. `layoutVersion` stays 1: it names the version of the layout of a run, and every compile builds a fresh layout, so a reader always takes the layout of the active run. The frame limit `valueCount <= 65 536` is unchanged, but the wire slots count against it: the Engine refuses to build a layout with more than 65 536 slots (`InvalidGeometry`, no references) at compile, instead of failing at the first frame. A drawing with tens of thousands of wires is the only way to reach it. The numeric values are finite and non-negative; the existing finiteness check applies.

The value is the smoothed RMS voltage between the wire net and its display reference. The Engine uses an explicit ground marker in the same solved domain when present, then the common star-source neutral of the connected group. If there is no unique neutral, it uses the minus terminal of a DC source in the group (of sources in series, the one that is not another source's plus; where that leaves a choice, the lowest node), never a terminal of an AC source, so that the minus side of a battery is dark and the plus side lit. A group with neither uses the local numerical reference of the solved domain. All wires of one net report the same value. Groups with no path to a source report 0 V. Open contacts interrupt this path even when the solver models leakage across them. A coil is no path of supply, whatever its model (control coil, relay, contactor, on-delay and off-delay relay): the wires beyond a coil that have no other route to a source are not energized. Two coils in series follow the same rule: the wire between them, and the wire beyond the second coil, report 0 V unless something else connects them to a source (the coils draw current only through the circuit they are in; the display does not read a voltage across a coil as supply). When a button opens the circuit of a coil that still carries current, the coil drives a flyback voltage (kilovolts for microseconds) through the leakage of the open contacts, and the smoothed mean square would light those wires for about 150 ms as if they were supplied (issue 445); while the coil is held they are reached through the closed contacts and are energized as before. Protective frame leakage also cannot supply a group.

A wire is a single continuous conductor (`netlist.rs`: every route is one conductor), so a wire belongs to exactly one net. The Engine already derives the nets from the persisted geometry (wires, junctions, pins, markers). The editor therefore does **not** map a wire to a net itself: the Engine reports the potential of each wire by the wire's own stable ID, which is the ID of the wire in the schematic that the editor draws. `src/editor/connectivity.ts` stays the editor's tool for drawing rules and is not used for this display, so the two derivations cannot disagree. A wire that is drawn but missing from the layout (a drawing edited after the run began) is drawn normally; the revision check of the frame already stops a frame of an older document from being applied.

The wire slots come **after** every component slot, so no existing offset moves. They exist for the wires a drawing has: a circuit drawn with rails or with shared pin points has fewer wire slots than the same circuit drawn with explicit wires, and the Stage 8 rule that rails add no slot, state, or signal still holds, because a rail adds none. Tests that compare two drawings of one circuit compare the component slots that precede the wire slots.

The wire potentials are an input of the drawing only. The Results panel and the oscilloscope list the component slots and leave the wire slots out (`readableSlots` in `src/store/resultSlots.ts`); the scope plots the instantaneous component slots, never the smoothed wire value.

## 3. Alternating voltage: a smoothed RMS

"Energized" for AC means the **RMS** of the potential, not the instantaneous value. An instantaneous potential of a 230 V, 50 Hz wire crosses zero 100 times a second, so a threshold on it would make the wire flicker between states. An RMS is steady for a sine and equals the magnitude for DC.

The Engine keeps, for each net, an exponentially weighted mean square `m` of the potential `v` and reports `sqrt(m)`:

```text
w = 1 - exp(-dt / tau)        tau = 0.01 s (WIRE_POTENTIAL_TIME_CONSTANT_SECONDS)
m = m_previous + w * (v*v - m_previous)
```

`dt` is the internal substep (`SolveMode::Transient::step_seconds`); `m_previous` is the value of the accepted previous substep, kept in the solver memory, so a solve that is repeated at the same time (an event re-solve) does not accumulate twice. At compile (operating point and initial state) `m = v*v`, so a DC circuit and an initial state are exact from the first frame. Rationale for `tau = 10 ms`: the ripple of `v*v` at twice the line frequency is attenuated by `1 / sqrt(1 + (2*pi*2f*tau)^2)`, which is 0.157 at 50 Hz: the mean square ripples by about 16 % and the RMS by about 8 %, far from a threshold crossing for any circuit that is meant to be energized; and a 230 V RMS reading falls below 0.5 V in about 0.12 s after the input voltage drops to zero. A group disconnected from every source clears without waiting for the filter. The smoothing is documented as a display aid; the traces of the oscilloscope still use the instantaneous voltage and current slots of the components.

## 4. The threshold

A wire is energized when `rmsPotential > 0.5 V` (`ENERGIZED_POTENTIAL_VOLTS` in the editor). Rationale: the Engine's numerical noise on a potential is below 1 µV (`NEWTON_VNTOL`), so even a small threshold cleans it; 0.5 V is below the lowest supply a teaching circuit uses (a 1.2 V cell) and below a silicon diode drop, so a branch that conducts is always above it, and above the residual of a contact or a wire resistance (millivolts). The threshold is a presentation constant, not a physical limit, and is not shown as a measurement. The comparison is strict, so exactly 0.5 V is not energized.

A wire on the display reference reports 0 V. A branch tied only to the star neutral stays dark when it is at neutral potential. A floating group cut off from all sources clears immediately.

## 5. Theme tokens and contrast

One token is added to the Stage 16 palette (`src/theme/tokens.ts`), `canvas-wire-energized`: a rose red in both themes, `#fb7185` in dark and `#be123c` in light, kept apart from the warning red `canvas-detached` (`#f87171` and `#b91c1c`) and from the amber selection. The Stage 16 contrast tests (`src/theme/tokens.test.ts`) gain two checks: `canvas-wire-energized` against `canvas-background` is at least 3:1 (the graphic ratio of Stage 16 section 8) in both themes; it differs from `canvas-wire`, `canvas-selected`, and `canvas-detached` (selection stays distinct). The colour is paired with the thickness, so the 3:1 colour contrast and the thickness each carry the meaning alone.

A second token, `canvas-flagged` (violet, `#c084fc` in dark and `#7e22ce` in light), is the colour of a drawing object that a diagnostic names (a motor with the warning that an exposed part has no protective earth). Before it, such parts took `canvas-detached`, a red so close to the energized rose that a flagged motor or coil looked energized (issue #410). The colours now each mean one thing: rose red and thick, a wire that carries voltage; violet, a part a diagnostic names; amber, the selection; red (`canvas-detached`), a marker with no pin or wire. `shapeColor` (`src/editor/shapeColor.ts`) holds the order, and the Stage 16 contrast tests also check `canvas-flagged` against the background (3:1) and against the other four.

Two rules keep the violet honest (issue 443). A diagnostic that only picks a pin as the circuit's reference, `NoGroundReference`, does not mark that part (it stays in the diagnostics list), because the pin is the one with the lowest id, not a faulty one (`src/editor/flaggedObjects.ts`). And a refused click for a stale revision or run does not replace the diagnostics on screen, so a part whose warning still holds does not lose its mark while clicks are being refused.

## 6. Boundaries

- The Engine owns the potential, the smoothing, and the layout slot. It does not know about colours.
- The Application only moves the frame. The bridge, the frame codec, and the golden frame are unchanged apart from the extra numeric slots; `tests/golden/stage-1-frame.json` is unaffected because it has no wires.
- The interface chooses the colour and the width, applies the threshold, and holds the preference. It never derives a potential and never infers a state from a missing frame. The preference is stored in the web view's local storage like the theme and the symbol standard; it is not part of a project, an assignment, the Engine, or the history.
- No new IPC command, no new frame kind, and no new device state.

## 7. Acceptance and tests

- Engine: the layout has one `rmsPotential` slot per wire with the unit above; the divider and start-stop fixtures give the expected potentials (supply potential on the live wires, 0 V on the return); an open contact leaves the branch behind it at the reference; a DC step is exact in the first frame; a 50 Hz sine reports its RMS within 10 %; a repeated same-time solve does not change the smoothed value.
- Editor: the scene marks the polylines of energized wires; the drawing uses the state colour and width; selection overrides; the display is off for no run, and off when the preference is off.
- Theme: the token checks in section 5.
- Example: starting `crates/app/examples/linked-start-stop.ocircuit` with the contactor picked lights the branch behind the contact; before pressing Start it is not lit.

# Three-terminal induction motor with a separate PE

**Issue:** [#371](https://github.com/SWOFART/open-circuit/issues/371).
**Status:** Approved by the project owner on 2026-11-30 (the terminals T1, T2, T3 and a
separate PE, as in the owner's reference). This document amends the motor notes of
[Stage 10](stage-10-three-phase-equipment.md) section 4, the exposed part of
[Stage 13](stage-13-protection-and-safety.md) section 7 and the
[distributed supply contract](distributed-supply-and-controls.md); it does not change
them where it says nothing.

The schematics of the course draw a motor as a circle with the letter M above `3~`,
three supply leads that end in small open circles named T1, T2 and T3, and the protective
earth leaving the frame on its own. The star or delta connection is inside the machine
and is not drawn. The six-terminal motor `induction_motor_three_phase` stays exactly as it
is (same type id, pins, parameters, results, model and drawing), as the part for the
star-delta starter and for lessons about the terminal board.

## 1. The part

| | |
|---|---|
| Type id | `induction_motor_three_terminal` (new; `ComponentTypeId::InductionMotorThreeTerminal`) |
| Category, designator | motors and loads, `M` (as the six-terminal motor) |
| Pins | `t1`, `t2`, `t3` (supply) and `pe` (the frame), in this order |
| Drawing | IEC 60617 and GOST ESKD, the same pin points in both (section 6) |

There is no `u1..w2` pin, no star-point pin and no N pin. The part is placed, moved,
rotated and mirrored like any other part; its geometry envelope holds exactly the four
pins above (the Engine refuses any other set, as for every type).

### 1.1 Parameters

The nine machine parameters of the six-terminal motor with the same keys, units, ranges
and defaults (`statorResistance`, `rotorResistance`, `statorLeakage`, `rotorLeakage`,
`magnetizing`, `polePairs`, `inertia`, `friction`, `loadTorque`), and three more:

| Key (schematic field) | Meaning | Range, default |
|---|---|---|
| `windingConnection` (`windingConnection`) | the connection made **inside** the machine: `0` star, `1` delta | domain `zero_or_one`, default `0` |
| `frequencyHz` | the window of the touch voltage measurement, as for the exposed part | 1 to 400 Hz, 50 Hz |
| `touchVoltageLimitVolts` | the hazard limit of the frame, as for the exposed part | 1 to 1,000 V, 50 V |

`windingConnection` is a **compile-only** input (it changes the circuit). `loadTorque`,
`frequencyHz` and `touchVoltageLimitVolts` are live edits, as for the six-terminal motor
and the exposed part; every other parameter goes through a compile.

## 2. The machine and the connection inside it

The part is the same three-winding squirrel-cage machine as the six-terminal motor
(Stage 10 section 4, one implementation, nothing duplicated). The windings are `u`, `v`,
`w`; the supply terminals are the lines `t1`, `t2`, `t3`. The Engine makes the connection
that the six-terminal motor's user would wire outside, in the standard way
(u1 = T1, v1 = T2, w1 = T3):

- **Star** (`0`): the three windings are `u = (t1, S)`, `v = (t2, S)`, `w = (t3, S)`, where
  `S` is an **internal node**, the star point (u2 = v2 = w2).
- **Delta** (`1`): `u = (t1, t2)`, `v = (t2, t3)`, `w = (t3, t1)`, with no extra node
  (u2 joined to v1, v2 to w1, w2 to u1; the line `t1` is also w2 and so on).

The internal node `S` is an Engine node of the electrical island of the motor, allocated
when the netlist is derived, one for each star motor and none for a delta motor. It has
no pin position, appears in no geometry envelope, no wire or marker can reach it and no
diagnostic names it. It carries no new device: the existing machine already tolerates a
star point that only the three windings touch (its zero-sequence branch is a finite
impedance, which is what the six-terminal motor wired as a star relies on). Its voltage
is not an output.

The positive phase sequence T1, T2, T3 gives positive speed, as L1, L2, L3 on u, v, w do
for the six-terminal motor; swapping two supply lines reverses the motor.

**Results.** The layout of the six-terminal motor (`u/voltage`, `u/current`, `v/...`,
`w/...`, `angular_velocity`, `electromagnetic_torque`, in this order) followed by the
frame's `touch_voltage_rms`, `touch_voltage_peak`, `hazard` and one `valid` (section 3),
placed as the exposed part places them. The winding voltages and currents are those **of
the windings** (star: line to star point; delta: line to line), whatever the connection;
a line current is read with an ammeter or a probe on the supply lead. The rotation
marker and the Stage 7 speed and torque conventions are those of the six-terminal motor.

## 3. PE and the Stage 13 protection model

The `pe` pin is **the frame of the motor, an exposed conductive part**. The motor does
not need an `exposed_part` placed beside it: the pin itself plays the part of the
exposed part's `ep` pin (Stage 13 section 7), with the same rules and numbers.

- **A fixed 1 GΩ resistor** joins the `pe` net to the reference of the motor's island,
  in every state. So a motor with `pe` unconnected is a defined circuit, **runs normally**
  and reports a frame voltage; it is never a floating node.
- **Bonding.** Bonding the frame to PE is drawing a wire from `pe` to a PE net (a net
  that contains an `earth_electrode`), as for every exposed part. A bonded frame holds
  the voltage of the PE conductor, so with a fault current through the earth electrode
  the touch voltage is small (`Re·I`); a frame with PE missing floats to the voltage
  that a leakage gives it, within the 1 GΩ of the leaking resistance, so the fault shows.
- **Touch voltage.** The Engine reads the RMS and peak of the `pe` voltage against the
  earth node over one period of `frequencyHz`, and the hazard flag against
  `touchVoltageLimitVolts`, exactly as for the exposed part (Stage 13 sections 7.2 and
  7.3): not valid until the first full window, and not valid when the island is not joined
  to the earth node. The slots are those of the exposed part, after the machine's slots.
- **Diagnostics.** `NoEarthPath` and `ExposedPartNotBonded` (Stage 13 section 8) apply to
  the `pe` pin of every motor of this type, with the motor as the reference of the
  diagnostic: a motor whose frame is not bonded to a PE net warns. They stay warnings and
  never stop a run. The editor tells the student in its messages that PE is missing, not
  that the motor is wrong.
- **Faults.** The `leak` fault is **not** extended to this part in this change: its
  `pinId` list does not include `induction_motor_three_terminal`, and its frame is
  still an `exposed_part`. A student who wants an insulation fault onto this motor's
  frame wires an exposed part to the `pe` pin (that net is then the frame); the
  physics is the same. Allowing the motor itself as a frame is deferred.
- The PE of a motor is **not** a rail named `PE` and not N: nothing bonds it silently.

## 4. File format and catalog

- **Project.** A new tagged component `inductionMotorThreeTerminal` with
  `id`, `position`, `rotationDeg`, optional `mirrored` and `parameters` (the twelve
  parameters above, `deny_unknown_fields`, camel case). The schema version stays **4**:
  the change is additive, no existing project changes meaning, no migration is needed,
  and a reader older than this change refuses a file with the new part through its
  existing unknown-variant refusal, as it did for every earlier new type.
- **Catalog.** One new entry with the parameter definitions of section 1.1, the pins of
  section 1 (the `pe` pin is a catalog pin) and the messages `component.induction_motor_three_terminal.*`
  (name, keywords). The six-terminal entry is unchanged. The new type is appended after
  the existing ones in the catalog order.
- **Generated types.** `src/generated/` is regenerated; the contract tests that check a
  symbol for every type with the same pin ids and count cover the new type.
- **The result layout** of section 2 is a new layout of a new type; no existing layout,
  frame kind or magic changes.

## 5. Assignments

The part is **not offered in assignments in this change**: it is in neither the build
allow-list nor the fault-finding allow-list of the starting circuit, the reference or
`allowedComponentTypes`, so an assignment file that uses it is refused as one with any
unsupported type, and no fault (including `leak`) can target it. Existing assignments and
their grading keep their meaning. Opening the part to fault-finding tasks needs the
frame decision of section 3 (the motor as a leak frame) and is deferred with it.

## 6. Symbol and editor

- **Drawing, IEC 60617 (original geometry, never copied):** a circle with the letter `M`
  above `3~` inside it (the text primitive), the three supply leads leaving the top of
  the circle, each ending in a small open circle (the terminal marker) with the name
  `T1`, `T2`, `T3` beside it, and a short lead from the lower right of the circle ending
  in a small open circle named `PE`. Labels go to the left of vertical parts, as for the
  other symbols. **GOST ESKD:** IEC first, GOST later: in this change the GOST set uses the
  same drawing through its registry fallback (the pin points are identical, so switching
  notation joins the same wires), and a GOST drawing of its own is a follow-up.
- **Editor.** The part is offered by the parts drawer from the catalog's motors and loads
  category, placed with the usual tools and edited in the Inspector from the catalog; the
  Inspector offers `windingConnection` as a choice between star and delta. The interface
  adds no physics: the connection, the node and the frame are the Engine's.

The three-terminal motor uses the same coast-down model and device-panel stopped
threshold as the [six-terminal motor](stage-10-three-phase-equipment.md).

## 7. Delivery and acceptance

1. This contract, and a pointer from `ARCHITECTURE.md`, come before the Engine change.
2. **Engine.** The type, the parameters, the internal node and the frame, with:
   - a star motor and a delta motor against the six-terminal motor wired as star and as
     delta from the same supply and parameters: the winding currents, speed and torque
     equal at every compared step within the six-terminal motor's own tolerances
     (Stage 10 section 11: 2 % current, `max(0.05 N·m, 3 %)` torque,
     `max(0.5 rad/s, 2 %)` speed), and in practice to rounding, since it is the same device;
   - the star motor on line voltage `U` draws the line current of the delta motor on
     `U/√3`, and the delta motor on `U` draws `√3` times the line current of the star
     motor on `U` in the steady state, from the analytical ratio;
   - `pe` unconnected: the motor runs as without it and the frame voltage is read;
   - `pe` bonded to an electrode with a leakage from a line (through an `exposed_part`
     wired to `pe` and a `leak`) gives the touch voltage `Re·I`, and without the bond the
     frame floats to the voltage of the leaking pin, both within the Stage 13 fixture
     tolerances;
   - the diagnostics of section 3, no extra node in a delta motor, no change in the
     six-terminal motor's solution (an existing motor test and a golden check).
3. **Bridge and types.** `node scripts/generate-types.mjs` and `check-types.mjs` are clean.
4. **Catalog, symbols (IEC and GOST), editor placement and a bundled example** with the
   symbol contract tests.
5. **Example** (`direct-on-line-start`). A bundled direct-on-line start in the owner's second
   reference: the lines L1, L2, L3 of the separate supply terminals, three fuses, the
   three-pole contactor Q1 with its coil and dashed link, the motor M with its three supply
   terminals and PE bonded to an earth electrode; a switch closes the coil between L1 and N,
   N being the earthed point of the supply. A known-answer check closes the switch and
   expects the contactor picked and the motor accelerating. A start and stop circuit with a
   seal-in contact is a follow-up.
6. A native observation is recorded in the acceptance record of the issue.

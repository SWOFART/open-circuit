# Stage 20 proposed contract: time relay functions

Status: **proposed** for [#493](https://github.com/SWOFART/open-circuit/issues/493), part of [#492](https://github.com/SWOFART/open-circuit/issues/492). It needs review by both workstreams and acceptance by the project owner before any implementation. It extends the time relays of [Stage 14](stage-14-more-parts.md#time-relays-208); the shared conventions of that contract apply unless this document says otherwise.

**Revision (2027-01-01, decided by the project owner):** time relays are placed as one coil with contacts drawn separately. [Section 9](#9-time-relay-coil) replaces the parts with built-in contacts in the editor.

## 1. Scope

Stage 14 delivered `relay_on_delay` and `relay_off_delay`. Stage 20 adds seven parts and lets separately drawn contacts follow a time relay. These are teaching models: no standard compliance is claimed.

| Type | Function | Issue |
| --- | --- | --- |
| `relay_pulse_on` | One pulse when the coil is energized | [#495](https://github.com/SWOFART/open-circuit/issues/495) |
| `relay_pulse_off` | One pulse when the coil is de-energized | [#495](https://github.com/SWOFART/open-circuit/issues/495) |
| `relay_on_off_delay` | Separate on-delay and off-delay | [#495](https://github.com/SWOFART/open-circuit/issues/495) |
| `relay_flasher` | Cyclic on and off while energized | [#496](https://github.com/SWOFART/open-circuit/issues/496) |
| `relay_star_delta` | Star contact, pause, delta contact | [#497](https://github.com/SWOFART/open-circuit/issues/497) |
| `relay_control_off_delay` | Supplied relay, off-delay started by B1 | [#498](https://github.com/SWOFART/open-circuit/issues/498) |
| `relay_control_pulse` | Supplied relay, one pulse started by B1 | [#498](https://github.com/SWOFART/open-circuit/issues/498) |

Each function is its own catalog part, as the Stage 14 relays are. Each has the category `Switching`, the designator letter `K`, its own drawer entry and its own symbol.

## 2. Coil, clock and event order

The coil (`a1`, `a2`) is the Stage 14 resistive DC coil with the same detector: energized at or above `pickupCurrentAmps`, released at or below `dropoutCurrentAmps`, unchanged between them.

Time is counted in public steps of 1 ms. A duration of `t` seconds is `N = ceil(t / 0.001)` steps with the Stage 14 conversion that keeps exact millisecond inputs exact. A phase that starts at step `k` ends at step `k + N`. At every endpoint the Engine samples the detectors first and completes a due phase second, so an input change at the deadline wins over the deadline. This applies to a change present in the sampled solution: all timers are sampled against the same solution, so a change that another timer makes on the same step is seen only after this timer's deadline has been completed. A cyclic phase starts at the step where the previous one ended, so periods do not drift. Substeps and zero-time settles add no time.

Output changes settle in the existing bounded event loop with the existing backward Euler and `EventChatter` rules. The timer on its own changes each output at most once per public step: every non-zero duration ends on a later step than it started, and a zero delay only follows a new input edge.

That does not cover feedback through the circuit, where a contact driven by a relay feeds that relay's own coil or control input. Stage 20 changes no event rule: the existing loop applies section 4 again at the same step after each output change, and stops with `EventChatter` only when the discrete state repeats within that step or the existing bound is reached. A duration in the path lets the run continue, with the output possibly reversing twice within one step. For a relay's own NC contact in series with the named input:

| Function and settings | Input | Result |
| --- | --- | --- |
| `relay_pulse_on` | coil | `EventChatter` |
| `relay_pulse_off` | coil | stays at rest: there is no releasing edge |
| `relay_on_off_delay`, at least one delay above zero | coil | runs, repeating with a period of the sum of both delays |
| `relay_on_off_delay`, both delays zero | coil | `EventChatter` |
| `relay_flasher`, `startWithPulse` 1 | coil | `EventChatter` |
| `relay_flasher`, `startWithPulse` 0 | coil | runs, repeating every `offSeconds` |
| `relay_control_off_delay` | coil (supply), `b1` energized | `EventChatter` |
| `relay_control_pulse` | coil (supply), `b1` energized | `EventChatter` |
| `relay_control_off_delay`, delay above zero | `b1` | runs, repeating every `delaySeconds` |
| `relay_control_off_delay`, zero delay | `b1` | `EventChatter` |
| `relay_control_pulse` | `b1` | runs, repeating every `pulseSeconds` |

A zero delay is allowed only for `onDelaySeconds`, `offDelaySeconds` and the `delaySeconds` of `relay_control_off_delay`. The output then changes on the step of the edge that would start the delay, including step zero: with a zero on-delay it closes when the coil is energized, and with a zero off-delay it opens when the coil or control signal is released. Every other duration has a minimum of one step or more.

At compile every detector starts released and the operating point is settled at step zero. A coil that is already energized there is an energizing edge at step zero. There is no de-energizing edge at step zero. Reset clears all timer history and repeats compile. All parameters are compile-only.

## 3. Parameters

All relays have `coilResistanceOhms` 240 [1, 1e6], `pickupCurrentAmps` 0.08 [1e-6, 100], `dropoutCurrentAmps` 0.04 [0, pickup exclusive] and `closedResistanceOhms` 0.01 [1e-6, 100]. Defaults are followed by inclusive ranges.

| Type | Additional parameters |
| --- | --- |
| `relay_pulse_on`, `relay_pulse_off` | `pulseSeconds` 0.1 [0.001, 3600] |
| `relay_on_off_delay` | `onDelaySeconds` 0.1 [0, 3600], `offDelaySeconds` 0.1 [0, 3600] |
| `relay_flasher` | `onSeconds` 0.5 [0.01, 3600], `offSeconds` 0.5 [0.01, 3600], `startWithPulse` integer 0 or 1, default 1 |
| `relay_star_delta` | `starSeconds` 0.1 [0.001, 3600], `changeoverSeconds` 0.05 [0.001, 10] |
| `relay_control_off_delay` | `delaySeconds` 0.1 [0, 3600], control input parameters |
| `relay_control_pulse` | `pulseSeconds` 0.1 [0.001, 3600], control input parameters |

The control input parameters are `controlResistanceOhms` 2400 [1, 1e7], `controlPickupCurrentAmps` 0.008 [1e-6, 100] and `controlDropoutCurrentAmps` 0.004 [0, control pickup exclusive].

The flasher minimum of 0.01 s keeps a period visible on the 1 ms step and ensures that the flasher timer alone never starts and ends a phase on one step, so it cannot cause `EventChatter` by itself (circuit feedback is described in section 2). A symmetric flasher has equal `onSeconds` and `offSeconds`. The star-delta minimum of one step for the changeover guarantees that star and delta never close on the same step.

## 4. Behaviour

In the diagrams `#` is energized or closed, `.` is released or open.

### 4.1 `relay_pulse_on`

```text
coil    ..##########....###.....
output  ..####..........###.....   (pulse = 4)
```

An energizing edge closes the output for `pulseSeconds`. A release ends the pulse at once. A new pulse needs a release and a new energizing edge.

### 4.2 `relay_pulse_off`

```text
coil    ..####..........##..#...
output  ......####........##.###   (pulse = 4)
```

A releasing edge closes the output for `pulseSeconds`. An energizing edge ends the pulse at once. As with `relay_off_delay`, the model needs no auxiliary supply to time after the coil is released; a real device usually does.

### 4.3 `relay_on_off_delay`

```text
coil    ..########......##......
output  .....##########.........   (on = 3, off = 5)
```

While the output is open, an energizing edge starts the on-delay and a release cancels it. While the output is closed, a releasing edge starts the off-delay and an energizing edge cancels it.

### 4.4 `relay_flasher`

```text
coil                     ..###########....
output, startWithPulse=1 ..###..###..#....   (on = 3, off = 2)
output, startWithPulse=0 ....###..###.....
```

An energizing edge starts the first phase: closed if `startWithPulse` is 1, open if 0. Phases then alternate. A release opens the output at once and discards the cycle.

### 4.5 `relay_star_delta`

```text
coil   ..############....
star   ..#####...........   (star = 5, changeover = 2)
delta  .........#####....
```

An energizing edge closes `star` at once. After `starSeconds` `star` opens. After `changeoverSeconds` `delta` closes and stays closed while energized. A release opens both at once and restarts the sequence. A release during the pause cancels delta.

The two contacts are make contacts for switching contactor coils. The relay does not replace the power-circuit interlock.

### 4.6 `relay_control_off_delay`

The coil on `a1`, `a2` is the supply. The control input is a second resistive branch from `b1` (positive) to `a2`, with its own detector. The **control signal** is true only while both the supply and the control input are energized. So a relay supplied while `b1` is already energized sees a control edge on that step.

```text
supply  .################..
b1      ...###....###...###
output  ...######.#######..   (delay = 3)
```

The output closes at once when the control signal becomes true. When the signal becomes false with the supply present, the output opens after `delaySeconds`; a new control signal cancels that. A loss of supply opens the output at once and clears the timer.

### 4.7 `relay_control_pulse`

```text
supply  .###############..
b1      ...#....######.#..
output  ...####.####...#..   (pulse = 4)
```

A rising edge of the control signal closes the output for `pulseSeconds`. The pulse does not end when `b1` is released. A pulse started at step `k` lasts for steps `k` to `k + N - 1`; rising edges on those steps are ignored. A rising edge sampled at step `k + N` starts a new pulse on that step, so the output stays closed without a change. A loss of supply opens the output at once.

## 5. Pins, results and state

Coordinates are local grid units, as in Stage 14.

| Types | Pins | Branch results, in order |
| --- | --- | --- |
| Pulse, on/off delay, flasher | The Stage 14 relay layout: `a1`, `a2`, `no1`, `no2`, `nc1`, `nc2` | `coil`, `no`, `nc` |
| `relay_star_delta` | `a1=(-3,-2)`, `a2=(3,-2)`, `star1=(-3,0)`, `star2=(3,0)`, `delta1=(-3,2)`, `delta2=(3,2)` | `coil`, `star`, `delta` |
| Control relays | The Stage 14 relay layout and `b1=(-3,-1)` | `coil`, `control`, `no`, `nc` |

Keys follow the Stage 14 relays (`coilVoltageVolts`, `coilCurrentAmps` and so on), followed by `timerElapsedSeconds`: the elapsed whole-step time of the running phase, zero when none runs. `timing` is true exactly while a phase runs: during a pulse (`relay_pulse_on`, `relay_pulse_off`, `relay_control_pulse`), during a pending delay (`relay_on_off_delay`, `relay_control_off_delay`), in every phase while the flasher is energized, and during the star time and the changeover pause (not after delta closes). A zero delay never runs a phase.

New `DeviceState` records, added to OCF2 without changing its magic or record width. All carry `componentId` and the optional `lastTransitionTimeSeconds` (flag bit 0) of the latest output change.

| OCF2 kind | JSON kind | Value bits 0, 1, 2, 3 |
| --- | --- | --- |
| 22 | `relayPulseOn` | `energized`, `outputOn`, `timing` |
| 23 | `relayPulseOff` | `energized`, `outputOn`, `timing` |
| 24 | `relayOnOffDelay` | `energized`, `outputOn`, `timing` |
| 25 | `relayFlasher` | `energized`, `outputOn`, `timing` |
| 26 | `relayStarDelta` | `energized`, `starOn`, `timing`, `deltaOn` |
| 27 | `relayControlOffDelay` | `energized`, `outputOn`, `timing`, `controlOn` |
| 28 | `relayControlPulse` | `energized`, `outputOn`, `timing`, `controlOn` |

`energized` is the coil or supply detector and `controlOn` the control input detector. The event loop's discrete state vector includes every one of these bits except `timing`, so that repeated states are detected. Both decoders reject reserved bits and, for kind 26, `starOn` together with `deltaOn`.

## 6. Separately drawn timed contacts

`drivenContactNo`, `drivenContactNc` and `drivenContactChangeover` may name a time relay in `driverCoilId`, including the two Stage 14 relays. The contact follows that relay's `outputOn` and changes in the same atomic event as its built-in contacts, which remain.

This amends [Coils and contacts](distributed-supply-and-controls.md#coils-and-contacts), where a driver must be a `control_coil` and combined parts cannot drive contacts: a time relay of the list above becomes a valid driver. The other rules for linking, unlinking on deletion, pasting and designators apply to it as to a coil. A linked contact has the finite open resistance of a coil-linked contact, while the relay's built-in contacts stay ideal when open. It reports `picked` while `outputOn` is true and `released` otherwise, with the time of the relay's latest output change. A linked contact displays the relay's designator and is drawn with a timed-contact mark that follows its driver; a flasher has no such mark and its contact is drawn plain. The marks and the symbols of the new parts, with their references, are settled in [#500](https://github.com/SWOFART/open-circuit/issues/500).

`relay_star_delta` cannot drive a separate contact: it has two outputs and the contact has no field to choose one. Adding that is deferred.

## 7. Files, faults and limits

Project files store parameters, geometry and the driver link only. The new types and the new use of `driverCoilId` are additive, so the schema version stays 4. Existing projects open and run unchanged; an older application refuses a project that uses a new type or link through its existing validation.

Fault, probe and assignment treatment of each new part matches `relay_on_delay`. No new diagnostic is added.

Deferred (section 9 has since added the selectable function and separately drawn star-delta contacts): B1 variants of on-delay and trailing-edge pulse, a changeover contact built into a time relay, live editing of durations, AC coils of the parts with built-in contacts, AC control inputs, real-time clock timers, counters, coil inductance, and manufacturer models.

## 8. Verification

Fixtures ([#494](https://github.com/SWOFART/open-circuit/issues/494)) come from a script independent of the Engine and state the public step of every output change. Tolerances and exact-match rules are those of Stage 14. For every function they cover:

- the diagrams of section 4, step for step;
- an input change one step before and exactly at each deadline, including a B1 rising edge at the end of a `relay_control_pulse` pulse;
- every row of the own-contact feedback table in section 2;
- a restart after cancellation, and reset;
- an input already energized at compile;
- durations of 3 ms and 3.5 ms where the range allows, and 0 ms where allowed;
- equality between batched and single-step advances.

Also required: at least 100 flasher periods without drift; star and delta never closed together on any public step; loss of supply in each control function; a separately drawn contact of each kind driven by a time relay; round trips of each state kind through Rust and TypeScript with malformed records rejected; unchanged Stage 14 fixtures.

## 9. Time relay coil

The owner reviewed the parts of sections 1 to 8 in the editor and decided that a time relay must look and work like the control coil: a small coil that switches separately drawn contacts, which the user combines with switches and contactors.

- One part, `time_relay_coil`, with pins `a1`, `a2` and designator prefix `K`. It has no contacts of its own.
- Its parameters are the coil resistance, pickup and dropout currents, `function`, `timeSeconds`, `secondTimeSeconds` and `startWithPulse`. Times are 0.001 s to 3600 s.
- `function` is 1 on-delay, 2 off-delay, 3 on- and off-delay, 4 pulse on energizing, 5 pulse on release, 6 flasher, 7 star-delta. Each behaves as the matching diagram of section 4 (functions 1 and 2 as the Stage 14 relays).
- `timeSeconds` is the delay, pulse, closed phase or star time. `secondTimeSeconds` is the off-delay of function 3, the open phase of function 6 and the changeover pause of function 7; the other functions ignore it. `startWithPulse` applies to function 6.
- A driven contact follows the output through `driverCoilId`, as in section 6. Under function 7 it follows the star output, or the delta output when it stores `driverOutput: "delta"`. The field is ignored for every other driver.
- The coil reports the state kind of its function, so no OCF2 kind is added. Its results are the coil voltage, coil current and elapsed time.
- The project schema version is unchanged. The new type and the optional contact field are additive.

The nine relay types with built-in contacts (the two of Stage 14 and the seven above) still load, run and can be edited, so existing drawings and examples keep working. The parts drawer and its search no longer offer them. The control input functions of sections 4.6 and 4.7 need a third pin and are not functions of the coil; a bistable (toggle) impulse relay is left for later.

Verification of this section: editor-drawn circuits run against the Engine for the flasher, pulse and star-delta contacts, and the delay and release functions are checked against the Engine on the pulse circuit. Live parameter edits are refused, as for the other time relays, and an open assignment refuses the part.

The coil works on DC and AC, like the control coil (stage-6-control-circuits.md section 3.3): pickup and dropout compare the smoothed mean square of the coil current, with the same 5 ms time constant, so a zero crossing does not restart a delay. A release on DC is therefore noticed a few tens of milliseconds late. The coil defaults are those of the control coil: 100 ohm, pickup 40 mA, dropout 20 mA. A drawing keeps the values saved in it.

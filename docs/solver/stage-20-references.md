# Stage 20 time relay reference fixtures

The [Stage 20 contract](../contracts/stage-20-time-relays.md) defines the
behaviour. The 94 cases in
[time-relays.json](../../tests/golden/stage-20/time-relays.json) give the
expected public step of every output change for the seven new time relay
functions.

[The generator](../../scripts/stage20-references.mjs) is a second
implementation of the contract. It reads nothing from the Engine. It also
checks itself against the contract: the section 4 diagrams step for step, the
periods and `EventChatter` results of the section 2 feedback table, and 100
flasher periods without drift.

    node scripts/stage20-references.mjs --write
    node scripts/stage20-references.mjs --check

## Format

Each case has a relay `type`, its duration `settings` and one or more
`segments`. A segment is one run from compile to `lastStep`, the last public
step of 1 ms. A second segment is the run after a reset.

- `inputs.coil` is the coil, or the supply of a control relay, and `inputs.b1`
  is the control input. Each is a list of `[step, energized]` changes of the
  level that the detector samples at that step. Both start released.
- `expected.changes` lists `[step, closed]` for `output`, or for `star` and
  `delta`. Two changes of one output can share a step.
- `expected.phases` lists `[start, end]` for every phase that is running at the
  end of a public step. `timing` is true for `start <= step < end`, and
  `timerElapsedSeconds` is `(step - start) * 0.001` there. `end` is `null` when
  the phase still runs at `lastStep`.
- `expected.error` replaces both when the run stops: its `code` and `step`.
- `feedback`, when present, puts the relay's own NC contact in series with that
  input. The listed level is then the one before the contact.

Case families:

| Prefix or suffix | What it covers |
| --- | --- |
| `diagram-` | The section 4 diagrams. The flasher diagram is scaled by 5 steps per mark, because its drawn durations are below the 10 ms minimum |
| `-before`, `-at` | An input change one step before and exactly at a deadline, then a restart. Durations of 3 and 3.5 ms; 10 and 10.5 ms for the flasher |
| `-zero-` and `-zero` | Zero delays, also at step zero |
| `-energized-at-compile`, `-reset` | Inputs energized at compile; reset in the middle of a phase |
| `-supply-only`, `-b1-before-supply` | Control relays with one input only |
| `flasher-100-periods` | 100 periods with a fractional duration |
| `feedback-` | Every row of the own-contact feedback table |

## Not covered here

The rest of section 8 needs the Engine or the codecs and belongs to the
implementation issues: batched against single-step advances, branch values,
separately drawn contacts driven by a time relay, state record round trips and
the unchanged Stage 14 fixtures.

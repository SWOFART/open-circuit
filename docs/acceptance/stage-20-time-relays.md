# Stage 20 acceptance record

Issue [#501](https://github.com/SWOFART/open-circuit/issues/501), parent
[#492](https://github.com/SWOFART/open-circuit/issues/492). Observed on
2027-01-01. The runtime candidate is the time relay coil,
[#513](https://github.com/SWOFART/open-circuit/pull/513) at
`d1bab01cd611b7b923526a8fdee8f68ed9c15fa3`, stacked on
[#511](https://github.com/SWOFART/open-circuit/pull/511). The app bridge checks
are in [#510](https://github.com/SWOFART/open-circuit/pull/510), a separate pull
request whose checks are not part of the candidate until it is merged.

The [Stage 20 contract](../contracts/stage-20-time-relays.md) specifies the
functions. Its section 9 records the owner's decision to place a time relay as
one coil with separately drawn contacts. The relay parts with built-in contacts
stay for existing drawings and are no longer offered in the parts drawer.

## Example circuits

The examples are laid out with the supply at the top and the branches running down. Their
connections were compared pin by pin with the drawings that the editor commands make in
`src/store/stage10Drawing.test.ts`. The compile requests are in `tests/golden/examples`, and
the app bridge test runs each one on the real Engine. In the two starters, unused auxiliary
contacts are no longer wired to neutral.

| Example | Automated comparison |
| --- | --- |
| Flashing lamp | A flasher coil with 0.5 s phases drives a lamp through a make contact. The lamp is lit at the start, dark after 0.6 s and lit again after 1.1 s. |
| Pulse control | A push button energizes a coil with a 0.5 s pulse on energizing. The lamp is lit 0.1 s after the press and dark 0.7 s after it, with the button still held. |
| Star-delta start relay | The Stage 10 three-phase starter with one star-delta coil: star time 1 s, changeover 50 ms. One contact follows the star output and feeds the star contactor, one follows delta and feeds the delta contactor. Star is picked after the start switch closes; later star is released and delta picked. |
| Time relay test board | One switch feeds six coils: on-delay, off-delay, on and off delay, pulse on energizing, pulse on release and flasher. The six lamps are compared after closing and after opening the switch. |

Other comparisons:

- The independent timing fixtures of the functions (`tests/golden/stage-20`,
  checked by the Engine tests) cover the parts with built-in contacts, whose
  timer the coil shares.
- `cargo test -p open-circuit-app --test stage20_drawn` checks the coil's
  flasher, pulse and star-delta contacts, and its on-delay, off-delay, combined
  delay and pulse on release, against the Engine.

## Earlier stages

The full workspace and Vitest suites pass on the candidate, including the
earlier stages' drawings and examples. The three-phase starter example still
uses the Stage 14 on-delay relays; it was redrawn and reaches the same known result.

## Builds

The [CI run of the runtime candidate](https://github.com/SWOFART/open-circuit/actions/runs/53168682215)
passed its checks and Tauri build on Windows, Ubuntu and macOS. The full test
suites run on the Ubuntu job. The CI run of the examples is shown on their pull
request.

Locally, on Windows, the format, lint, type, test, binding, boundary and secret
checks passed, except `scripts/stage14-references.test.mjs`, which needs the
pinned Node.js 24.19.0 (the machine has 22.20.0) and passed in the runtime
candidate's CI.

## Observed by the owner

The owner ran the Windows desktop app and reported that a time relay coil did
not work in their own drawing. Two causes were found: the coil did not hold on
alternating current, and its default values needed 19.2 V, so it never picked up
on a 5 V supply on which the control coil works. The runtime candidate fixes
both (contract section 9). A drawing saved before keeps its old coil values.

## Not observed

On 2027-01-02 every bundled example was opened in the Windows release build, run and
captured for the website gallery (`docs/gallery`). The automated comparisons above, not
these pictures, check the timing. The owner's own check of the fixed coil is still pending.
macOS and Ubuntu are covered by CI builds only.

## Left for later

A bistable (toggle) impulse relay and the control input (B1) functions on the
coil.

Stage acceptance and merge remain with the project owner.

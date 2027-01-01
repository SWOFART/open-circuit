# Stage 20 acceptance record

Issue [#501](https://github.com/SWOFART/open-circuit/issues/501), parent
[#492](https://github.com/SWOFART/open-circuit/issues/492). Observed on
2027-01-01. The runtime candidate is the time relay coil,
[#513](https://github.com/SWOFART/open-circuit/pull/513) at
`2f037d6a522b3f73de148f766b4e6aaf4dc48f07`, stacked on
[#511](https://github.com/SWOFART/open-circuit/pull/511). The app bridge checks
are in [#510](https://github.com/SWOFART/open-circuit/pull/510).

The [Stage 20 contract](../contracts/stage-20-time-relays.md) specifies the
functions. Its section 9 records the owner's decision to place a time relay as
one coil with separately drawn contacts. The relay parts with built-in contacts
stay for existing drawings and are no longer offered in the parts drawer.

## Example circuits

Each example is the drawing that the editor commands make in
`src/store/stage10Drawing.test.ts`, starting from a blank document. The app
bridge test runs it on the real Engine.

| Example | Automated comparison |
| --- | --- |
| Flashing lamp | A flasher coil with 0.5 s phases drives a lamp through a make contact. The lamp is lit at the start, dark after 0.6 s and lit again after 1.1 s. |
| Pulse control | A push button energizes a coil with a 0.5 s pulse on energizing. The lamp is lit 0.1 s after the press and dark 0.7 s after it, with the button still held. |
| Star-delta start relay | The Stage 10 three-phase starter with one star-delta coil: star time 1 s, changeover 50 ms. One contact follows the star output and feeds the star contactor, one follows delta and feeds the delta contactor. Star is picked after the start switch closes; later star is released and delta picked. |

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
uses the Stage 14 on-delay relays and runs unchanged.

## Builds

The [CI run of the runtime candidate](https://github.com/SWOFART/open-circuit/actions/runs/53163206840)
passed its checks and Tauri build on Windows, Ubuntu and macOS. The full test
suites run on the Ubuntu job. The CI run of the examples is shown on their pull
request.

Locally, on Windows, the format, lint, type, test, binding, boundary and secret
checks passed, except `scripts/stage14-references.test.mjs`, which needs the
pinned Node.js 24.19.0 (the machine has 22.20.0) and passes in CI.

## Not observed

**The Windows desktop app was not operated for this record.** No one has yet
clicked through the three examples, the double-click settings of the coil, the
output choice of a contact or the Devices panel in the running application.
macOS and Ubuntu are covered by CI builds only. To make the Windows
observations, run `pnpm dev`, choose **File → Open example…** for each of the
three examples, use **Fit to circuit**, and operate the button or start switch.

## Left for later

A bistable (toggle) impulse relay and the control input (B1) functions on the
coil.

Stage acceptance and merge remain with the project owner.

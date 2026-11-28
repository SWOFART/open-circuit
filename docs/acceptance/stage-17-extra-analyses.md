# Stage 17 acceptance record

Issue [#239](https://github.com/SWOFART/open-circuit/issues/239), parent
[#162](https://github.com/SWOFART/open-circuit/issues/162). Contract:
[stage-17-extra-analyses.md](../contracts/stage-17-extra-analyses.md). Observed on 2026-11-28.
The candidate is `main` at `3923b9b0`, which holds every Stage 17 pull request (merged by a human).

## What was delivered

| Issue                                                      | Feature                                        | Pull request                                             | Reviewed tree (Gate A, by a subagent)                                                                            |
| ---------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| [#233](https://github.com/SWOFART/open-circuit/issues/233) | The contract                                   | [#327](https://github.com/SWOFART/open-circuit/pull/327) | stated in the pull request                                                                                       |
| [#234](https://github.com/SWOFART/open-circuit/issues/234) | Bounded DC sweep                               | [#328](https://github.com/SWOFART/open-circuit/pull/328) | stated in the pull request                                                                                       |
| [#235](https://github.com/SWOFART/open-circuit/issues/235) | Linear frequency response                      | [#329](https://github.com/SWOFART/open-circuit/pull/329) | stated in the pull request                                                                                       |
| [#236](https://github.com/SWOFART/open-circuit/issues/236) | Harmonic spectrum from raw trace samples       | [#330](https://github.com/SWOFART/open-circuit/pull/330) | stated in the pull request                                                                                       |
| [#237](https://github.com/SWOFART/open-circuit/issues/237) | The app bridge (jobs, transport, cancellation) | [#340](https://github.com/SWOFART/open-circuit/pull/340) | `12b8ce37`                                                                                                       |
| [#238](https://github.com/SWOFART/open-circuit/issues/238) | The analysis controls and plots                | [#341](https://github.com/SWOFART/open-circuit/pull/341) | `8300114d`, after one failed round (a job orphaned by an edit during its start, fixed with two regression tests) |

Every pull request states that its Gate A review was run by a subagent started by the implementing
agent, not by a human reviewer, and lists the non-blocking findings.

## References

The Engine results are checked against closed-form values, in `crates/engine/tests`:

- `stage_17_dc_sweep.rs`: the divider sweep is bounded, ordered, hits both endpoints exactly and is
  cancellable.
- `stage_17_frequency.rs`: RC, RL and RLC transfer functions match the analytical magnitude and phase;
  the other sources are switched off; the phase is zero at a null; unsupported circuits, singular points
  and invalid bounds give structured failures.
- `stage_17_spectrum.rs`: a spectrum capture needs a current, contiguous revision and survives later edits.
- `stage_17_transport.rs`: the request names its kind and drawing; a step crosses as a decimal string
  beyond the safe-integer range; a cancel before or during a job returns `cancelled` and keeps no result;
  every failure has a machine-readable reason; a number that is not finite is found by its point.
- The app bridge has its own tests in `crates/app/tests/analysis_bridge.rs` (one job per window, polling,
  cancellation, stale rejection, bounded payloads).
- The setup checks and the job lifecycle of the interface have 59 unit tests
  (`src/store/analysisSetup.test.ts`, `src/store/analysisController.test.ts`), the plot model, CSV text and
  panel markup have 34 more (`src/ui/analysisPlotModel.test.ts`, `src/ui/analysisExportText.test.ts`,
  `src/ui/AnalysisPanel.test.tsx`).

## Commands and results

Run on `main` at `3923b9b0` (the working tree equals it), Windows 11:

| Command                                                      | Result                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cargo fmt --all -- --check`                                 | pass                                                                                                                                                                                                                                                                                  |
| `cargo clippy --workspace --all-targets -- -D warnings`      | pass                                                                                                                                                                                                                                                                                  |
| `cargo test --workspace`                                     | 839 passed, 0 failed                                                                                                                                                                                                                                                                  |
| `npx tsc --noEmit`                                           | pass                                                                                                                                                                                                                                                                                  |
| `npx eslint .`                                               | pass                                                                                                                                                                                                                                                                                  |
| `npx prettier --check "src/**/*.{css,html,ts,tsx}"`          | pass                                                                                                                                                                                                                                                                                  |
| `npx vitest run`                                             | 2616 of 2617 passed; the one failure is `scripts/stage14-references.test.mjs` ("checks committed Stage 14 references offline"), which needs the repository's pinned Node version and fails the same way on a clean checkout (the known environment difference, not a Stage 17 change) |
| `node scripts/check-types.mjs`                               | generated TypeScript bindings are up to date                                                                                                                                                                                                                                          |
| `node scripts/check-boundaries.mjs`                          | boundaries hold                                                                                                                                                                                                                                                                       |
| `npx vite build`, `node scripts/check-production-bundle.mjs` | pass; the production bundle holds no mock adapter                                                                                                                                                                                                                                     |

## Candidate CI on three platforms

The CI workflow (`Checks and Tauri build`) runs on `windows-latest`, `ubuntu-latest` and `macos-latest`.
The tests are not part of it, so CI shows that the formatting, lint, type, boundary and generated-types
checks pass and that the Tauri application builds on all three; the tests above were run locally on
Windows only.

| Candidate                          | Windows | Ubuntu  | macOS   |
| ---------------------------------- | ------- | ------- | ------- |
| #327 head `fdf36607`               | success | success | success |
| #328 head `4c595252`               | success | success | success |
| #329 head `36edb36f`               | success | success | success |
| #330 head `5cc581e6`               | success | success | success |
| #340 head `765434ae`               | success | success | success |
| #341 head `aff8b16d`               | success | success | success |
| `main` `3923b9b0` (the last merge) | success | success | success |

## The fixed-step simulation is unchanged

- The Stage 17 changes to the shared engine code are additive. `compute_circuit` keeps its signature and
  now delegates to `compute_circuit_with_sweep(…, None)`; the sweep seed and the per-branch memory
  (`sweep_branch_currents`) are used only when a sweep passes a seed. The trace history gained a read-only
  copy of a window (`copy_spectrum_samples`), and the simulation thread a `CaptureSpectrum` message that
  copies the samples and leaves the run, its stream and its history as they were.
- The public step stays 1 ms, with the deterministic substeps, trapezoidal integration and event rules.
  Every earlier stage's acceptance and session tests (`simulation_core`, `stage3` to `stage15`, the frame and
  trace contracts) pass unchanged in the 839 Rust tests above.
- Natively, the running simulation was not disturbed by an analysis: while the sweeps, the response and the
  spectrum below were calculated, the Results panel kept updating (the simulation time kept advancing, from
  52.977 s to 169.586 s during the session) and showed the same divider values as before and after.

## Native Windows observations

A Windows 11 release build of `main` (`cargo build --release -p open-circuit-app --features
tauri/custom-protocol`), window 1296 x 839, the Voltage divider example (V1 = 5 V with 100 mΩ internal
resistance, R1 = R2 = 1 kΩ), simulation running. The window was captured and driven by its own handle, with
input sent only while the window was in the foreground. Expected values are closed-form:
V(R2) = Vs · R2 / (R1 + R2 + 0.1 Ω).

| Action                                                                                                      | Observed result                                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scroll the side column to **Analyses**                                                                      | A group of three analyses (DC sweep selected), the DC sweep setup with labelled fields: source V1, reading "V1 voltage (V)", start 0, stop 10, points 51, with the hint "-1000 V to 1000 V" and "2 to 257, evenly spaced, the ends included". |
| Reading **R2 voltage**, **Run**                                                                             | "Done: 51 points." A plot "Voltage against the source voltage" with both axes labelled and in volts; the readout "Point 1 of 51: Source voltage 0 V, Voltage 0 V."                                                                            |
| Click the plot                                                                                              | The cursor moved to the clicked point: "Point 26 of 51: Source voltage 5 V, Voltage 2.499875 V." Expected 5 · 1000 / 2000.1 = 2.499875 V.                                                                                                     |
| Focus the cursor control, `End`                                                                             | The focus ring showed on the control; "Point 51 of 51: Source voltage 10 V, Voltage 4.99975 V." Expected 4.99975 V.                                                                                                                           |
| **Show values**                                                                                             | A table "Source (V)" and "Reading (V)"; the row for 1 V read 0.499975, as expected.                                                                                                                                                           |
| Stop voltage `2k`, Enter                                                                                    | The field was refused with the red message "Use -1000 V to 1000 V." and nothing was started.                                                                                                                                                  |
| Edit the R1 resistance to 2 kΩ in the Inspector                                                             | The Results panel showed Vout 1.666611 V (expected 5 · 1000 / 3000.1). The earlier sweep result became dimmed with "Out of date: the drawing changed after these 51 points were calculated. Run the analysis again."                          |
| **Run** again                                                                                               | "Done: 51 points." The row for 1 V read 0.33332222 (expected 1000 / 3000.1 = 0.33332222); the out-of-date note was gone.                                                                                                                      |
| **Frequency response**, source V1, across R2 (pin1, pin2), 10 Hz to 10 kHz, 50 points, logarithmic, **Run** | "Done: 50 points." A magnitude plot on a logarithmic frequency axis, flat at 0.33332 V/V (expected 1000 / 3000.1), and a phase plot flat at 0° (a resistive circuit).                                                                         |
| **Harmonic spectrum**, signal V1 voltage, 256 samples, **Run**                                              | "Done: 129 bins." The bins are 3.906 Hz apart (1000 / 256), 0 to 500 Hz; "Point 1 of 129: Frequency 0 Hz, Peak voltage 4.999833 V." Expected 5 · 3000 / 3000.1 = 4.999833 V for the DC level of V1.                                           |

## Earlier workflows intact

- The whole suite passes on `main`: 839 Rust tests (including every earlier stage's acceptance and session
  tests) and 2616 interface tests, with the one environment failure named above.
- Natively, the application started with the divider restored, the parts drawer, the Inspector, the
  Results panel, the multimeter and the oscilloscope present, the simulation running, and a parameter edit
  reaching the Engine and the Results at once.
- The project file format is unchanged by Stage 17: analyses store nothing in a project (only drawn
  inputs are stored; the results are derived).

## Decisions and deviations

- **Stale handling** is anchored at the interface: a result of a sweep or a response is out of date when
  the drawing changes; a spectrum is out of date when the run or its revision changes. A running job is
  cancelled at the same boundary, and a job whose start answer arrives after an edit is cancelled when it
  does (the first Gate A round of #238 found that gap).
- **The spectrum reads the newest samples:** `endStep` is the latest simulation step the run has reached.
- **CSV export** reuses the native save dialog of `export_drawing` with the format `csv` (text only, up to
  16 MiB); the numbers are written at full precision.
- Widget-local keys of the plot cursor (arrows, Shift, Home, End) are not application bindings and are not in
  the shortcut table.

## Not verified, and what follows

- **macOS and Ubuntu:** no native run; CI built the application on both.
- **Native, not observed:** the **Export CSV** save dialog and the written file (covered by the Rust test
  `csv_data_is_written_as_given_and_only_text_is_accepted` and the CSV text tests); **Cancel** of a running
  job in the application (a sweep of 51 points finishes too quickly to cancel by hand; covered by the
  controller and bridge tests); a frequency response with a capacitor or an inductor drawn in the
  application (covered by the Engine references above); a spectrum of a time-varying signal; the Light
  theme of the panel.
- **Interaction defects** found during the observation are collected in
  [#342](https://github.com/SWOFART/open-circuit/issues/342): a click on a plot does not move the keyboard
  focus to the cursor, a field error stays after the value is corrected, and the previous analysis's result
  stays under the setup form of another analysis. The values were correct in every case.
- **Non-blocking findings** of the pull-request reviews are listed in the pull requests, for example that
  `dispose()` does not cancel an already running job (the panel is never unmounted today).
- **Test harness note.** The WebView2 remote-debugging port could not be switched on for this build (the
  application sets its own browser arguments), so the window was captured by its handle and driven with
  mouse and keyboard events while in the foreground. Pop-up lists of a `select` are not part of a window
  capture; their choice was made with the keyboard and checked in the field afterwards. The application's
  recovery file written by the autosave during the observation was removed afterwards.

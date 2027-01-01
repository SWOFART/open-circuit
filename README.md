# Open Circuit

Open Circuit is a free, open-source **desktop simulator for learning and teaching electrical circuits**.
Draw a schematic, operate its switches and measure what changes as the circuit runs.
Start with two resistors and a battery, then work up to relay logic and three-phase motor starters.

[Run from source](#prerequisites) · [First experiment](#first-experiment) · [Example circuits](crates/app/examples) · [Architecture](ARCHITECTURE.md) · [License](LICENSE)

![Open Circuit running a direct-on-line motor starter with source settings and three phase voltages on the oscilloscope](docs/motor.jpg)

## What you can do

- **Build a circuit.** Wire DC and AC sources, passive components, semiconductors, relays and motors. Switch between IEC 60617 and GOST ESKD symbols without rewiring.
- **Measure a change.** Use the virtual multimeter or plot up to eight signals on the oscilloscope. Pause a run and advance it one millisecond at a time.
- **Trace a fault.** Follow diagnostics back to the affected parts and wires. Watch a fuse trip or check whether a relay stays energized after you release Start.
- **Teach a lab.** Create assignments with checks, hints and scores. Share editable drawings as `.ocircuit` files or export schematics to PDF, PNG or SVG.

The models are for education. They cannot certify the safety of a real installation.

## First experiment

How much of a 5 V supply appears across the second resistor?

1. [Start the desktop app](#run-the-desktop-app). Choose **File → Open example… → Voltage divider**. Use **Fit to circuit** if the drawing is out of view.
2. Select **R2 Voltage** in the oscilloscope. Both resistors are 1 kΩ, so the voltage across R2 is about **2.50 V**.
3. Double-click **R1**, change its resistance to **3 kΩ** and press Enter. Leave R2 at 1 kΩ. The voltage across R2 falls to about **1.25 V** because R2 now accounts for a quarter of the external resistance.

[See the reference calculation](docs/solver/stage-1-resistive.md) including the source’s 0.1 Ω internal resistance.

![Editing R1 in the voltage divider with R2 Voltage selected](docs/divider.jpg)

### More experiments

The [eleven bundled examples](crates/app/examples/manifest.json) open as editable, untitled drawings. Use **Save As** to keep your version.

| Open example | Try this |
| --- | --- |
| RC charging | Compare the capacitor voltage with the current through the resistor as it charges. |
| Relay latch | Trace the contact that keeps the coil energized. |
| Start and stop | Press Start, release it, then press Stop. Watch the contactor. |
| Start and stop with a separate coil | Select a contact to find the coil that drives it. |
| DC rail circuit | Follow the source connections to the two named rails. |
| Timed three-phase starter | Close the switch and watch the change from star to delta. |
| Direct-on-line motor start | Close S1 and plot the L1, L2 and L3 source voltages as in the screenshot above. |
| Flashing lamp | Watch the flasher relay blink the lamp, and find the contact it drives. |
| Pulse control | Hold the button and see that the lamp still gives one pulse. |
| Star-delta start relay | Close the switch and follow one time relay change the motor from star to delta. |

## Editor guide

- **Place parts.** Press **/** to search the Parts drawer. Drag a part onto the grid or press Shift+Enter in the search field to place it at the center. Favorites, recent parts and drawer width stay on this computer.
- **Edit parts.** Drag to move, press R to rotate and Delete or Backspace to remove. With Select active, double-click a part or press Enter on a selected part. Enter applies a field and Escape restores an edit. The Inspector also exposes the parameters.
- **Connect parts.** With Wire, click corners and finish on a pin or wire, or press Enter. Hold Shift to bend vertically first. Drag handles on a selected wire to reshape it. Use Junction to connect crossing wires and Ground to mark a reference.
- **Undo and redo.** Use Ctrl+Z and Ctrl+Shift+Z, or Command+Z and Command+Shift+Z on macOS.
- **Inspect a run.** The Devices panel shows relay and fuse states, motor speed and meter readings. Use the oscilloscope’s 10 ms to 10 s window to inspect voltage and current. A new compilation clears the traces. Changing an initial capacitor voltage, inductor current or motor speed restarts the simulation.

Use **Pause** to hold the current simulation time, **Step** to advance a
paused simulation by 1 ms, and **Play** to resume. The speed selector
offers 0.25x, 0.5x, 1x, and 2x playback. Operator controls and live
parameter edits still apply while paused at the current simulation time.
A newly compiled circuit starts playing at 1x.

Teachers can enable **Scoring and hints** in a build assignment, set how
many points each check is worth, and attach a hint to a failed check.
Students see their score and applicable hints after **Check my circuit**.
Build assignments without scoring keep their original file format.

Projects save schematic schema v4. The Rust Engine migrates v1, v2 and v3
projects on open. The original file stays on disk until an explicit Save.
Assignments keep their existing file formats. The Rust Engine resolves DC rails as exact-grid
conductors and solves them through the existing component models. Names are
labels; `N` and `PE` create no earth/reference behavior. Assignment rail inputs
are rejected. See [the project-format notes](docs/format/stage-8-projects.md) and
[the connectivity verification](docs/solver/stage-8-connectivity.md).

### Schematic symbol standards

Use **Symbol standard** in the View menu to switch between
**IEC 60617** (the default) and **GOST ESKD**. The setting applies to the
canvas, parts previews, and drawing exports. Both modes keep the same
terminal positions and connections.

Open Circuit renders the symbols from geometry defined in its source code,
using IEC 60617:2025-06 and GOST ESKD as references. The
[symbol reference table](docs/contracts/schematic-symbol-references.md)
lists the source entries and identifies adaptations for teaching models.

### Drawing AC and three-phase circuits

The Parts drawer offers a sinusoidal source, star and delta three-phase
sources, AC voltmeters and ammeters, and a wattmeter. Edit RMS voltage,
frequency, phase offset and phase sequence in the inspector. Each meter uses
its own measurement frequency. Readouts appear when the Engine marks the
measurement valid. Select instantaneous or measured AC signals in the
oscilloscope and choose a time window that shows several periods. Invalid
measurements leave gaps in the trace.

Select a star or delta source to edit its terminal grid coordinates in
**Three-phase supply drawing**. Set a different X coordinate for each terminal
and choose **Save and create rails** to add the phase rails, neutral for a star
source, and a separate PE rail in one undo step. Draw a connection between PE
and an earth electrode. Distributed terminal placement is available in projects.

For a separate relay circuit, place a **Control coil** or a **Time relay**,
choose its designator under **Linked controls**, and place any driven contact.
Select a contact to change what drives it. Selecting either part highlights all
parts driven by it. Double-click a time relay to choose its function (delays,
pulses, flasher or star-delta) and times; a contact of a star-delta relay also
chooses the star or delta output. The electrical wiring stays separate, so a
control circuit can operate contacts on another supply. The same panel provides
the replacement when pasting a contact whose original coil or relay is absent
from the drawing.

### Drawing a control circuit between DC rails

The **DC rail** tool and the **DC rails** panel draw a cabinet-style direct-current circuit.
A rail is a named vertical conductor. It is not a source and carries no voltage of its own:
put an existing DC voltage source between two rails and mark the return with the Ground tool.
Names such as `L1`, `L2`, `L3`, `N` or `PE` identify the rails on the drawing. Rails are not
available while an assignment is open, and Open refuses a project that contains rails then
(before the project path changes); leave assignment mode to open it.

1. Choose **DC rail** and click once for one end, then again for the other end at the same x
   (the line shown before the first click is only a 20-unit preview; Esc cancels, a second Esc
   leaves the tool). The smallest unused name `RAIL<n>` is given; rename it in the panel.
   Without the pointer, type a name, x and the two y values in the panel and use **Create rail**.
2. Select a rail by clicking it, or from the list in the panel. Drag the line to move it, or an
   end handle to resize it. Wires, parts and markers do not move with a rail: attachment is
   exact-grid geometry, not a stored link. Delete removes only the rail.
3. Wire parts to a rail at any point of it (a wire ending on a rail's interior gets a dot); a wire
   that only crosses a rail needs the Junction tool to connect. Every create, rename, move,
   resize and delete is one undo step and compiles a new run from time zero.
4. A rail name is 1 to 32 letters, digits, `_`, `+` or `-`, starting with a letter or digit,
   and unique in the document. An invalid or duplicate name, an extent shorter than 2 or longer
   than 1,000,000 units, or more than 256 rails is refused with the reason, and nothing changes.
5. To build the START/STOP seal-in circuit: rails `L+` and `0V`, a 5 V source between them, an NC
   STOP and an NO START in series with a contactor coil, the contactor's NO contact across
   START, and a Ground marker on the source's negative terminal. Press and release START and
   STOP with the Devices panel or the canvas: the coil current and the contactor state come
   from the engine, and operating a button is not an edit of the project. The drawing is
   pinned as `tests/golden/stage-8-drawn-start-stop.request.json` (and, without the seal-in
   wires, `...-no-seal-in...`, which drops out when START is released: wrong wiring is shown, not
   repaired).

## How it works

The [Rust engine](crates/engine) solves the schematic on a dedicated simulation thread in the [Tauri desktop app](crates/app).
The [React and PixiJS editor](src) displays results at up to 60 frames per second.
Most parameter changes update the running circuit directly. Rewiring starts a new run.
If the engine cannot solve a circuit, the drawing remains editable.

See the [architecture](ARCHITECTURE.md), [frame contract](docs/contracts/stage-1.md) and [oscilloscope contract](docs/contracts/stage-3-dynamics.md).
The [project overview](docs/index.html) is a static page. Simulation requires the desktop app.

## Future plans

Circuits for ordinary electrical work come first: more parts, controls and motor circuits. The ideas below have no date and may change.

- **Virtual PLC (SPS).** Place a small programmable controller in a schematic, write its program in ladder logic and watch it operate the same buttons, sensors and contactors as a wired control circuit. It would run entirely in the simulator, without hardware.
- **Connection to a real PLC.** A possible later step, separate from the virtual PLC. It needs support for specific devices, testing on hardware and its own safety review.

## Prerequisites

- Git.
- Node.js **24.19.0** and pnpm **12.3.4**. The project pins both versions in `.node-version` and `package.json`.
- Rust **1.99.1** installed with rustup. Install rustup from [rustup.rs](https://rustup.rs); the root `rust-toolchain.toml` selects the pinned toolchain and its `rustfmt` and `clippy` components.
- Tauri's platform dependencies:
  - **Windows 10/11:** Microsoft C++ Build Tools with the **Desktop development with C++** workload. WebView2 is included on supported Windows 10 and Windows 11 installations.
  - **macOS:** Xcode Command Line Tools (`xcode-select --install`).
  - **Ubuntu/Debian:** install the WebKitGTK 4.1 and native build dependencies:

    ```sh
    sudo apt update
    sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file \
      libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
    ```

See [Tauri's prerequisites guide](https://v2.tauri.app/start/prerequisites/) for current platform-specific setup details. The supported development and build targets are Windows, Linux, and macOS.

## Setup

Install the pinned pnpm version if it is not already available:

```sh
npm install --global pnpm@12.3.4
```

Install the repository dependencies from the lockfiles:

```sh
pnpm install --frozen-lockfile
```

## Run the desktop app

Start the Tauri desktop shell and Vite development server from the repository root:

```sh
pnpm dev
```

The root command starts the Tauri application defined in `crates/app`; no generated `src-tauri` project is used.

## Project files

Use **New** to start an empty schematic, **Open** to load an `.ocircuit` project,
or **Open example…** to choose a bundled circuit. **Save** writes
the current schematic; for a new document it opens the Save dialog. **Save As**
always lets you choose a destination. The file is versioned JSON containing the
schematic only; simulation results and runtime state are recalculated when it
opens. Before New, Open, Open Example, or closing a window, the app asks whether
to save, discard, or cancel when there are unsaved edits. Canceling a file
dialog or a failed save keeps the active document in place.

Keyboard shortcuts are Ctrl+N / Command+N for New, Ctrl+O / Command+O for Open,
Ctrl+S / Command+S for Save, and Ctrl+Shift+S / Command+Shift+S for Save As.
Shortcuts are ignored while editing text fields.

### Development mock

To work on the UI in a plain browser, where there is no Rust engine, run the frontend against predetermined responses taken from `tests/golden/`:

```sh
VITE_ENGINE_ADAPTER=mock pnpm dev:web
```

In PowerShell, set the variable first: `$env:VITE_ENGINE_ADAPTER = "mock"; pnpm dev:web`. Then open http://127.0.0.1:1420. The mock performs no calculation: it knows only `R1 = 1 kΩ` and `R1 = 3 kΩ` with `R2 = 1 kΩ`, reports any other value as a failed update, and the footer says it is a mock. It is loaded only by development builds, never by `pnpm build`.

## Build and checks

Build the frontend and desktop application:

```sh
pnpm build
```

The current build produces a desktop executable without installer bundles; packaging is deferred.

Run the local verification commands:

```sh
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm types:check
pnpm boundaries:check
pnpm build
pnpm bundle:check
```

`pnpm types:generate` regenerates TypeScript bindings from the Rust engine types. `pnpm types:check` regenerates them and fails if the committed bindings are stale. `pnpm boundaries:check` fails if the engine crates depend on Tauri or other UI runtime crates, or if `src/editor` imports React. `pnpm bundle:check` runs after a build and fails if the production bundle contains the development mock adapter.

`pnpm test` runs the Rust tests first and Vitest second, and the order matters. One Rust test (`crates/app/tests/bridge_session.rs`) runs the real engine through the bridge code, checks the divider against the golden values, and records the requests, replies, and binary frames to `target/tmp/bridge-session.json`. A Vitest test (`src/store/endToEnd.test.tsx`) replays that recording through the real TypeScript adapter, decoder, controller, and screen components, so the whole path from the engine to the displayed numbers is checked on every run. Running Vitest alone is skipped for that test when the recording is missing locally, and fails in CI.

## Continuous integration

The `CI` workflow (`.github/workflows/ci.yml`) runs on every pull request and on pushes to `main`, on `windows-latest`, `ubuntu-latest`, and `macos-latest`. Each job runs the commands above in this order, using the pinned toolchains and frozen lockfiles:

1. `pnpm install --frozen-lockfile`
2. `pnpm format:check` (`cargo fmt --check` and Prettier)
3. `pnpm lint` (`cargo clippy --workspace --all-targets -- -D warnings` and ESLint)
4. `pnpm typecheck`
5. `pnpm test` (`cargo test --workspace` and Vitest)
6. `pnpm types:generate`, then `git diff --exit-code -- src/generated` to detect stale generated types
7. `pnpm boundaries:check`
8. `pnpm build` (a Tauri build; nothing is published)
9. `pnpm bundle:check`

Run the same commands locally to reproduce a CI failure. The workflow needs no secrets. `.gitattributes` forces LF line endings so the formatting and generated-type checks give the same result on every OS, regardless of `core.autocrlf`.

## License

Copyright (C) 2026 SWOFART

This program is free software: you can redistribute it and/or modify it under
the terms of the GNU General Public License as published by the Free Software
Foundation, either version 3 of the License, or (at your option) any later
version. See [LICENSE](LICENSE) for the full text.

SPDX-License-Identifier: GPL-3.0-or-later

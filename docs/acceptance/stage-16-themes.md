# Stage 16 acceptance: light and dark themes (#229)

Evidence for [docs/contracts/stage-16-editor-improvements.md](../contracts/stage-16-editor-improvements.md)
section 8. The same divider circuit in the two themes, from the web build of the interface
(`vite`, with the mock Engine adapter), 1280 x 1050 window:

| Light | Dark |
| --- | --- |
| ![The divider circuit in the light theme](images/stage-16-theme-light.jpg) | ![The divider circuit in the dark theme](images/stage-16-theme-dark.jpg) |

- **One set of tokens.** `src/theme/tokens.ts` holds the named colors of both themes. The interface
  reads them as CSS custom properties set on the root element (`applyTheme`); the canvas renderer is
  handed the same values (`EditorCore.setTheme`); the oscilloscope traces are `var(--trace-N)`. A test
  (`src/theme/theme.test.ts`) fails the build if a source file other than the tokens and the fixed-color
  drawing exports holds a hex or `rgb()` color, or if the stylesheet uses a custom property no theme defines.
- **Contrast, computed from the tokens** (`src/theme/tokens.test.ts`, both themes): every text token
  against every interface surface and against the colored surface it is used on, at least 4.5:1; control
  borders, state outlines and focus outlines against the surfaces, and the wires, rails, symbols, markers,
  selection, preview and traces against the canvas or plot surface, at least 3:1. Decorative dividers
  (`line`, `line-faint`) and the canvas grid are exempt and only tested to be visible and quieter than a wire.
  The dark theme's control borders were lightened to pass (`#334155` to `#6b7a90`).
- **Preference.** System (default, follows `prefers-color-scheme` live), Light or Dark, in local storage
  under `open-circuit.theme`, never in a project, an assignment, the Engine or the history. An unknown or
  unreadable value is System; storage that refuses leaves the choice to the session.
- **No recompile.** Switching sets properties and redraws the canvas; it touches no document and no run.
  Printing and the cabinet drawing exports keep their own fixed light colors (stage 12).

Not verified: a native-app walkthrough (CI runs no tests, and these screenshots are from the web build) and
the System mode following a live change of the operating system's appearance (covered by the resolution
logic, not by an emulated media change).

## State by color: the audit (issue #428)

The contract's rule is that a state is never shown by color alone. Every class of `styles.css` that colors
a state, read against the component that uses it:

| Where | State | Color | Second cue |
| --- | --- | --- | --- |
| Diagnostics list (`ResultPanel`) | error, warning | red, amber text | the severity word, written before every message |
| Devices panel badges (`device-badge-*`) | on, off, fault | green, grey, red | the state word (Lit, Dark, Enabled, Tripped, ...) |
| Operator controls (`operator-control`) | pressed, closed | amber warning fill (`surface-warning`) | `aria-pressed` or `aria-checked`, and the badge word above it |
| Check results (`CheckResultView`) | pass, fail (not checked: a neutral border) | green and red left border | the verdict word in each row (Passed, Failed, Not checked); the outcome line is plain text |
| Diagnosis results (`DiagnosisResultView`) | correct, wrong kind, incorrect, found, missed | green and red left border | the message ("You found this fault", "That part is faulty, but not in that way", "That part has no fault") |
| Invalid fields (`aria-invalid`) | invalid input | red border | the reason, written under the field (`panel-error`, role alert) and tied to it by `aria-describedby` |
| Parts drawer favorites | favorite or not | amber | the star glyph (filled or empty) and the button label |
| Autosave notice, editor error, panel error | a failure | red, amber text | the message text |
| Energized wires | carries voltage | rose red | 1.75 times the width (docs/contracts/wire-energized.md) |
| Parts a diagnostic names | flagged | violet (since #423) | the diagnostic itself, listed in the Diagnostics panel |
| Oscilloscope traces | signals 1 to 4 | four colors | **none for two signals of one unit**: the lanes are per unit, so two voltages share a lane and a solid line, and the legend swatch is hidden from assistive technology. A gap, issue #433. Signals of different units are told apart by their lanes and the unit of the axis |
| Selection | selected | amber | the heavier stroke (3 px against 2 px) |

One state is shown by color alone: two traces of the same unit on the oscilloscope (issue #433, open). Every
other row has a second cue. Two rows lean on the cue being nearby rather than on the item itself: the flagged
parts (the cue is the Diagnostics list, not the part) and the check rows (the cue is the first word of the row).
A student who cannot tell the colors apart still reads both.

The `theme-color` of the page (the color the browser or the window chrome takes) follows the theme: `applyTheme`
sets it to the page color of the theme, and the static value in `index.html` is the dark one the first paint
shows (tested against the token).

# Stage 19 acceptance: interface design (#460)

Evidence for [docs/contracts/stage-19-interface-design.md](../contracts/stage-19-interface-design.md)
(issue #454, parent #453). The stage changes presentation only: no Engine, bridge, format or value
changed, and no command or shortcut was removed.

## What was built

| Issue | Pull request | What |
| --- | --- | --- |
| #454 | #461 | The contract: regions of the window, layout tokens, original icon set, wording rules, deferrals |
| #455 | #462, brought to `main` by #465 | The menu bar (File, Edit, View, Simulation, Assignment, Help), the icon toolbar with tooltips and shortcuts, the window title with the project name and the unsaved mark |
| #456 | #463, brought to `main` by #465 | The status bar (run state in words, simulated time, speed, messages, symbol standard); the developer text removed |
| #457 | #464, brought to `main` by #465 | One panel header for every side and bottom panel, collapsible and remembered per user, the Inspector in sections |
| #458 | #466 | One dialog layout and button order, icons instead of glyphs, empty states |
| #459 | #467 | The wording pass, the glossary, and a test of the strings |

Pull requests #462 to #464 were stacked and were merged into their base branches, not into `main`;
#465 brought their content to `main` in one step.

## Native evidence

Taken from the release build of `main` at `fdcb653` (the Tauri window on Windows 11, `open-circuit-app.exe`,
maximized), running the bundled example circuit. The window was driven and photographed by the agent through computer use (the screen was 1456 x 819 and the stored images are scaled to 1019 x 573). Nothing else was replayed natively: the rest of the evidence is automated tests and CI, which are listed as such below.

| | Dark | Light |
| --- | --- | --- |
| Main window: window title, menu bar, toolbar, canvas, panels, status bar (the parts drawer is open in the dark image and hidden in the light one) | ![](images/stage-19-main-dark.jpg) | ![](images/stage-19-main-light.jpg) |
| View menu with the checked and chosen items | ![](images/stage-19-view-menu-dark.jpg) | ![](images/stage-19-view-menu-light.jpg) |
| Keyboard shortcuts dialog (the one dialog layout, the default button last) | ![](images/stage-19-shortcuts-dark.jpg) | ![](images/stage-19-shortcuts-light.jpg) |

What the screenshots show: the title `Open Circuit - Example`; the menu bar; the toolbar as icons in groups
(file, history, tools, view, simulation); the status bar `Running  t = 16.383 s  1x` with `IEC 60617`
on the right; every side and bottom panel with one header and a collapse chevron (the drawing documentation panel starts
collapsed); the Inspector with the sections Identity and Electrical parameters; no web-page heading and no
developer text. The dark image also shows the parts drawer with its favorite hint; in the light image the
drawer was hidden.

## Acceptance criteria of issue 453

| Criterion | State |
| --- | --- |
| The design contract is approved by the project owner | The owner merged #461 |
| The application frame: menu bar, icon toolbar with tooltips and shortcuts, window title with the project name and the unsaved mark | Done (#465); tests in `MenuBar.test.tsx`, `App.test.tsx`, `Palette.test.tsx`; the menu keys and the Alt tap are covered by pure-function tests |
| A status bar, and no developer text on screen | Done (#465); `StatusBar.test.tsx`, `App.test.tsx`; the production-bundle check proves the development note is not in a release bundle |
| Consistent docked panels and an Inspector grouped by section with units | Done (#465); `Panel.test.tsx`. Units are inside each field's value (`1 kΩ`, `5 V`), as before |
| The parts drawer, dialogs and lists in the design language, icons instead of glyphs, empty states | Done (#466); `Dialog.test.tsx` scans `src/ui` and the stylesheet for arrows, technical symbols, dingbats, stars and emoji |
| A wording pass over every user-facing string | Done for the strings written in the components and the stores (#467); `wording.test.ts`. See the gaps below |
| Native desktop evidence in both themes, earlier stages intact, CI recorded | **Partly met.** The main window, the View menu and one dialog in both themes are photographed (above); the rest of the criterion (before and after pictures of every region, panel and dialog) is not met, see the gaps below. Earlier stages are intact in CI (the full suite runs on Linux) and in the owner's own use of the circuit |

## CI of the candidate

Checks and Tauri build per pull request (the Linux job runs the full `pnpm test`, since #442):

| Pull request | Ubuntu | Windows | macOS |
| --- | --- | --- | --- |
| #461 | pass | pass | cancelled after 15 min |
| #465 | pass | pass | pass |
| #466 | pass | pass | cancelled after 15 min |
| #467 | pass | pass | pass |
| `main` at `fdcb653` | success | success | success |

The macOS jobs that fail do so at 15 min 2 s with no step run, which is consistent with no runner being assigned. The rows of #462 to #464 are left out: their content is the candidate of #465.
The same code passed on macOS in #465 and #467 and on `main`.

Locally on the final tree: `vitest run --dir src` 2953 passed, `tsc --noEmit`, ESLint and Prettier clean,
`vite build` and `scripts/check-production-bundle.mjs` pass.

## Gaps, said plainly

**Issue #460 and its parent #453 should not be closed on this evidence.** Two of the criteria of #460 are only partly met: the before and after screenshots of every region, panel and dialog in both themes, and a native walkthrough of every command with its shortcut. The owner decides whether the remaining screenshots are wanted.

- **No "before" screenshots.** The earlier interface was seen by the owner in the conversation, and those
  pictures are not kept in the repository; the before state is described by the contract's problem
  statement and its before-and-after table (section 6).
- **Not every panel and dialog was photographed in both themes.** The screenshots cover the main window
  (the panels in their default state), the View menu and the keyboard shortcuts dialog. The unsaved-changes
  and recovery dialogs, a deliberately collapsed panel, the parts drawer in the light theme and the drawer's
  favorites were not photographed natively; they are covered by the tests and by the same stylesheet tokens,
  and the web preview showed them.
- **The strings.** `src/ui/wording.test.ts` checks the string literals; it does not read JSX text, only a
  grep found none with the banned words. The strings are not all in the message catalogue, and "component"
  remains in diagnostics and store messages where the glossary says "part"; both are recorded in the
  glossary and would be issues of their own. The owner's review of the changed strings is the list in #467.
- **The assignment confirmation** is an inline, non-modal panel with the new button order but without the
  dialog's focus handling.
- **No native macOS or Linux observation**; only CI ran there. The zoom level in the status bar is deferred
  (the editor does not report it).
- **Keyboard walkthrough.** The menu bar's keyboard behaviour (F10, Alt alone, arrows, Escape) was checked
  in the web preview and by tests, not step by step in the native window.

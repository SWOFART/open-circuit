# Contract: Stage 19, interface design

Issue: SWOFART/open-circuit#454 (parent #453). Status: proposed; the project owner approves it in the issue or the pull request before the implementation issues (#455 to #459) are merged.

## 1. Purpose and limits

The application works but reads as a prototype: a web-page heading above the tools, a text button for every command, developer messages on the screen, a star glyph as the favourite toggle, panels of uneven spacing and headings, and no status bar. This contract sets one design language so that the window reads as a strict engineering program, in the manner of a CAD tool or an IDE.

It changes presentation only: layout, type, spacing, icons, wording and the order of controls in `src/ui`, `src/styles.css` and the theme. The Engine, the bridge, the result layout, the project and assignment formats and every value shown stay the same. Every command keeps its behaviour and its shortcut, and nothing a user can do today is removed: a control that leaves its place is reachable from the menu bar, and the table in section 7 says where each one goes. Both themes and the accessibility rules of Stage 16 (contrast, keyboard, no state by colour alone) stay in force. The interface language stays English.

## 2. Regions of the main window

```
+--------------------------------------------------------------------------------+
| Open Circuit - start-stop.ocircuit *                        (native title bar)  |
+--------------------------------------------------------------------------------+
| File  Edit  View  Simulation  Assignment  Help                       (menu bar) |
+--------------------------------------------------------------------------------+
| [new][open][save] | [undo][redo] | [select][parts][wire][junction][ground][rail] |
| [terminal][note] | [fit] | [run/pause][step] [1x v]                  (toolbar)  |
+------------+-------------------------------------------------+-----------------+
| Parts      |                                                 | Inspector       |
| (drawer,   |                    canvas                       |  > General      |
|  pinned or |                                                 |  > Parameters   |
|  floating) |                                                 | Results         |
|            |                                                 | Documentation   |
+------------+-------------------------------------------------+-----------------+
| Oscilloscope | Analyses | Measurements                        (bottom panel)    |
+--------------------------------------------------------------------------------+
| Running  t = 1.234 s  1x |  Unsaved changes               | IEC 60617             |
+--------------------------------------------------------------------------------+
                                                                    (status bar)
```

| Region       | Holds                                                                                                                                                                                                                 | Notes                                                                                                                                                                                                                                                                                                                                          |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Title bar    | `Open Circuit - <project name>` and `*` while there are unsaved changes; `Untitled` for a new project                                                                                                                 | The native window title, set from the interface through the Tauri window API; the `main` capability in `crates/app/capabilities` gains `core:window:allow-set-title`, the only permission this stage adds. The web page keeps the same text in `document.title`. Replaces the two-line in-page heading "OPEN CIRCUIT" and "Circuit workspace". |
| Menu bar     | File, Edit, View, Simulation, Assignment, Help (section 2.1)                                                                                                                                                          | In the window, drawn by the interface. A native operating-system menu is deferred (section 8).                                                                                                                                                                                                                                                 |
| Toolbar      | Icon buttons in groups divided by separators: file, history, tools, view, simulation                                                                                                                                  | Every button has a tooltip with its name and shortcut, and an accessible name. The tool buttons are toggles (`aria-pressed`). The speed stays a compact select.                                                                                                                                                                                |
| Parts drawer | The catalog parts by category, search, favourites                                                                                                                                                                     | As in Stage 11, pinned at the left or floating.                                                                                                                                                                                                                                                                                                |
| Canvas       | The drawing                                                                                                                                                                                                           | Unchanged.                                                                                                                                                                                                                                                                                                                                     |
| Side panels  | Inspector, Results, Documentation and the other side panels in one docked column                                                                                                                                      | One style (section 4): a header row with the title and its actions, a body, no outer card shadow. The Inspector groups its fields by section with units (#457).                                                                                                                                                                                |
| Bottom panel | Oscilloscope, analyses and the other wide panels                                                                                                                                                                      | One style with the side panels.                                                                                                                                                                                                                                                                                                                |
| Status bar   | Left: the run state and the simulated time and speed. Middle: transient messages (autosave, hints) and the playback error. Right: the symbol standard (the zoom level is deferred: the editor does not report it yet) | A single line, 24 px high, `role="status"` for the messages and `role="alert"` for the playback error. The errors of an edit, a project operation and the editor stay next to what failed, as today.                                                                                                                                           |

### 2.1 Menus

| Menu       | Items (shortcut)                                                                                                                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| File       | New (Ctrl+N), Open... (Ctrl+O), Open example... (a dialog that lists each example's title and description, as the list under the button does today), Save (Ctrl+S), Save as... (Ctrl+Shift+S)                                   |
| Edit       | Undo (Ctrl+Z), Redo (Ctrl+Shift+Z), Cut (Ctrl+X), Copy (Ctrl+C), Paste (Ctrl+V), Duplicate (Ctrl+D), Delete (Delete, Backspace), Select all (Ctrl+A), Rotate (R), Rotate by a half turn (Shift+R), Mirror (M), Find... (Ctrl+F) |
| View       | Fit to circuit, Energized wires (checkable), Symbol standard (IEC 60617, GOST ESKD), Theme (System, Light, Dark), Parts drawer (/)                                                                                              |
| Simulation | Run / Pause, Step, Speed (0.25x, 0.5x, 1x, 2x)                                                                                                                                                                                  |
| Assignment | Author assignment, Student assignment                                                                                                                                                                                           |
| Help       | Keyboard shortcuts (F1)                                                                                                                                                                                                         |

The shortcuts are the existing ones of the Stage 16 keyboard map (`src/editor/shortcuts.ts`, where Ctrl stands for Cmd on macOS); a menu shows a shortcut only where one exists. The only keys this contract adds are the platform's menu keys below. The keys that act on the canvas alone (Escape, Enter, the arrows, the pan key) stay keyboard-only and are listed in Help > Keyboard shortcuts. A menu item that is unavailable is shown disabled with the reason in its tooltip, as the toolbar does today. The menu bar follows the WAI-ARIA menubar pattern: `F10` or `Alt` moves the focus to it, arrow keys move between menus and items, `Enter` runs an item, `Escape` closes.

## 3. Tokens

The colour tokens of Stage 16 (`src/theme/tokens.ts`) are kept with their names and values. This stage adds layout tokens that are the same in both themes, defined in one module next to the colours and set on the root element as custom properties:

| Token                  | Value                                                | Use                                         |
| ---------------------- | ---------------------------------------------------- | ------------------------------------------- |
| `font-ui`              | `"Segoe UI", system-ui, sans-serif`                  | All interface text                          |
| `font-mono`            | `"Cascadia Mono", Consolas, ui-monospace, monospace` | Numbers in readouts, shortcut keys          |
| `text-caption`         | 11 px                                                | Status bar secondary text, units            |
| `text-small`           | 12 px                                                | Tooltips, field hints, list secondary lines |
| `text-body`            | 13 px                                                | Default                                     |
| `text-heading`         | 13 px, weight 600                                    | Panel and section headings                  |
| `space-1` .. `space-6` | 2, 4, 8, 12, 16, 24 px                               | Gaps and padding; nothing else              |
| `radius-control`       | 3 px                                                 | Buttons, inputs, selects                    |
| `radius-panel`         | 4 px                                                 | Panels, dialogs, menus                      |
| `border-width`         | 1 px                                                 | Every border                                |
| `size-control`         | 24 px                                                | Height of buttons, inputs and selects       |
| `size-toolbar-button`  | 28 px                                                | Square toolbar buttons                      |
| `size-icon`            | 16 px                                                | Icons                                       |
| `size-status-bar`      | 24 px                                                | Status bar height                           |

The values are the same in the light and the dark theme, and there is no separate density mode: the density is the three size tokens. The type scale has these four sizes only; the 15 to 22 px headings go. Weight 600 is the only bold. Panels have a border, no shadow; a dialog and a menu have the `shadow` colour token.

The layout tokens are not colour tokens: they stay out of `TOKEN_NAMES` and `THEMES`, live in their own module that exports their names, and are set on the root element separately from `applyTheme`, so the test that `applyTheme` sets exactly the colour tokens stays valid. The test that a stylesheet uses only defined custom properties accepts the colour tokens and the names exported by the layout module. The hard-coded colour scan and the contrast tests stay as they are.

## 4. Controls

- A button is either an icon button (toolbar, panel header actions) or a text button (dialogs and forms). An icon button always has an accessible name and a tooltip; a text button has a verb label.
- Toggles show their state by `aria-pressed` and by a pressed surface (`surface-selected`) and a border, never by colour alone.
- Inputs, selects and buttons share `size-control`, `radius-control` and the `line-control` border.
- Panel header: the title on the left in `text-heading`, the panel's actions as icon buttons on the right, a `line` border below.
- Lists: one line per row at `size-control`, a hover and a selected surface; an empty list shows one line of `text-muted` that says what would be there and how to add it ("No favorites. Use the favorite button beside a part to add it.").
- Dialogs: a title, the body, the buttons at the bottom right with the default action last; `Escape` cancels.

## 5. Icons

The icons are original drawings of this project, licensed with it under the GNU General Public License version 3 (no third-party icon set, so there is no second licence to record). They are 16 by 16 SVG paths with a 1.5 px stroke in `currentColor`, kept as React components in `src/ui/icons.tsx`, each with a title for tests. No emoji and no decorative glyph (stars, arrows, check marks typed as text) is used as an icon or as a state mark.

The set: new, open, save, save as, example, undo, redo, cut, copy, paste, delete, find, select, parts, wire, junction, ground, rail, terminal, note, fit, run, pause, step, energized wires, theme, symbol standard, assignment author, assignment student, shortcuts, favourite (outline and filled), pin, unpin, close, check and radio (the marks of a checked menu item), chevron (open and closed), warning, error, information.

Every icon button has a tooltip that names the command and its shortcut in the form `Save (Ctrl+S)`.

## 6. Wording rules

1. Sentence case for every label, title, menu item and button: "Save as", not "Save As".
2. A command that opens a dialog before it acts ends with an ellipsis in menus: "Open...", "Save as...", "Open example...".
3. Plain professional terms, the same term for the same thing everywhere: "part" (not component or element), "wire", "junction", "terminal", "run" for the simulation.
4. No emoji, no exclamation marks, no rhetorical questions.
5. No developer wording: no "shell", "Rust", "engine", "fixture", "mock" in the running application (a development build may say it is a development build in the status bar).
6. Units with their symbols and a space: "100 mΩ", "230 V", "1.5 A"; a field label carries the unit in parentheses when the value is typed: "Resistance (Ω)".
7. Messages are full sentences that say what happened and what to do, in that order: "The edit was not applied: <reason>" and "The project operation failed: <reason>" keep that form.

| Before                                                                  | After                                                                                                                                           |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| OPEN CIRCUIT / Circuit workspace (in-page heading)                      | Removed; the window title says "Open Circuit - start-stop.ocircuit *"                                                                           |
| Desktop shell ready                                                     | Removed                                                                                                                                         |
| Values come from the Rust engine only.                                  | Removed                                                                                                                                         |
| Development mock: predetermined fixture responses, not the Rust engine. | Status bar, in a development build only: "Development build: simulated results"                                                                 |
| Save As / Open Example                                                  | Save as... / Open example... (menu), tooltips "Save as (Ctrl+Shift+S)"                                                                          |
| Show energized wires (checkbox in the header)                           | View > Energized wires (checkable), and the toolbar toggle "Energized wires"                                                                    |
| ★ / ☆ (favorite toggle)                                                 | The favorite icon, outline or filled, with the tooltip "Add to favorites" / "Remove from favorites" (the interface keeps its American spelling) |
| Unsaved changes (editor hint)                                           | The `*` in the window title and "Unsaved changes" in the status bar                                                                             |

### 6.1 Glossary

One term for each concept in every label, message and tooltip. The test `src/ui/wording.test.ts` rejects exclamation marks, emoji and the developer words (Rust, fixture, shell, mock, todo) in the strings written in `src/ui` and in the stores, and the word "engine" in a string a person reads.

| Use                         | Not                                                                                                                                                                                                                                                                                                                    |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| part                        | component, element, device (except in a panel named Devices, which lists the parts that have a state). The diagnostics of the catalog and of a drawing, and the messages of the stores, still say "component" in places; changing them is its own issue, because the Engine sends the keys and the tests pin the texts |
| wire                        | line, connection, net (except in "supply lines" and the wire numbers)                                                                                                                                                                                                                                                  |
| junction                    | node, dot, T-point                                                                                                                                                                                                                                                                                                     |
| terminal                    | port, connector (the supply terminal; a pin is the connection point of a part)                                                                                                                                                                                                                                         |
| simulation, run             | engine, solver, backend, Rust, shell                                                                                                                                                                                                                                                                                   |
| circuit                     | schematic, drawing (the sheet is the drawing; its content is the circuit)                                                                                                                                                                                                                                              |
| project                     | document, file (except for the file chooser's own words)                                                                                                                                                                                                                                                               |
| result                      | output, readout (a reading is one measured value)                                                                                                                                                                                                                                                                      |
| favorites                   | favourites (the interface keeps American spelling)                                                                                                                                                                                                                                                                     |
| Save as..., Open example... | Save As, Open Example                                                                                                                                                                                                                                                                                                  |
| unsaved changes             | dirty, modified                                                                                                                                                                                                                                                                                                        |

## 7. Where each control goes

| Control today                                                                  | Place after this stage                           |
| ------------------------------------------------------------------------------ | ------------------------------------------------ |
| Author assignment, Student assignment (header)                                 | Assignment menu                                  |
| Pause / Play, Step, speed (header)                                             | Toolbar simulation group and the Simulation menu |
| Symbol standard (header)                                                       | View menu; the status bar shows the current one  |
| Show energized wires (header)                                                  | View menu and a toolbar toggle                   |
| Theme switch (header)                                                          | View > Theme                                     |
| Desktop shell ready (header)                                                   | Removed                                          |
| Palette tools (Select, Parts, DC rail, Wire, Junction, Ground, Note, Terminal) | Toolbar tools group, icon buttons                |
| Unsaved changes / document name (editor hint)                                  | Window title and status bar                      |
| Keyboard shortcuts (button)                                                    | Help menu and F1                                 |
| Autosave notice                                                                | Status bar, middle                               |
| New, Open, Save, Save As, Open Example                                         | File menu; New, Open, Save also in the toolbar   |
| Undo, Redo                                                                     | Edit menu and the toolbar                        |
| Fit to circuit                                                                 | View menu and the toolbar                        |
| Footer text                                                                    | Removed (see section 6)                          |

## 8. Deferred

- A native operating-system menu (Tauri menu API) instead of the in-window menu bar.
- Rearranging, undocking or resizing panels by dragging, and saving the layout.
- Customisable toolbars and user-defined shortcuts.
- A translation of the interface.
- Icon variants per theme or per standard.
- Animation beyond the existing hover and focus transitions.

## 9. Acceptance

Each implementation issue keeps its tests green and adds tests for what it changes (the menus and their keyboard behaviour, the title text, the status bar contents, the absence of developer strings, the icon buttons' accessible names and tooltips). The stage's acceptance (#460) records before and after screenshots of the main window, each panel and each dialog in both themes, taken natively on Windows; macOS and Linux run only in CI and the record says so.

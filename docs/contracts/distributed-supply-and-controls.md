# Distributed three-phase supply and relay controls

**Issue:** [#352](https://github.com/SWOFART/open-circuit/issues/352).
**Status:** Approved by the project owner. Implementation follows in separate changes.

## Supply conductors

Keep the compact Stage 9 star and delta sources. Add a distributed drawing
option to each source. A distributed star source exposes L1, L2, L3 and N at
individual grid positions. A distributed delta source exposes L1, L2 and L3.
Students can place each terminal on a rail or extend it with wires. An
editor command can create and place the supply and its rails in one undo
entry. Source pins attach by exact-grid geometry under the Stage 8 rules.
Names alone never join conductors or set a voltage.

Both drawings represent the same multi-pin Engine device. Preserve the Stage
9 RMS amplitude, series resistance, frequency, phase offset and phase
sequence. The forward sequence applies the base phase to L1, then offsets L2
by −120° and L3 by +120°. The reverse sequence exchanges L2 and L3.
Star winding voltages are measured against the source's N pin. Delta
winding voltages follow the existing ordered pin pairs. The source drives
the lines through its existing internal impedance. There is no implicit
neutral-to-earth bond. Draw PE as a separate conductor and bond it to an
existing Stage 13 earth electrode. The existing ground-marker and
electrical-island reference rules continue to apply.

Store an optional distributed presentation on each three-phase source, with
one bounded point for every pin of its type. Reject unknown, duplicate or
missing pin placements, duplicate positions and submitted geometry that
disagrees with saved positions. Converting a compact source copies its
current pin positions. Returning to the compact drawing must preserve all
attachments or use a validated atomic wire edit. A failed edit leaves the
document and history intact.

In project v4, `distributedTerminals` is an optional field on the existing
`three_phase_source_star` and `three_phase_source_delta` component specs. Its
`l1`, `l2`, and `l3` fields contain absolute grid points with signed 32-bit
integer coordinates. The star source also requires `n`. The delta form has
only the three phase fields. Omit `distributedTerminals` for compact placement.

## Separate supply terminals

**Decision of the project owner, 2026-11-30** ([#372](https://github.com/SWOFART/open-circuit/issues/372)).
The parts drawer offers **L1, L2, L3 and N as separate parts**, each placed on its
own, because many schematics need only some of them (a single-phase drawing needs
L1 and N). The compact three-phase block stays as a part of its own. In the owner's
reference drawings a supply line starts with a small open circle and its name,
runs across the sheet, and the loads hang from it with filled junction dots; there
is no source block.

A placed terminal is **not a new Engine device and not a new component type**. It
is the individually placed pin of the document's supply source, and the rules above
stay: names alone never join conductors or set a voltage, and the Engine, its
validation of `distributedTerminals` (every terminal present, distinct points, exact
pin shape) and the project format are **unchanged by this section**. What changes is
only how the editor fills and draws that field.

- **Placed and parked terminals.** A distributed source always stores a point for
  every one of its terminals. A terminal that the student has not placed is
  **parked**: its point lies in the **parking region** (`x <= -1_000_000`, far
  outside any sheet) and is **distinct** from every other point of the document,
  parked or placed. The editor allocates a free parking point when it parks a
  terminal and never draws a parked terminal. A parked pin sits alone on its own
  node, which is exactly the state of an unwired pin of a compact source, so a
  parked terminal joins nothing and the Engine reports the same diagnostics for it
  as for an open pin of a compact source. The editor refuses to place any part,
  wire point, rail, marker or terminal in the parking region. A `distributedTerminals`
  value in a saved file is read as it is; a point in the parking region means
  "not placed" to the editor and nothing else to the Engine.
- **The source behind a terminal.** Placing a terminal attaches it to the supply source
  that is selected; with nothing selected, to the document's only supply source;
  with none, it creates a **distributed star source** with the Stage 9 default
  parameters and every other terminal parked; with several sources and none selected
  the editor refuses with a message that says to select one. This choice is editor
  logic: the Engine receives only the final document. A terminal part for a delta
  source has no N. The source's amplitude, frequency, phase offset, sequence and series
  resistance are edited in the Inspector on any of its placed terminals.
- **Single phase.** L1 and N alone are a single-phase supply of the phase voltage of the
  star source; L2 and L3 stay parked and open.
- **Placing, moving and deleting.** Each placement and each drag of a terminal is one
  history entry. Wires attached to a terminal follow it by the rules of the Stage 2
  contract. A drag that would put a terminal on a point of another terminal is
  refused with a message (the terminals of one source must stay distinct). Deleting a
  terminal parks its pin; a wire that ended on it is left as drawn, with a free end,
  as for any deleted part. Deleting the **last placed** terminal of a source removes
  the source in the same history entry, with its Inspector parameters.
- **Drawing.** A placed terminal is drawn as in the references (a small open circle and
  its name beside it, in both notations); the compact block keeps its drawing. The
  names need the text primitive of [#374](https://github.com/SWOFART/open-circuit/issues/374),
  which comes first or together.
- **PE is not part of this section.** PE is not a pin of the source. It stays what the
  first part of this contract says: a separate conductor that the student bonds to an
  earth electrode of Stage 13, and nothing bonds it silently or joins it to N. Its
  look in the references (a line that starts with a terminal circle and the name PE) is
  the terminal marker and the labels of [#375](https://github.com/SWOFART/open-circuit/issues/375);
  whether PE also gets a part of its own is decided there, together with the
  Stage 12 rules for a terminal marker.
- **Assignments.** Distributed presentations stay refused in assignment authoring, as in
  the first part of this contract, so the source that a terminal creates is a project
  object only.

## Coils and contacts

Add a separate two-terminal coil and three driven contact types (NO, NC and
changeover). The coil has the Stage 6 contactor resistance, inductance,
pickup/dropout thresholds, with one difference of default: its inductance is
**0.5 H** (a realistic contactor coil), not the 10 mH of the combined `contactor`.
The Engine splits each 1 ms step so that the fastest natural rate times the
internal step stays under the accuracy limit, and a coil of 100 Ω and 10 mH
(10 000 1/s) forces the maximum of 64 substeps per step, which made a starter
with it run 20 to 27 times slower than real time (issues #408 and #411). The
parameter stays editable and saved drawings keep the value they have. The coil
uses the mean-square detector in
[Stage 6 §3.3](stage-6-control-circuits.md#33-separately-drawn-control-coil-on-ac-and-dc).
Contacts inherit the existing closed resistance domain. A linked
normally-open contact uses the finite open
resistance defined by [Stage 10 §3](stage-10-three-phase-equipment.md#3-switching-models).
Unlinked and other open branches are ideal. Changeover uses a common
terminal and mutually exclusive NO and NC branches. Preserve the existing
combined relay and contactor types, their faults and their saved behavior.
Combined parts cannot drive the new contacts.

The project v4 component IDs are `control_coil`, `driven_contact_no`,
`driven_contact_nc` and `driven_contact_changeover`. A coil has `a1` and
`a2` pins. A contact has a `common` pin and the applicable
`normally_open` and `normally_closed` pins. A contact has an **optional**
`driverCoilId` at the component level (amended by [#378](https://github.com/SWOFART/open-circuit/issues/378)):
a contact can be placed at any time, before its coil exists, and linked later in
its settings. A contact with none is **not linked** and stays at rest (a make
contact open, a break contact closed); the editor says so beside the contact
("no coil"). A named coil must be a coil of the document. Deleting a coil
**unlinks** its contacts (they stay, and the deletion and the unlinking are one
history entry); pasting a contact whose coil is neither pasted, kept nor replaced
pastes it unlinked. A project file written before the amendment (every contact
named its coil) still reads. A coil exposes the Stage 6 coil
resistance, inductance, pickup and dropout parameters. The only contact
parameter is the closed contact resistance.

The coil reports voltage and current from `a1` to `a2`, plus pickup
state and last transition time. A contact reports the driver state and
transition time alongside its own voltage and current for each applicable
branch, measured from `common` to that branch's other pin. A modeled open
branch reports its resistive current. An ideal open branch reports zero. These
states use the existing released/picked relay
frame record, keyed to the component whose result is being reported.

The symbols are original adaptations of the coil and basic contact forms
listed in the [symbol references](schematic-symbol-references.md).

| Catalog part | IEC reference | GOST ESKD reference |
| --- | --- | --- |
| Control coil | S00305 | 2.756-76, Table 1 item 1 |
| Driven normally open contact | S00227 | 2.755-87 §1.3 item 1 |
| Driven normally closed contact | S00229 | 2.755-87 §1.3 item 2 |
| Driven changeover contact | S00230 | 2.755-87 §1.3 item 3 |

Each separate coil has a unique saved designator. Choose it from a list
when placing or rebinding a contact. Save the coil's stable component ID
as the binding and derive the visible contact label from its current
designator. Selecting a coil or one of its contacts highlights the linked
parts. Rename preserves bindings. Delete either refuses when a surviving
contact would dangle or removes/rebinds all affected contacts in the same
undoable operation. Duplicating a complete group assigns new IDs and remaps
links within that group. A copied contact without its coil can keep its
binding within the same document, or must select a valid coil in another
document before placement. Reject missing, ambiguous, self-referential or
non-coil targets at the Engine boundary.

The binding transfers discrete state and does not add electrical
connectivity. An isolated control circuit can drive contacts elsewhere.
At each event the Engine derives pickup and dropout from the accepted
pre-transition solution, applies all affected contact changes atomically at
the same simulation time in stable-ID order, and resolves using the existing
Stage 4 event and chatter bounds. Preserve rollback, the fixed 1 ms public
step, deterministic substeps and backward Euler after transitions. The
editor displays Engine-reported coil and contact states. Coil, contact,
schematic and result contracts must specify the new catalog entries and
generated DTOs before exposing them through the application bridge.

## File format and assignments

Use project schematic v4 for terminal placements and saved coil bindings.
Migrate v1 through v3 with the same circuit, IDs and drawing. Existing
combined parts and compact supplies open without converting to the new
presentation. Save inputs only. Coil state, derived labels and solved
connectivity remain runtime data.

For the first implementation, preserve the supported v1 and graded v2
assignment envelopes and their frozen embedded schematic v1. Refuse
distributed supply presentations, standalone coils and
driven contacts in assignment authoring, offered-part lists, fault targets
and new grading criteria. Existing grading and faults on combined parts
retain their meaning. Students can build the new start-stop drawing in an
ordinary project. Expanding assignments would require an explicit contract
for teacher restrictions, grading and migration.

## Delivery and acceptance

1. Record the approved decisions in `ARCHITECTURE.md` before Engine changes.
2. Implement schema, migration, validation and Engine behavior. Compare
   balanced and unbalanced distributed supplies with their compact
   equivalents and the independent Stage 9 references. Test neutral and
   explicit PE behavior, invalid driver bindings and atomic events across islands.
3. Add catalog entries, drawings in both selectable conventions, stable
   pin geometry and tests. Use the project symbol reference table to
   document sources and adaptations.
4. Implement placement, coil selection, highlighting, rename, deletion,
   clipboard operations and assignment refusals. Test save/reopen and undo.
5. For the separate terminals, test: the editor allocates distinct parking points and
   refuses objects in the region; one terminal, two and four placed give the solution
   of the compact equivalent (L1 with N against a compact source with L2 and L3 open);
   a parked terminal and an open pin of a compact source give the same Engine
   diagnostics; drag onto another terminal, delete, undo and redo; save and reopen
   with parked terminals; the refusal with several sources.
6. Add a standalone start-stop example alongside the existing bundled
   combined-part examples. From a blank document, wire Stop NC, Start NO,
   one NO seal-in contact in parallel with Start, and a second NO contact
   on an electrically separate load. Start picks up the coil, release
   retains the state, and Stop drops out both contacts. Exercise this in
   the native app and record the observation.

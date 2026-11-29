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

## Coils and contacts

Add a separate two-terminal coil and three driven contact types (NO, NC and
changeover). The coil has the Stage 6 contactor resistance, inductance,
pickup/dropout thresholds and timing. Contacts inherit the existing closed
resistance domain and open-circuit behavior. Changeover uses a common
terminal and mutually exclusive NO and NC branches. Preserve the existing
combined relay and contactor types, their faults and their saved behavior.
Combined parts cannot drive the new contacts.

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
5. Add a standalone start-stop example alongside the existing bundled
   combined-part examples. From a blank document, wire Stop NC, Start NO,
   one NO seal-in contact in parallel with Start, and a second NO contact
   on an electrically separate load. Start picks up the coil, release
   retains the state, and Stop drops out both contacts. Exercise this in
   the native app and record the observation.

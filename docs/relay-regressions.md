# Relay and contactor regression tests

The focused CI step runs the Engine cases, then the bridge cases that write
OCF2 recordings, then the TypeScript tests that use those recordings. The
bundled example test loads the shipped drawings and captures every emitted
frame of each scripted run. The UI tests decode the binary frames and apply
the same schematic, revision, layout, and sequence checks as a live run.

| Case                                                                          | Layer                        | Test or suite                                                                                                                                                                                   |
| ----------------------------------------------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Coil pickup, dropout, timing, hysteresis and AC zero crossings                | Engine                       | `the_coil_picks_and_drops_out_at_the_analytical_times`, `the_unloaded_coil_picks_holds_between_thresholds_and_drops_on_dc_and_ac`                                                               |
| NO, NC and changeover contacts, unlinked contacts and undo of a coil deletion | Engine, editor               | `standalone_coil_changes_contacts_in_other_islands_at_one_event`, `contacts_with_no_coil_stay_at_rest`, `linkedControls.test.ts`                                                                |
| DC and AC seal-in, held Start during Stop, fresh Start after Stop             | Engine, bridge and UI        | `separate_coil_seals_in_on_dc_and_50_hz_ac_until_stop`, `a_start_stop_circuit_latches_through_the_bridge`, `stage6EndToEnd.test.tsx`                                                            |
| Mutual interlock and a lamp driven through two contacts in series             | Engine                       | `cross_wired_contacts_interlock_two_coils_and_control_a_series_lamp`                                                                                                                            |
| Linked three-phase starter and unloaded coast-down                            | Engine, bridge               | `a_live_switch_operates_a_three_phase_starter_with_a_separate_coil`, `the_induction_motor_coasts_after_the_linked_contacts_open`, `linked_motor_starter_keeps_streaming_after_live_switch_open` |
| Switch or button inserted in a wire gap, repeated operations, undo and redo   | Editor/controller and bridge | `stage6Session.test.ts`, `a_position_change_reaches_the_result_and_every_later_frame_and_the_stream_goes_on`                                                                                    |
| Removing and restoring the lamp, contact, coil and wire                       | Engine, bridge and UI        | `the_divider_keeps_running_after_a_part_leaves_an_unconnected_wire`, `the_relay_starter_streams_after_removing_and_restoring_parts_and_wires`, `panels.test.tsx`                                |
| Phase short through linked contacts and drawable diagnostic                   | Engine, bridge and UI        | `the_starter_explains_an_ideal_phase_short_and_solves_a_resistive_one`, `the_relay_starter_streams_after_removing_and_restoring_parts_and_wires`, `panels.test.tsx`                             |
| Relay and contactor frames, wire slots, rejection of stale data               | Bridge and UI                | `every_bundled_example_opens_and_reaches_a_known_result`, `bundledExampleFrames.test.ts`, `stage6EndToEnd.test.tsx`                                                                             |
| Wire colors before pickup, while held, after Stop, and with open branches     | Engine, bridge and UI        | `wire_potential.rs`, `bundled_linked_start_stop_lights_the_branch_behind_the_contact_only_while_it_runs`, `bundledExampleFrames.test.ts`, `scene.test.ts`                                       |

## Historical checks

The regressions below were also run with the relevant production code from
before its fix. Each failed on an assertion and passed with the current code.

| Regression                                                                      | Version tested before the fix |
| ------------------------------------------------------------------------------- | ----------------------------- |
| The UI refuses real frames containing standalone coil and driven contact states | Parent of `e0b4297`           |
| The linked starter stops advancing after interruption (#387)                    | Parent of `d6bab79`           |
| A standalone coil fails to hold through AC zero crossings (#388)                | Parent of `b7681a9`           |
| The ideal phase short lacks the expected diagnostic and references (#389)       | Parent of `07d405c`           |
| Phases, neutral, and open branches show incorrect wire potentials (#390)        | Parent of `18e50c6`           |
| Both device panels display residual speed below the stopped threshold (#391)    | Parent of `a837381`           |
| The Engine refuses the active circuit after a part leaves a stray wire (#392)   | Parent of `0fb0b5d`           |

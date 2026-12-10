//! The owner's two-motor starter with a third station (S10 start, S11 stop in the L1 feed of the
//! station, Q3 coil), issue 445. Pressing a stop button while the coil of a station carried
//! current, and opening a switch of the first motor, stopped the run: with `NonConvergence` when
//! the residual of a node tied to the circuit by a closed contact (10 S) was read against a
//! femtoampere floor although the stored potentials carry an error of about the machine epsilon
//! times the largest potential, and with `InconsistentState` when the leakage current of the open
//! contacts through the second motor (about 5e-11 A of drift) was read against a tolerance
//! relative to a scale of milliamperes. A random search over presses and releases found sixteen
//! failing sequences out of forty before the fix and none after.

use OperatorPosition::{Closed, Open, Pressed, Released};
use open_circuit_engine::{
    AdvanceRequest, CompileRequest, CompileResult, Engine, OperatorPosition, ResultSnapshot,
    SetOperatorStateRequest, SetOperatorStateResult, StableId,
};

const S5: &str = "c730030a";
const S6: &str = "7a173685";
const S7: &str = "79ecc0e3";
const START_FORWARD: &str = "8e59110b";
const STOP_FORWARD: &str = "21062168";
const START_REVERSE: &str = "51253a98";
const STOP_REVERSE: &str = "a77b800b";
const S8: &str = "5ab96297";
const START_THIRD: &str = "f3f63d4e";
const STOP_THIRD: &str = "52fcb43f";

/// One operator action and the public steps to advance after it.
type Script<'a> = &'a [(&'a str, OperatorPosition, u32)];

fn run(script: Script) {
    let text = include_str!("../../../tests/golden/owner-three-stations.request.json");
    let request: CompileRequest = serde_json::from_str(text).unwrap();
    let ids: Vec<String> =
        serde_json::from_str::<serde_json::Value>(text).unwrap()["schematic"]["components"]
            .as_array()
            .unwrap()
            .iter()
            .map(|component| component["id"].as_str().unwrap().to_owned())
            .collect();
    let mut engine = Engine::default();
    let CompileResult::Success {
        initial_snapshot, ..
    } = engine.compile(request)
    else {
        panic!("the three-station starter does not compile");
    };
    let mut snapshot: ResultSnapshot = initial_snapshot;
    for (index, (prefix, position, steps)) in script.iter().enumerate() {
        let id = ids.iter().find(|id| id.starts_with(prefix)).unwrap();
        let result = engine.set_operator_state(SetOperatorStateRequest {
            run_id: snapshot.metadata.run_id.clone(),
            expected_document_revision: snapshot.metadata.document_revision.clone(),
            document_revision: format!("rev-{}", index + 2),
            component_id: StableId::parse(id).unwrap(),
            position: *position,
        });
        let SetOperatorStateResult::Success { snapshot: next, .. } = result else {
            panic!("action {index} ({prefix} {position:?}) was refused: {result:?}");
        };
        snapshot = next;
        snapshot = engine
            .advance(AdvanceRequest {
                run_id: snapshot.metadata.run_id.clone(),
                step_count: *steps,
            })
            .unwrap_or_else(|diagnostics| {
                panic!(
                    "action {index} ({prefix} {position:?}): the run stopped: {:?}",
                    diagnostics
                        .iter()
                        .map(|d| (d.code, d.references.len()))
                        .collect::<Vec<_>>()
                )
            });
    }
}

#[test]
fn a_stop_button_pressed_while_the_start_button_is_held_does_not_stop_the_run() {
    run(&[(START_THIRD, Pressed, 138), (STOP_THIRD, Pressed, 44)]);
    run(&[(START_THIRD, Pressed, 20), (STOP_THIRD, Pressed, 44)]);
    run(&[(START_FORWARD, Pressed, 138), (STOP_FORWARD, Pressed, 44)]);
    run(&[(START_REVERSE, Pressed, 138), (STOP_REVERSE, Pressed, 44)]);
}

#[test]
fn the_third_station_runs_through_start_release_and_stop() {
    run(&[
        (S5, Closed, 20),
        (S6, Closed, 20),
        (S7, Closed, 20),
        (START_THIRD, Pressed, 200),
        (START_THIRD, Released, 200),
        (STOP_THIRD, Pressed, 200),
        (STOP_THIRD, Released, 200),
    ]);
}

/// Sequences that stopped the run before the fix, found by a random search over presses,
/// releases and switches, each as written by the search.
#[test]
fn the_sequences_that_stopped_the_run_before_the_fix_run_through() {
    run(&[
        (STOP_REVERSE, Released, 191),
        (START_THIRD, Pressed, 138),
        (STOP_THIRD, Pressed, 44),
    ]);
    run(&[
        (STOP_THIRD, Released, 90),
        (START_THIRD, Released, 206),
        (S6, Open, 80),
        (STOP_THIRD, Pressed, 60),
    ]);
    run(&[
        (S7, Open, 128),
        (START_THIRD, Pressed, 124),
        (S5, Open, 206),
        (START_REVERSE, Released, 152),
        (STOP_FORWARD, Pressed, 127),
        (STOP_REVERSE, Pressed, 24),
        (STOP_FORWARD, Pressed, 70),
        (START_FORWARD, Released, 95),
        (START_FORWARD, Released, 205),
        (STOP_FORWARD, Pressed, 34),
        (S7, Open, 133),
        (STOP_THIRD, Pressed, 117),
    ]);
    run(&[
        (STOP_FORWARD, Released, 50),
        (S6, Closed, 71),
        (S7, Closed, 60),
        (S8, Pressed, 40),
        (S8, Released, 40),
    ]);
}

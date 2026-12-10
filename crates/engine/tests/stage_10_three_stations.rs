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
    AdvanceRequest, CompileRequest, CompileResult, Engine, OperatorPosition, ResultLayout,
    ResultQuantity, ResultSnapshot, SetOperatorStateRequest, SetOperatorStateResult, StableId,
};
use std::collections::HashMap;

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

/// The wires of the second station below its start button and down to the coil (x = 36 on the
/// drawing), with the RMS potential each reports.
fn coil_side_potentials(
    layout: &ResultLayout,
    snapshot: &ResultSnapshot,
    wires: &[(String, bool)],
) -> Vec<f64> {
    let potentials: HashMap<String, f64> = layout
        .slots
        .iter()
        .filter(|slot| slot.quantity == ResultQuantity::RmsPotential)
        .map(|slot| {
            (
                slot.component_id.to_string(),
                snapshot.values[slot.offset as usize],
            )
        })
        .collect();
    wires
        .iter()
        .filter(|(_, below_start)| *below_start)
        .map(|(id, _)| potentials[id])
        .collect()
}

/// A button that opens the supply of a coil that still carries current drives the coil's flyback
/// voltage through the leakage of the open contacts (4 kV for a few microseconds). The wires
/// between the open button and the coil have no supply of their own then, and must not be drawn
/// as energized, neither at the instant of the press nor in the milliseconds that follow; while the
/// coil is held they are energized.
#[test]
fn the_wires_of_a_coil_whose_supply_a_button_opens_are_not_energized() {
    let text = include_str!("../../../tests/golden/owner-three-stations.request.json");
    let request: CompileRequest = serde_json::from_str(text).unwrap();
    let value: serde_json::Value = serde_json::from_str(text).unwrap();
    // The wires that end at x = 36 below the second station's start button (y 3 to 13): its
    // seal-in contact, the interlock contact and the coil.
    let wires: Vec<(String, bool)> = value["schematic"]["wires"]
        .as_array()
        .unwrap()
        .iter()
        .map(|wire| {
            let points = wire["points"].as_array().unwrap();
            let column = |point: &serde_json::Value| point["x"].as_i64().unwrap();
            let rows: Vec<i64> = points.iter().map(|p| p["y"].as_i64().unwrap()).collect();
            let at_36 = points.iter().all(|p| column(p) == 36 || column(p) == 41);
            let below_start = at_36 && rows.iter().all(|row| (3..=11).contains(row));
            (wire["id"].as_str().unwrap().to_owned(), below_start)
        })
        .collect();
    assert!(wires.iter().filter(|(_, below)| *below).count() >= 4);
    let ids: Vec<String> = value["schematic"]["components"]
        .as_array()
        .unwrap()
        .iter()
        .map(|component| component["id"].as_str().unwrap().to_owned())
        .collect();
    let mut engine = Engine::default();
    let CompileResult::Success {
        layout,
        initial_snapshot,
        ..
    } = engine.compile(request)
    else {
        panic!("the three-station starter does not compile");
    };
    let mut snapshot = initial_snapshot;
    let mut revision = 1;
    let mut operate = |engine: &mut Engine,
                       snapshot: &mut ResultSnapshot,
                       prefix: &str,
                       position: OperatorPosition| {
        revision += 1;
        let id = ids.iter().find(|id| id.starts_with(prefix)).unwrap();
        let result = engine.set_operator_state(SetOperatorStateRequest {
            run_id: snapshot.metadata.run_id.clone(),
            expected_document_revision: snapshot.metadata.document_revision.clone(),
            document_revision: format!("rev-{revision}"),
            component_id: StableId::parse(id).unwrap(),
            position,
        });
        let SetOperatorStateResult::Success { snapshot: next, .. } = result else {
            panic!("operating {prefix}: {result:?}");
        };
        *snapshot = next;
    };
    let advance = |engine: &mut Engine, snapshot: &ResultSnapshot, steps: u32| {
        engine
            .advance(AdvanceRequest {
                run_id: snapshot.metadata.run_id.clone(),
                step_count: steps,
            })
            .expect("the run goes on")
    };

    operate(&mut engine, &mut snapshot, START_REVERSE, Pressed);
    snapshot = advance(&mut engine, &snapshot, 300);
    operate(&mut engine, &mut snapshot, START_REVERSE, Released);
    snapshot = advance(&mut engine, &snapshot, 300);
    let held = coil_side_potentials(&layout, &snapshot, &wires);
    assert!(
        held.iter().all(|volts| *volts > 100.0),
        "the held coil's wires are energized: {held:?}"
    );

    operate(&mut engine, &mut snapshot, STOP_REVERSE, Pressed);
    let instant = coil_side_potentials(&layout, &snapshot, &wires);
    assert!(
        instant.iter().all(|volts| *volts < 0.5),
        "no flyback at the instant of the press: {instant:?}"
    );
    for step in 1..=60 {
        snapshot = advance(&mut engine, &snapshot, 1);
        let volts = coil_side_potentials(&layout, &snapshot, &wires);
        assert!(
            volts.iter().all(|volts| *volts < 0.5),
            "step {step} after the press: {volts:?}"
        );
    }
}

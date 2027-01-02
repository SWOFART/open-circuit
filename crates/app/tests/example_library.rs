//! Run the bundled drawings through the actual simulation bridge and record the
//! streamed frames for the production front-end decoder and revision guard.

mod common;

use std::{collections::BTreeMap, fs, path::Path};

use common::{Run, hex};

use open_circuit_app_lib::examples::{list_examples, read_example};
use open_circuit_engine::{
    CompileRequest, DeviceState, OperatorPosition, RelayContactState, ResultSnapshot,
    SetOperatorStateResult, StableId,
};

const FIXTURES: &[(&str, &str)] = &[
    (
        "rc",
        include_str!("../../../tests/golden/stage-3-drawn-rc.request.json"),
    ),
    (
        "relay-latch",
        include_str!("../../../tests/golden/examples/relay-latch.request.json"),
    ),
    (
        "linked-start-stop",
        include_str!("../../../tests/golden/stage-352-linked-start-stop.request.json"),
    ),
    (
        "rail-circuit",
        include_str!("../../../tests/golden/stage-8-drawn-divider.request.json"),
    ),
    (
        "three-phase-starter",
        include_str!("../../../tests/golden/examples/three-phase-starter.request.json"),
    ),
    (
        "direct-on-line-start",
        include_str!("../../../tests/golden/direct-on-line-start.request.json"),
    ),
    (
        "flashing-lamp",
        include_str!("../../../tests/golden/examples/flashing-lamp.request.json"),
    ),
    (
        "pulse-control",
        include_str!("../../../tests/golden/examples/pulse-control.request.json"),
    ),
    (
        "star-delta-relay",
        include_str!("../../../tests/golden/examples/star-delta-relay.request.json"),
    ),
    (
        "time-relay-bench",
        include_str!("../../../tests/golden/examples/time-relay-bench.request.json"),
    ),
];

fn component(suffix: u8) -> StableId {
    StableId::parse(format!("00000000-0000-4000-8000-{suffix:012}")).unwrap()
}

fn advance(run: &mut Run, snapshot: &mut ResultSnapshot, steps: u32) {
    let step = run.advance(steps);
    assert_eq!(step, snapshot.metadata.simulation_step + u64::from(steps));
    *snapshot = run.delivered.last().unwrap().0.clone();
}

fn operate(run: &mut Run, snapshot: &mut ResultSnapshot, suffix: u8, position: OperatorPosition) {
    let (_, result) = run.set_operator_state(component(suffix).as_str(), position);
    let SetOperatorStateResult::Success { snapshot: next, .. } = result else {
        panic!(
            "operator command {suffix} {position:?} at step {}: {result:?}",
            snapshot.metadata.simulation_step
        );
    };
    *snapshot = next;
}

fn picked(snapshot: &ResultSnapshot, suffix: u8) -> bool {
    snapshot.states.iter().any(|state| {
        matches!(state,
            DeviceState::Relay { component_id, state: RelayContactState::Picked, .. }
            | DeviceState::Contactor { component_id, state: RelayContactState::Picked, .. }
            if component_id == &component(suffix)
        )
    })
}

/// The lamps of the test board, on-delay first, in the order of their relays.
fn bench_lamps(snapshot: &ResultSnapshot) -> [bool; 6] {
    [5, 8, 11, 14, 17, 20].map(|suffix| {
        snapshot.states.iter().any(|state| {
            matches!(state, DeviceState::Lamp { component_id, lit: true, .. }
                if component_id == &component(suffix))
        })
    })
}

fn lamp_lit(snapshot: &ResultSnapshot) -> bool {
    snapshot
        .states
        .iter()
        .any(|state| matches!(state, DeviceState::Lamp { lit: true, .. }))
}

#[test]
fn every_bundled_example_opens_and_reaches_a_known_result() {
    let entries = list_examples().unwrap();
    assert_eq!(entries.len(), 1 + FIXTURES.len());
    let mut recordings = BTreeMap::new();
    for [id, _, _] in entries {
        let schematic = read_example(&id, false).unwrap();
        let request = if id == "divider" {
            assert_eq!(
                schematic,
                serde_json::from_str(include_str!(
                    "../../../tests/golden/stage-1-divider.schematic.json"
                ))
                .unwrap()
            );
            CompileRequest {
                schematic,
                geometry: serde_json::from_str(include_str!(
                    "../../../tests/golden/stage-1-divider.geometry.json"
                ))
                .unwrap(),
                document_revision: "rev-1".into(),
                faults: None,
            }
        } else {
            let (_, json) = FIXTURES.iter().find(|(key, _)| *key == id).unwrap();
            let request: CompileRequest = serde_json::from_str(json).unwrap();
            assert_eq!(schematic, request.schematic, "{id}");
            CompileRequest {
                schematic,
                ..request
            }
        };
        let schematic = request.schematic.clone();
        let mut run = Run::start_every_step(request);
        let mut snapshot = run.initial_snapshot.clone();
        let layout = run.layout.clone();
        let read_voltage = |snapshot: &ResultSnapshot, suffix| {
            let key = format!("{}:voltage", component(suffix).as_str());
            let offset = layout
                .slots
                .iter()
                .find(|slot| slot.key == key)
                .unwrap()
                .offset;
            snapshot.values[offset as usize]
        };
        advance(&mut run, &mut snapshot, 5);
        match id.as_str() {
            "divider" | "rail-circuit" => {
                assert!((read_voltage(&snapshot, 2) - 5.0 * 1000.0 / 2000.1).abs() < 1e-9);
            }
            "rc" => {
                let expected = 10.0 * (1.0 - (-0.5_f64).exp());
                assert!((read_voltage(&snapshot, 3).abs() - expected).abs() < 0.02);
            }
            "relay-latch" => assert!(snapshot.states.iter().any(|state| matches!(
                state,
                DeviceState::Relay {
                    state: RelayContactState::Picked,
                    ..
                }
            ))),
            "linked-start-stop" => {
                assert!(!picked(&snapshot, 4));
                operate(&mut run, &mut snapshot, 3, OperatorPosition::Pressed);
                let linked = id == "linked-start-stop";
                advance(&mut run, &mut snapshot, if linked { 30 } else { 5 });
                operate(&mut run, &mut snapshot, 3, OperatorPosition::Released);
                assert!(picked(&snapshot, 4));
                if id == "linked-start-stop" {
                    assert!(picked(&snapshot, 12));
                }
                advance(&mut run, &mut snapshot, 5);
                operate(&mut run, &mut snapshot, 2, OperatorPosition::Pressed);
                if linked {
                    advance(&mut run, &mut snapshot, 200);
                }
                assert!(!picked(&snapshot, 4));
                if id == "linked-start-stop" {
                    assert!(!picked(&snapshot, 12));
                }
            }
            "three-phase-starter" => {
                advance(&mut run, &mut snapshot, 15);
                operate(&mut run, &mut snapshot, 4, OperatorPosition::Closed);
                advance(&mut run, &mut snapshot, 60);
                assert!(picked(&snapshot, 9) && !picked(&snapshot, 11));
                advance(&mut run, &mut snapshot, 100);
                assert!(!picked(&snapshot, 9) && picked(&snapshot, 11));
            }
            "direct-on-line-start" => {
                let speed = |snapshot: &ResultSnapshot| {
                    let key = format!("{}/angular_velocity", component(7).as_str());
                    let offset = layout
                        .slots
                        .iter()
                        .find(|slot| slot.key == key)
                        .unwrap()
                        .offset;
                    snapshot.values[offset as usize]
                };
                assert!(!picked(&snapshot, 5));
                // The open power poles pass a small current through their modeled resistance.
                assert!(
                    speed(&snapshot).abs() < 0.001,
                    "idle speed: {}",
                    speed(&snapshot)
                );
                operate(&mut run, &mut snapshot, 6, OperatorPosition::Closed);
                advance(&mut run, &mut snapshot, 100);
                assert!(picked(&snapshot, 5) && speed(&snapshot) > 5.0);
                operate(&mut run, &mut snapshot, 6, OperatorPosition::Open);
                advance(&mut run, &mut snapshot, 100);
                assert!(!picked(&snapshot, 5));
            }
            "flashing-lamp" => {
                assert!(lamp_lit(&snapshot));
                advance(&mut run, &mut snapshot, 600);
                assert!(!lamp_lit(&snapshot));
                advance(&mut run, &mut snapshot, 500);
                assert!(lamp_lit(&snapshot));
            }
            "pulse-control" => {
                assert!(!lamp_lit(&snapshot));
                operate(&mut run, &mut snapshot, 2, OperatorPosition::Pressed);
                advance(&mut run, &mut snapshot, 100);
                assert!(lamp_lit(&snapshot));
                advance(&mut run, &mut snapshot, 600);
                assert!(!lamp_lit(&snapshot));
            }
            "star-delta-relay" => {
                advance(&mut run, &mut snapshot, 15);
                operate(&mut run, &mut snapshot, 4, OperatorPosition::Closed);
                advance(&mut run, &mut snapshot, 60);
                assert!(picked(&snapshot, 9) && !picked(&snapshot, 11));
                advance(&mut run, &mut snapshot, 1_100);
                assert!(!picked(&snapshot, 9) && picked(&snapshot, 11));
            }
            "time-relay-bench" => {
                const ON: bool = true;
                const NO: bool = false;
                advance(&mut run, &mut snapshot, 10);
                assert_eq!(bench_lamps(&snapshot), [NO; 6]);
                operate(&mut run, &mut snapshot, 2, OperatorPosition::Closed);
                advance(&mut run, &mut snapshot, 200);
                assert_eq!(bench_lamps(&snapshot), [NO, ON, NO, ON, NO, ON]);
                advance(&mut run, &mut snapshot, 1_000);
                assert_eq!(bench_lamps(&snapshot), [ON, ON, ON, NO, NO, ON]);
                advance(&mut run, &mut snapshot, 500);
                assert_eq!(bench_lamps(&snapshot), [ON, ON, ON, NO, NO, NO]);
                operate(&mut run, &mut snapshot, 2, OperatorPosition::Open);
                advance(&mut run, &mut snapshot, 200);
                assert_eq!(bench_lamps(&snapshot), [NO, ON, ON, NO, ON, NO]);
                advance(&mut run, &mut snapshot, 2_500);
                assert_eq!(bench_lamps(&snapshot), [NO; 6]);
            }
            _ => panic!("missing known result for {id}"),
        }
        let frames: Vec<_> = run
            .delivered
            .iter()
            .map(|(snapshot, bytes)| {
                serde_json::json!({
                    "hex": hex(bytes),
                    "revision": snapshot.metadata.document_revision,
                    "step": snapshot.metadata.simulation_step,
                })
            })
            .collect();
        recordings.insert(
            id,
            serde_json::json!({
                "schematic": schematic,
                "runId": run.run_id,
                "layout": layout,
                "frames": frames,
            }),
        );
    }
    let path = Path::new(env!("CARGO_TARGET_TMPDIR")).join("bundled-example-frames.json");
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, serde_json::to_vec(&recordings).unwrap()).unwrap();
}

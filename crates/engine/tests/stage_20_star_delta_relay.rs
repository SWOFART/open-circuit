//! The Stage 20 star-delta relay through the public Engine.

use open_circuit_engine::{
    AdvanceRequest, CompileRequest, CompileResult, DeviceState, DiagnosticCode, Engine,
    OperatorPosition, ParameterId, RelayContactState, ResultSnapshot, SetOperatorStateRequest,
    SetOperatorStateResult, SetParameterRequest, SetParameterResult, StableId,
};
use serde_json::{Value, json};

const SOURCE: &str = "00000000-0000-4000-8000-000000002100";
const TIMER: &str = "00000000-0000-4000-8000-000000002101";
const CONTACT: &str = "00000000-0000-4000-8000-000000002102";

fn settings() -> Value {
    json!({"starSeconds": 0.003, "changeoverSeconds": 0.002})
}

/// A source feeding the coil. Equal node numbers are joined.
fn request(settings: &Value, volts: f64, contact: bool) -> CompileRequest {
    let mut schematic: Value = serde_json::from_str(include_str!(
        "../../../tests/golden/stage-1-divider.schematic.json"
    ))
    .unwrap();
    let mut parameters = json!({"coilResistanceOhms":240, "pickupCurrentAmps":0.08,
        "dropoutCurrentAmps":0.04, "closedResistanceOhms":0.01});
    for (name, value) in settings.as_object().unwrap() {
        parameters[name] = value.clone();
    }
    let part = |id: &str, type_id: &str, parameters: Value| {
        json!({"id": id, "position":{"x":0,"y":0}, "rotationDeg":0,
            "typeId": type_id, "parameters": parameters})
    };
    let pins = |id: &str, pins: &[(&str, i32)]| {
        let pins = pins
            .iter()
            .map(|(pin, node)| json!({"pinId": pin, "position":{"x": node, "y": 0}}))
            .collect::<Vec<_>>();
        json!({"componentId": id, "pins": pins})
    };
    let mut components = vec![
        part(
            SOURCE,
            "dc_voltage_source",
            json!({"voltageVolts": volts, "internalResistanceOhms": 0.1}),
        ),
        part(TIMER, "relay_star_delta", parameters),
    ];
    let mut geometry = vec![
        pins(SOURCE, &[("pin1", 0), ("pin2", 1)]),
        pins(
            TIMER,
            &[
                ("a1", 0),
                ("a2", 1),
                ("star1", 2),
                ("star2", 3),
                ("delta1", 4),
                ("delta2", 5),
            ],
        ),
    ];
    if contact {
        let mut driven = part(
            CONTACT,
            "driven_contact_no",
            json!({"closedContactResistanceOhms": 0.01}),
        );
        driven["driverCoilId"] = json!(TIMER);
        components.push(driven);
        geometry.push(pins(CONTACT, &[("common", 0), ("normally_open", 6)]));
        schematic["documentation"]["designators"] =
            json!([{"componentId": TIMER, "designator": "K1"}]);
    }
    schematic["components"] = Value::Array(components);
    schematic["wires"] = json!([]);
    schematic["referenceMarkers"] = json!([]);
    serde_json::from_value(json!({"schematic": schematic,
        "geometry": {"components": geometry}, "documentRevision": "0"}))
    .unwrap()
}

/// Star closed, delta closed, timing.
fn outputs(states: &[DeviceState], id: &str) -> (bool, bool, bool) {
    states
        .iter()
        .find_map(|state| match state {
            DeviceState::RelayStarDelta {
                component_id,
                star_on,
                delta_on,
                timing,
                ..
            } if component_id.as_str() == id => Some((*star_on, *delta_on, *timing)),
            _ => None,
        })
        .expect("a star-delta relay state")
}

fn level(changes: &Value, step: u64) -> bool {
    changes
        .as_array()
        .unwrap()
        .iter()
        .take_while(|change| change[0].as_u64().unwrap() <= step)
        .last()
        .is_some_and(|change| change[1].as_bool().unwrap())
}

fn fixtures() -> serde_json::Map<String, Value> {
    let file: Value = serde_json::from_str(include_str!(
        "../../../tests/golden/stage-20/time-relays.json"
    ))
    .unwrap();
    file["cases"].as_object().unwrap().clone()
}

#[test]
fn coil_edits_reproduce_the_fixtures() {
    let mut checked = 0;
    for (id, case) in fixtures() {
        // The `-at` cases need an input change in the sampled solution; the
        // timer's own test covers them.
        if case["type"] != "relay_star_delta" || id.ends_with("-at") {
            continue;
        }
        for segment in case["segments"].as_array().unwrap() {
            let coil = &segment["inputs"]["coil"];
            let changes = &segment["expected"]["changes"];
            let phases = segment["expected"]["phases"].as_array().unwrap();
            let volts = |step| if level(coil, step) { 24.0 } else { 0.0 };
            let mut engine = Engine::default();
            let compiled = engine.compile(request(&case["settings"], volts(0), false));
            let CompileResult::Success {
                run_id,
                initial_snapshot,
                ..
            } = compiled
            else {
                panic!("{id}: {compiled:?}");
            };
            let mut states = initial_snapshot.states;
            let mut revision = 0;
            for step in 0..=segment["lastStep"].as_u64().unwrap() {
                if step > 0 {
                    states = engine
                        .advance(AdvanceRequest {
                            run_id: run_id.clone(),
                            step_count: 1,
                        })
                        .unwrap()
                        .states;
                    if level(coil, step) != level(coil, step - 1) {
                        let edited = engine.set_parameter(SetParameterRequest {
                            run_id: run_id.clone(),
                            expected_document_revision: revision.to_string(),
                            document_revision: (revision + 1).to_string(),
                            component_id: StableId::parse(SOURCE).unwrap(),
                            parameter_id: ParameterId::VoltageVolts,
                            value: volts(step),
                        });
                        revision += 1;
                        let SetParameterResult::Success { snapshot, .. } = edited else {
                            panic!("{id}: {edited:?}");
                        };
                        states = snapshot.states;
                    }
                }
                let timing = phases.iter().any(|phase| {
                    phase[0].as_u64().unwrap() <= step
                        && phase[1].as_u64().is_none_or(|end| step < end)
                });
                let actual = outputs(&states, TIMER);
                assert!(!(actual.0 && actual.1), "{id}: overlap at step {step}");
                assert_eq!(
                    actual,
                    (
                        level(&changes["star"], step),
                        level(&changes["delta"], step),
                        timing
                    ),
                    "{id} at step {step}"
                );
            }
        }
        checked += 1;
    }
    assert!(checked > 6, "only {checked} cases matched");
}

#[test]
fn the_relay_cannot_drive_a_separate_contact() {
    let result = Engine::default().compile(request(&settings(), 24.0, true));
    let CompileResult::Failure { diagnostics, .. } = result else {
        panic!("a two-output relay must not drive a contact: {result:?}");
    };
    assert!(
        diagnostics
            .iter()
            .any(|diagnostic| diagnostic.code == DiagnosticCode::InvalidParameter)
    );
}

#[test]
fn times_outside_their_ranges_are_invalid_parameters() {
    for (name, value) in [
        ("starSeconds", 0.0),
        ("changeoverSeconds", 0.0),
        ("changeoverSeconds", 10.5),
    ] {
        let mut changed = settings();
        changed[name] = json!(value);
        let result = Engine::default().compile(request(&changed, 24.0, false));
        let CompileResult::Failure { diagnostics, .. } = result else {
            panic!("{name}={value} must be refused: {result:?}");
        };
        assert!(
            diagnostics
                .iter()
                .any(|diagnostic| diagnostic.code == DiagnosticCode::InvalidParameter),
            "{name}={value}: {diagnostics:?}"
        );
    }
}

fn part_id(number: u8) -> String {
    format!("00000000-0000-4000-8000-{number:012}")
}

/// The editor-drawn Stage 14 starter with its two on-delay relays replaced by
/// one star-delta relay in the same control wiring: the star path takes the
/// first relay's NC contact and the delta path the second relay's NO contact.
fn starter() -> CompileRequest {
    let mut drawing: Value = serde_json::from_str(include_str!(
        "../../../tests/golden/stage-14/timed-star-delta.request.json"
    ))
    .unwrap();
    let (first, second) = (part_id(7), part_id(8));
    let geometry = drawing["geometry"]["components"].as_array_mut().unwrap();
    let take = |parts: &[Value], id: &str, pin: &str| {
        parts
            .iter()
            .find(|part| part["componentId"] == id)
            .and_then(|part| {
                part["pins"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|entry| entry["pinId"] == pin)
            })
            .unwrap()["position"]
            .clone()
    };
    let pins = [
        ("a1", &first, "a1"),
        ("a2", &first, "a2"),
        ("star1", &first, "nc1"),
        ("star2", &first, "nc2"),
        ("delta1", &second, "no1"),
        ("delta2", &second, "no2"),
    ]
    .map(|(pin, id, old)| json!({"pinId": pin, "position": take(geometry, id, old)}));
    geometry.retain(|part| part["componentId"] != second);
    geometry
        .iter_mut()
        .find(|part| part["componentId"] == first)
        .unwrap()["pins"] = json!(pins);
    let components = drawing["schematic"]["components"].as_array_mut().unwrap();
    components.retain(|part| part["id"] != second);
    let relay = components
        .iter_mut()
        .find(|part| part["id"] == first)
        .unwrap();
    relay["typeId"] = json!("relay_star_delta");
    let parameters = relay["parameters"].as_object_mut().unwrap();
    parameters.remove("delaySeconds");
    parameters.insert("starSeconds".into(), json!(0.09));
    parameters.insert("changeoverSeconds".into(), json!(0.03));
    if let Some(designators) = drawing["schematic"]["documentation"]["designators"].as_array_mut() {
        designators.retain(|entry| entry["componentId"] != second);
    }
    serde_json::from_value(drawing).unwrap()
}

fn contactor_picked(states: &[DeviceState], part: u8) -> bool {
    states
        .iter()
        .find_map(|state| match state {
            DeviceState::Contactor {
                component_id,
                state,
                ..
            } if component_id.as_str() == part_id(part) => {
                Some(*state == RelayContactState::Picked)
            }
            _ => None,
        })
        .expect("a contactor state")
}

#[test]
fn a_star_delta_starter_runs_with_one_relay() {
    let mut engine = Engine::default();
    let compiled = engine.compile(starter());
    let CompileResult::Success { run_id, .. } = compiled else {
        panic!("{compiled:?}");
    };
    let advance = |engine: &mut Engine, step_count| -> ResultSnapshot {
        engine
            .advance(AdvanceRequest {
                run_id: run_id.clone(),
                step_count,
            })
            .unwrap()
    };
    let at_start = advance(&mut engine, 20);
    let closed = engine.set_operator_state(SetOperatorStateRequest {
        run_id: run_id.clone(),
        expected_document_revision: at_start.metadata.document_revision.clone(),
        document_revision: "start".into(),
        component_id: StableId::parse(part_id(4)).unwrap(),
        position: OperatorPosition::Closed,
    });
    assert!(
        matches!(closed, SetOperatorStateResult::Success { .. }),
        "{closed:?}"
    );

    let (mut star_steps, mut delta_steps, mut dead_steps) = (Vec::new(), Vec::new(), 0);
    let mut relay_changes = Vec::new();
    for step in 21..=200 {
        let frame = advance(&mut engine, 1);
        let (star_on, delta_on, _) = outputs(&frame.states, &part_id(7));
        assert!(!(star_on && delta_on), "relay overlap at step {step}");
        if relay_changes.last().map(|&(_, star, delta)| (star, delta)) != Some((star_on, delta_on))
        {
            relay_changes.push((step, star_on, delta_on));
        }
        let star = contactor_picked(&frame.states, 9);
        let delta = contactor_picked(&frame.states, 11);
        assert!(!(star && delta), "contactor overlap at step {step}");
        if star {
            star_steps.push(step);
        }
        if delta {
            delta_steps.push(step);
        }
        dead_steps +=
            u32::from(!star && !delta && delta_steps.is_empty() && !star_steps.is_empty());
    }
    assert!(star_steps.len() > 60, "star never ran: {star_steps:?}");
    assert!(!delta_steps.is_empty(), "delta never ran");
    assert_eq!(*delta_steps.last().unwrap(), 200);
    // The switch closes at step 20: 90 ms in star, a 30 ms pause, then delta.
    assert_eq!(
        relay_changes,
        [(21, true, false), (110, false, false), (140, false, true)]
    );
    // The contactors lag the relay, but still leave a step with neither closed.
    assert!(dead_steps > 0, "no dead interval between the contactors");
}

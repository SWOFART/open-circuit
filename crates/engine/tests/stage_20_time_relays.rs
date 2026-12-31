//! Stage 20 time relays through the public Engine.

use open_circuit_engine::{
    AdvanceRequest, CompileRequest, CompileResult, DeviceState, DiagnosticCode, Engine,
    ParameterId, RelayContactState, SetParameterRequest, SetParameterResult, StableId,
};
use serde_json::{Value, json};

const SOURCE: &str = "00000000-0000-4000-8000-000000002000";
const TIMER: &str = "00000000-0000-4000-8000-000000002001";
const CONTACT: &str = "00000000-0000-4000-8000-000000002002";

fn parameters(extra: &Value) -> Value {
    let mut parameters = json!({"coilResistanceOhms":240, "pickupCurrentAmps":0.08,
        "dropoutCurrentAmps":0.04, "closedResistanceOhms":0.01});
    for (name, value) in extra.as_object().unwrap() {
        parameters[name] = value.clone();
    }
    parameters
}

fn component(id: &str, type_id: &str, parameters: Value) -> Value {
    json!({"id": id, "position":{"x":0,"y":0}, "rotationDeg":0,
        "typeId": type_id, "parameters": parameters})
}

fn pins(id: &str, pins: &[(&str, i32)]) -> Value {
    let pins = pins
        .iter()
        .map(|(pin, node)| json!({"pinId": pin, "position":{"x": node, "y": 0}}))
        .collect::<Vec<_>>();
    json!({"componentId": id, "pins": pins})
}

/// A source feeding the relay coil. Equal node numbers are joined. With
/// `feedback` the relay's own NC contact is in series with the coil.
fn request(
    type_id: &str,
    settings: &Value,
    volts: f64,
    feedback: bool,
    contact: Option<(Value, Value)>,
) -> CompileRequest {
    let mut schematic: Value = serde_json::from_str(include_str!(
        "../../../tests/golden/stage-1-divider.schematic.json"
    ))
    .unwrap();
    let mut components = vec![
        component(
            SOURCE,
            "dc_voltage_source",
            json!({"voltageVolts": volts, "internalResistanceOhms": 0.1}),
        ),
        component(TIMER, type_id, parameters(settings)),
    ];
    let coil = if feedback { 1 } else { 0 };
    let nc = if feedback { [0, 1] } else { [5, 6] };
    let mut geometry = vec![
        pins(SOURCE, &[("pin1", 0), ("pin2", 2)]),
        pins(
            TIMER,
            &[
                ("a1", coil),
                ("a2", 2),
                ("no1", 3),
                ("no2", 4),
                ("nc1", nc[0]),
                ("nc2", nc[1]),
            ],
        ),
    ];
    let mut designators = vec![];
    if let Some((part, part_geometry)) = contact {
        components.push(part);
        geometry.push(part_geometry);
        designators.push(json!({"componentId": TIMER, "designator": "K1"}));
    }
    schematic["components"] = Value::Array(components);
    schematic["wires"] = json!([]);
    schematic["referenceMarkers"] = json!([]);
    if !designators.is_empty() {
        schematic["documentation"]["designators"] = Value::Array(designators);
    }
    serde_json::from_value(json!({"schematic": schematic,
        "geometry": {"components": geometry}, "documentRevision": "0"}))
    .unwrap()
}

#[derive(Debug, PartialEq)]
struct Output {
    on: bool,
    timing: bool,
}

fn output(states: &[DeviceState]) -> Output {
    states
        .iter()
        .find_map(|state| match state {
            DeviceState::RelayPulseOn {
                output_on, timing, ..
            }
            | DeviceState::RelayPulseOff {
                output_on, timing, ..
            }
            | DeviceState::RelayOnOffDelay {
                output_on, timing, ..
            }
            | DeviceState::RelayFlasher {
                output_on, timing, ..
            } => Some(Output {
                on: *output_on,
                timing: *timing,
            }),
            _ => None,
        })
        .expect("a time relay state")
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

fn new_type(case: &Value) -> Option<&str> {
    case["type"].as_str().filter(|type_id| {
        [
            "relay_pulse_on",
            "relay_pulse_off",
            "relay_on_off_delay",
            "relay_flasher",
        ]
        .contains(type_id)
    })
}

/// Operator edits happen after a step has completed its deadlines, so the
/// `-at` deadline cases are covered by the timer's own test instead.
#[test]
fn coil_edits_reproduce_the_fixtures() {
    let mut checked = 0;
    for (id, case) in fixtures() {
        let Some(type_id) = new_type(&case) else {
            continue;
        };
        if !case["feedback"].is_null() || id.ends_with("-at") {
            continue;
        }
        // Reset is a new compile, so every segment starts a new engine.
        for segment in case["segments"].as_array().unwrap() {
            let coil = &segment["inputs"]["coil"];
            let changes = &segment["expected"]["changes"]["output"];
            let phases = segment["expected"]["phases"].as_array().unwrap();
            let volts = |step| if level(coil, step) { 24.0 } else { 0.0 };
            let mut engine = Engine::default();
            let compiled =
                engine.compile(request(type_id, &case["settings"], volts(0), false, None));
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
                assert_eq!(
                    output(&states),
                    Output {
                        on: level(changes, step),
                        timing
                    },
                    "{id} at step {step}"
                );
            }
        }
        checked += 1;
    }
    assert!(checked > 15, "only {checked} cases matched");
}

#[test]
fn own_contact_feedback_matches_the_fixtures() {
    let mut checked = 0;
    for (id, case) in fixtures() {
        let Some(type_id) = new_type(&case) else {
            continue;
        };
        if case["feedback"] != "coil" {
            continue;
        }
        let segment = &case["segments"][0];
        let expected = &segment["expected"];
        let mut engine = Engine::default();
        let compiled = engine.compile(request(type_id, &case["settings"], 24.0, true, None));
        checked += 1;
        if !expected["error"].is_null() {
            assert_eq!(expected["error"]["step"], 0, "{id}");
            let CompileResult::Failure { diagnostics, .. } = compiled else {
                panic!("{id} should chatter: {compiled:?}");
            };
            assert!(
                diagnostics
                    .iter()
                    .any(|diagnostic| diagnostic.code == DiagnosticCode::EventChatter),
                "{id}: {diagnostics:?}"
            );
            continue;
        }
        let CompileResult::Success { run_id, .. } = compiled else {
            panic!("{id}: {compiled:?}");
        };
        for step in 1..=segment["lastStep"].as_u64().unwrap() {
            let states = engine
                .advance(AdvanceRequest {
                    run_id: run_id.clone(),
                    step_count: 1,
                })
                .unwrap()
                .states;
            assert_eq!(
                output(&states).on,
                level(&expected["changes"]["output"], step),
                "{id} at step {step}"
            );
        }
    }
    assert_eq!(checked, 8);
}

#[test]
fn batched_and_single_step_advances_are_equal() {
    let settings = json!({"onDelaySeconds": 0.003, "offDelaySeconds": 0.005});
    let run = |counts: &[u32]| {
        let mut engine = Engine::default();
        let CompileResult::Success { run_id, .. } =
            engine.compile(request("relay_on_off_delay", &settings, 24.0, true, None))
        else {
            panic!("compile failed");
        };
        let mut last = None;
        for &step_count in counts {
            last = Some(
                engine
                    .advance(AdvanceRequest {
                        run_id: run_id.clone(),
                        step_count,
                    })
                    .unwrap(),
            );
        }
        let last = last.unwrap();
        (last.values, last.states)
    };
    assert_eq!(run(&[1; 40]), run(&[40]));
}

fn contact(type_id: &str, driver: &str) -> (Value, Value) {
    let mut part = component(
        CONTACT,
        type_id,
        json!({"closedContactResistanceOhms": 0.01}),
    );
    part["driverCoilId"] = json!(driver);
    let pin_names: &[(&str, i32)] = match type_id {
        "driven_contact_no" => &[("common", 0), ("normally_open", 7)],
        "driven_contact_nc" => &[("common", 0), ("normally_closed", 7)],
        _ => &[("common", 0), ("normally_open", 7), ("normally_closed", 8)],
    };
    (part, pins(CONTACT, pin_names))
}

#[test]
fn drawn_contacts_follow_single_output_time_relays() {
    let relays = [
        ("relay_on_delay", json!({"delaySeconds": 0.003})),
        ("relay_off_delay", json!({"delaySeconds": 0.003})),
        ("relay_pulse_on", json!({"pulseSeconds": 0.003})),
        ("relay_pulse_off", json!({"pulseSeconds": 0.003})),
        (
            "relay_on_off_delay",
            json!({"onDelaySeconds": 0.003, "offDelaySeconds": 0.003}),
        ),
        (
            "relay_flasher",
            json!({"onSeconds": 0.01, "offSeconds": 0.01, "startWithPulse": 1}),
        ),
    ];
    for (type_id, settings) in relays {
        for contact_type in [
            "driven_contact_no",
            "driven_contact_nc",
            "driven_contact_changeover",
        ] {
            let mut engine = Engine::default();
            let compiled = engine.compile(request(
                type_id,
                &settings,
                24.0,
                false,
                Some(contact(contact_type, TIMER)),
            ));
            let CompileResult::Success {
                run_id,
                initial_snapshot,
                ..
            } = compiled
            else {
                panic!("{type_id}/{contact_type}: {compiled:?}");
            };
            let mut states = initial_snapshot.states;
            for step in 0..=25 {
                if step > 0 {
                    states = engine
                        .advance(AdvanceRequest {
                            run_id: run_id.clone(),
                            step_count: 1,
                        })
                        .unwrap()
                        .states;
                }
                let (on, transition) = states
                    .iter()
                    .find_map(|state| match state {
                        DeviceState::RelayOnDelay {
                            output_on,
                            last_transition_time_seconds,
                            ..
                        }
                        | DeviceState::RelayOffDelay {
                            output_on,
                            last_transition_time_seconds,
                            ..
                        }
                        | DeviceState::RelayPulseOn {
                            output_on,
                            last_transition_time_seconds,
                            ..
                        }
                        | DeviceState::RelayPulseOff {
                            output_on,
                            last_transition_time_seconds,
                            ..
                        }
                        | DeviceState::RelayOnOffDelay {
                            output_on,
                            last_transition_time_seconds,
                            ..
                        }
                        | DeviceState::RelayFlasher {
                            output_on,
                            last_transition_time_seconds,
                            ..
                        } => Some((*output_on, *last_transition_time_seconds)),
                        _ => None,
                    })
                    .unwrap();
                let driven = states
                    .iter()
                    .find_map(|state| match state {
                        DeviceState::Relay {
                            component_id,
                            state,
                            last_transition_time_seconds,
                        } if component_id.as_str() == CONTACT => {
                            Some((*state, *last_transition_time_seconds))
                        }
                        _ => None,
                    })
                    .unwrap_or_else(|| panic!("{type_id}/{contact_type}: {states:?}"));
                let expected = if on {
                    RelayContactState::Picked
                } else {
                    RelayContactState::Released
                };
                assert_eq!(
                    driven,
                    (expected, transition),
                    "{type_id}/{contact_type} at step {step}"
                );
            }
        }
    }
}

#[test]
fn a_contact_cannot_name_a_part_without_a_single_output() {
    let result = Engine::default().compile(request(
        "relay_pulse_on",
        &json!({"pulseSeconds": 0.003}),
        24.0,
        false,
        Some(contact("driven_contact_no", SOURCE)),
    ));
    let CompileResult::Failure { diagnostics, .. } = result else {
        panic!("a source must not drive a contact: {result:?}");
    };
    assert!(
        diagnostics
            .iter()
            .any(|diagnostic| diagnostic.code == DiagnosticCode::InvalidParameter)
    );
}

#[test]
fn a_flasher_phase_below_the_minimum_is_an_invalid_parameter() {
    for (name, value) in [
        ("onSeconds", 0.009),
        ("offSeconds", 0.009),
        ("onSeconds", 3601.0),
        ("startWithPulse", 0.5),
        ("startWithPulse", 2.0),
    ] {
        let mut settings = json!({"onSeconds": 0.01, "offSeconds": 0.01, "startWithPulse": 1});
        settings[name] = json!(value);
        let result =
            Engine::default().compile(request("relay_flasher", &settings, 24.0, false, None));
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

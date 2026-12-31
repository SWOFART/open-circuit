//! The Stage 20 relays with a control input through the public Engine.

use open_circuit_engine::{
    AdvanceRequest, CompileRequest, CompileResult, DeviceState, DiagnosticCode, Engine,
    ParameterId, ResultSnapshot, SetParameterRequest, SetParameterResult, StableId,
};
use serde_json::{Value, json};

const SUPPLY: &str = "00000000-0000-4000-8000-000000002200";
const TIMER: &str = "00000000-0000-4000-8000-000000002201";
const SIGNAL: &str = "00000000-0000-4000-8000-000000002202";
const CONTACT: &str = "00000000-0000-4000-8000-000000002203";

#[derive(Clone, Copy, PartialEq)]
enum Wiring {
    Plain,
    /// The relay's own NC contact in series with the supply or with B1.
    FeedbackSupply,
    FeedbackSignal,
    /// A separately drawn NO contact driven by the relay.
    DrivenContact,
}

/// A supply on A1/A2 and a second source on B1/A2. Equal node numbers are joined.
fn request(
    type_id: &str,
    settings: &Value,
    supply_volts: f64,
    signal_volts: f64,
    wiring: Wiring,
) -> CompileRequest {
    let mut schematic: Value = serde_json::from_str(include_str!(
        "../../../tests/golden/stage-1-divider.schematic.json"
    ))
    .unwrap();
    let mut parameters = json!({"coilResistanceOhms":240, "pickupCurrentAmps":0.08,
        "dropoutCurrentAmps":0.04, "closedResistanceOhms":0.01, "controlResistanceOhms":2400,
        "controlPickupCurrentAmps":0.008, "controlDropoutCurrentAmps":0.004});
    for (name, value) in settings.as_object().unwrap() {
        parameters[name] = value.clone();
    }
    let part = |id: &str, type_id: &str, parameters: Value| {
        json!({"id": id, "position":{"x":0,"y":0}, "rotationDeg":0,
            "typeId": type_id, "parameters": parameters})
    };
    let source = |id, volts: f64| {
        part(
            id,
            "dc_voltage_source",
            json!({"voltageVolts": volts, "internalResistanceOhms": 0.1}),
        )
    };
    let pins = |id: &str, pins: &[(&str, i32)]| {
        let pins = pins
            .iter()
            .map(|(pin, node)| json!({"pinId": pin, "position":{"x": node, "y": 0}}))
            .collect::<Vec<_>>();
        json!({"componentId": id, "pins": pins})
    };
    let supply_node = if wiring == Wiring::FeedbackSupply {
        2
    } else {
        0
    };
    let signal_node = if wiring == Wiring::FeedbackSignal {
        4
    } else {
        3
    };
    let nc = match wiring {
        Wiring::FeedbackSupply => (supply_node, 0),
        Wiring::FeedbackSignal => (signal_node, 3),
        _ => (7, 8),
    };
    let mut components = vec![
        source(SUPPLY, supply_volts),
        source(SIGNAL, signal_volts),
        part(TIMER, type_id, parameters),
    ];
    let mut geometry = vec![
        pins(SUPPLY, &[("pin1", supply_node), ("pin2", 1)]),
        pins(SIGNAL, &[("pin1", signal_node), ("pin2", 1)]),
        pins(
            TIMER,
            &[
                ("a1", 0),
                ("a2", 1),
                ("b1", 3),
                ("no1", 5),
                ("no2", 6),
                ("nc1", nc.0),
                ("nc2", nc.1),
            ],
        ),
    ];
    if wiring == Wiring::DrivenContact {
        let mut driven = part(
            CONTACT,
            "driven_contact_no",
            json!({"closedContactResistanceOhms": 0.01}),
        );
        driven["driverCoilId"] = json!(TIMER);
        components.push(driven);
        geometry.push(pins(CONTACT, &[("common", 0), ("normally_open", 9)]));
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

/// Output closed, timing, supply detector, control detector.
fn relay(states: &[DeviceState]) -> (bool, bool, bool, bool) {
    states
        .iter()
        .find_map(|state| match state {
            DeviceState::RelayControlOffDelay {
                energized,
                output_on,
                timing,
                control_on,
                ..
            }
            | DeviceState::RelayControlPulse {
                energized,
                output_on,
                timing,
                control_on,
                ..
            } => Some((*output_on, *timing, *energized, *control_on)),
            _ => None,
        })
        .expect("a control input relay state")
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

fn control_cases() -> Vec<(String, Value)> {
    fixtures()
        .into_iter()
        .filter(|(_, case)| case["type"].as_str().unwrap().starts_with("relay_control_"))
        .collect()
}

struct Run {
    engine: Engine,
    run_id: StableId,
    revision: u32,
}

impl Run {
    fn start(request: CompileRequest) -> (Self, ResultSnapshot) {
        let mut engine = Engine::default();
        let compiled = engine.compile(request);
        let CompileResult::Success {
            run_id,
            initial_snapshot,
            ..
        } = compiled
        else {
            panic!("{compiled:?}");
        };
        let run = Self {
            engine,
            run_id,
            revision: 0,
        };
        (run, initial_snapshot)
    }

    fn step(&mut self) -> ResultSnapshot {
        self.engine
            .advance(AdvanceRequest {
                run_id: self.run_id.clone(),
                step_count: 1,
            })
            .unwrap()
    }

    fn set_volts(&mut self, source: &str, volts: f64) -> ResultSnapshot {
        let edited = self.engine.set_parameter(SetParameterRequest {
            run_id: self.run_id.clone(),
            expected_document_revision: self.revision.to_string(),
            document_revision: (self.revision + 1).to_string(),
            component_id: StableId::parse(source).unwrap(),
            parameter_id: ParameterId::VoltageVolts,
            value: volts,
        });
        self.revision += 1;
        let SetParameterResult::Success { snapshot, .. } = edited else {
            panic!("{edited:?}");
        };
        snapshot
    }
}

#[test]
fn input_edits_reproduce_the_fixtures() {
    let mut checked = 0;
    for (id, case) in control_cases() {
        // The `-at` cases need an input change in the sampled solution; the
        // timer's own test covers them.
        if !case["feedback"].is_null() || id.ends_with("-at") {
            continue;
        }
        let type_id = case["type"].as_str().unwrap();
        for segment in case["segments"].as_array().unwrap() {
            let inputs = [
                (SUPPLY, &segment["inputs"]["coil"]),
                (SIGNAL, &segment["inputs"]["b1"]),
            ];
            let volts = |changes: &Value, step| if level(changes, step) { 24.0 } else { 0.0 };
            let (mut run, mut snapshot) = Run::start(request(
                type_id,
                &case["settings"],
                volts(inputs[0].1, 0),
                volts(inputs[1].1, 0),
                Wiring::Plain,
            ));
            let phases = segment["expected"]["phases"].as_array().unwrap();
            for step in 0..=segment["lastStep"].as_u64().unwrap() {
                if step > 0 {
                    snapshot = run.step();
                    for (source, changes) in inputs {
                        if level(changes, step) != level(changes, step - 1) {
                            snapshot = run.set_volts(source, volts(changes, step));
                        }
                    }
                }
                let timing = phases.iter().any(|phase| {
                    phase[0].as_u64().unwrap() <= step
                        && phase[1].as_u64().is_none_or(|end| step < end)
                });
                // The two detectors are independent of each other.
                assert_eq!(
                    relay(&snapshot.states),
                    (
                        level(&segment["expected"]["changes"]["output"], step),
                        timing,
                        level(inputs[0].1, step),
                        level(inputs[1].1, step),
                    ),
                    "{id} at step {step}"
                );
            }
        }
        checked += 1;
    }
    assert!(checked > 10, "only {checked} cases matched");
}

#[test]
fn own_contact_feedback_matches_the_fixtures() {
    let mut checked = 0;
    for (id, case) in control_cases() {
        let wiring = match case["feedback"].as_str() {
            Some("coil") => Wiring::FeedbackSupply,
            Some("b1") => Wiring::FeedbackSignal,
            _ => continue,
        };
        let segment = &case["segments"][0];
        let expected = &segment["expected"];
        let mut engine = Engine::default();
        let type_id = case["type"].as_str().unwrap();
        let compiled = engine.compile(request(type_id, &case["settings"], 24.0, 24.0, wiring));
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
                relay(&states).0,
                level(&expected["changes"]["output"], step),
                "{id} at step {step}"
            );
        }
    }
    assert_eq!(checked, 5);
}

fn settings(type_id: &str) -> Value {
    if type_id == "relay_control_off_delay" {
        json!({"delaySeconds": 0.003})
    } else {
        json!({"pulseSeconds": 0.003})
    }
}

#[test]
fn a_separately_drawn_contact_follows_each_control_relay() {
    for type_id in ["relay_control_off_delay", "relay_control_pulse"] {
        let (mut run, mut snapshot) = Run::start(request(
            type_id,
            &settings(type_id),
            24.0,
            24.0,
            Wiring::DrivenContact,
        ));
        let mut seen = Vec::new();
        for step in 0..8 {
            if step > 0 {
                snapshot = run.step();
            }
            if step == 2 {
                snapshot = run.set_volts(SIGNAL, 0.0);
            }
            let picked = snapshot
                .states
                .iter()
                .any(|state| matches!(state,
                    DeviceState::Relay { component_id, state: open_circuit_engine::RelayContactState::Picked, .. }
                        if component_id.as_str() == CONTACT));
            assert_eq!(
                picked,
                relay(&snapshot.states).0,
                "{type_id} at step {step}"
            );
            seen.push(picked);
        }
        assert!(
            seen.contains(&true) && seen.contains(&false),
            "{type_id}: {seen:?}"
        );
    }
}

#[test]
fn control_parameters_outside_their_ranges_are_invalid() {
    for (name, value) in [
        ("controlResistanceOhms", 0.5),
        ("controlPickupCurrentAmps", 0.0),
        ("controlDropoutCurrentAmps", 0.008),
    ] {
        for type_id in ["relay_control_off_delay", "relay_control_pulse"] {
            let mut changed = settings(type_id);
            changed[name] = json!(value);
            let result =
                Engine::default().compile(request(type_id, &changed, 24.0, 0.0, Wiring::Plain));
            let CompileResult::Failure { diagnostics, .. } = result else {
                panic!("{type_id} {name}={value} must be refused: {result:?}");
            };
            assert!(
                diagnostics
                    .iter()
                    .any(|diagnostic| diagnostic.code == DiagnosticCode::InvalidParameter),
                "{type_id} {name}={value}: {diagnostics:?}"
            );
        }
    }
}

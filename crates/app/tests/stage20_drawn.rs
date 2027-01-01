//! The editor-drawn Stage 20 circuits run through the native simulation core.

mod common;

use common::Run;
use open_circuit_engine::{
    CompileRequest, ComponentSpec, DeviceState, OperatorPosition, ResultSnapshot,
};

const FLASHING_LAMP: &str =
    include_str!("../../../tests/golden/stage-20/flashing-lamp.request.json");
const PULSE_CONTROL: &str =
    include_str!("../../../tests/golden/stage-20/pulse-control.request.json");
const STAR_DELTA_CONTACTS: &str =
    include_str!("../../../tests/golden/stage-20/star-delta-contacts.request.json");

fn start(drawing: &str) -> Run {
    let request: CompileRequest = serde_json::from_str(drawing).expect("editor-drawn request");
    Run::start_every_step(request)
}

fn lit(frame: &ResultSnapshot) -> bool {
    frame
        .states
        .iter()
        .find_map(|state| match state {
            DeviceState::Lamp { lit, .. } => Some(*lit),
            _ => None,
        })
        .expect("lamp state")
}

#[test]
fn the_flasher_contact_blinks_the_lamp() {
    let mut run = start(FLASHING_LAMP);
    assert!(lit(&run.initial_snapshot));
    run.advance(1_200);
    for (step, expected) in [(499, true), (500, false), (999, false), (1_000, true)] {
        assert_eq!(lit(&run.frame_at(step).0), expected, "step {step}");
    }
}

#[test]
fn a_held_button_gives_one_lamp_pulse() {
    let mut run = start(PULSE_CONTROL);
    assert!(!lit(&run.initial_snapshot));
    run.advance(10);
    run.set_operator_state(
        "00000000-0000-4000-8000-000000000002",
        OperatorPosition::Pressed,
    );
    run.advance(800);
    assert!(lit(&run.frame_at(100).0));
    assert!(lit(&run.frame_at(500).0));
    assert!(!lit(&run.frame_at(520).0));
    assert!(!lit(&run.frame_at(800).0));
}

/// The lamp with the given part number.
fn lamp(frame: &ResultSnapshot, part: u8) -> bool {
    let id = format!("00000000-0000-4000-8000-{part:012}");
    frame
        .states
        .iter()
        .find_map(|state| match state {
            DeviceState::Lamp { component_id, lit } if component_id.as_str() == id => Some(*lit),
            _ => None,
        })
        .expect("lamp state")
}

#[test]
fn each_contact_follows_its_output_of_a_star_delta_coil() {
    let mut run = start(STAR_DELTA_CONTACTS);
    run.advance(300);
    for (step, star, delta) in [(50, true, false), (120, false, false), (250, false, true)] {
        let frame = &run.frame_at(step).0;
        assert_eq!(
            (lamp(frame, 4), lamp(frame, 6)),
            (star, delta),
            "step {step}"
        );
    }
}

/// The button circuit with another function, a 100 ms time and a 50 ms second time.
fn with_function(number: u8) -> Run {
    let mut request: CompileRequest =
        serde_json::from_str(PULSE_CONTROL).expect("editor-drawn request");
    for component in &mut request.schematic.components {
        if let ComponentSpec::TimeRelayCoil { parameters, .. } = component {
            parameters.function = f64::from(number);
            parameters.time_seconds = 0.1;
            parameters.second_time_seconds = 0.05;
        }
    }
    let mut run = Run::start_every_step(request);
    let button = "00000000-0000-4000-8000-000000000002";
    run.advance(10);
    run.set_operator_state(button, OperatorPosition::Pressed);
    run.advance(300);
    run.set_operator_state(button, OperatorPosition::Released);
    run.advance(300);
    run
}

#[test]
fn the_delay_and_release_functions_time_the_contact() {
    // The button is held from about step 11 to step 311.
    for (function, expected) in [
        // On-delay: closes 100 ms after the press and opens on release.
        (1, [(50, false), (200, true), (340, false), (500, false)]),
        // Off-delay: closes on the press and opens 100 ms after the release.
        (2, [(50, true), (200, true), (340, true), (500, false)]),
        // Both: 100 ms to close, 50 ms to open.
        (3, [(50, false), (200, true), (340, true), (500, false)]),
        // Pulse on release: 100 ms from the release.
        (5, [(50, false), (200, false), (340, true), (500, false)]),
    ] {
        let run = with_function(function);
        for (step, closed) in expected {
            assert_eq!(
                lit(&run.frame_at(step).0),
                closed,
                "function {function}, step {step}"
            );
        }
    }
}

/// The button circuit fed by 50 Hz instead of 24 V DC.
fn alternating(volts: f64, number: u8) -> Run {
    let mut value: serde_json::Value =
        serde_json::from_str(PULSE_CONTROL).expect("editor-drawn request");
    let parts = &mut value["schematic"]["components"];
    parts[0]["typeId"] = "ac_voltage_source".into();
    parts[0]["parameters"] = serde_json::json!({
        "voltageRmsVolts": volts, "frequencyHz": 50.0,
        "phaseOffsetDegrees": 0.0, "internalResistanceOhms": 0.0
    });
    parts[2]["parameters"]["function"] = number.into();
    parts[2]["parameters"]["timeSeconds"] = 0.1.into();
    let mut run = Run::start_every_step(serde_json::from_value(value).expect("request"));
    let button = "00000000-0000-4000-8000-000000000002";
    run.advance(10);
    run.set_operator_state(button, OperatorPosition::Pressed);
    run.advance(300);
    run.set_operator_state(button, OperatorPosition::Released);
    run.advance(300);
    run
}

#[test]
fn an_alternating_supply_does_not_restart_the_delay() {
    for volts in [24.0, 230.0] {
        let on_delay = alternating(volts, 1);
        let off_delay = alternating(volts, 2);
        // The lamp is on the same supply: read the contact, not the momentary lamp voltage.
        let closed = |run: &Run, step| {
            run.frame_at(step).0.states.iter().any(|state| {
                matches!(state, DeviceState::Relay { state, .. }
                    if *state == open_circuit_engine::RelayContactState::Picked)
            })
        };
        for (step, on, off) in [
            (50, false, true),
            (200, true, true),
            (300, true, true),
            (500, false, false),
        ] {
            assert_eq!(
                closed(&on_delay, step),
                on,
                "{volts} V on-delay, step {step}"
            );
            assert_eq!(
                closed(&off_delay, step),
                off,
                "{volts} V off-delay, step {step}"
            );
        }
    }
}

//! The editor-drawn Stage 20 circuits run through the native simulation core.

mod common;

use common::Run;
use open_circuit_engine::{CompileRequest, DeviceState, OperatorPosition, ResultSnapshot};

const FLASHING_LAMP: &str =
    include_str!("../../../tests/golden/stage-20/flashing-lamp.request.json");
const PULSE_CONTROL: &str =
    include_str!("../../../tests/golden/stage-20/pulse-control.request.json");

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

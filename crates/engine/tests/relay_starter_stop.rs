//! The owner's direct-on-line starter at 230 V, 50 Hz, built from pins that share points
//! (issues #408, #409, #411 and #412): three linked contacts to the motor, a Stop button
//! (normally closed), a Start button (normally open) with a linked seal-in contact in parallel,
//! and the coil to the neutral. The motor is the three-terminal one, so these cases also keep
//! the run alive through the cut of a motor's current.

use open_circuit_engine::{
    AdvanceRequest, CompileRequest, CompileResult, DeviceState, Engine, OperatorPosition,
    RelayContactState, ResultLayout, ResultSnapshot, SetOperatorStateRequest,
    SetOperatorStateResult, StableId,
};
use serde_json::{Value, json};

const SOURCE: &str = "00000000-0000-4000-8000-000000000001";
const MOTOR: &str = "00000000-0000-4000-8000-000000000002";
const POWER: [&str; 3] = [
    "00000000-0000-4000-8000-000000000003",
    "00000000-0000-4000-8000-000000000004",
    "00000000-0000-4000-8000-000000000005",
];
const STOP: &str = "00000000-0000-4000-8000-000000000006";
const START: &str = "00000000-0000-4000-8000-000000000007";
const SEAL: &str = "00000000-0000-4000-8000-000000000008";
const COIL: &str = "00000000-0000-4000-8000-000000000009";

fn point(name: &str) -> Value {
    let (x, y) = match name {
        "l1" => (0, 0),
        "l2" => (0, 2),
        "l3" => (0, 4),
        "n" => (0, 6),
        "t1" => (10, 0),
        "t2" => (10, 2),
        "t3" => (10, 4),
        "pe" => (12, 8),
        "x" => (20, 0),
        "y" => (20, 2),
        // A node of the coil branch that nothing else touches.
        "open" => (30, 0),
        other => panic!("unknown net {other}"),
    };
    json!({ "x": x, "y": y })
}

fn pins(id: &str, pins: &[(&str, &str)]) -> Value {
    json!({
        "componentId": id,
        "pins": pins.iter().map(|(pin, net)| json!({"pinId": pin, "position": point(net)})).collect::<Vec<_>>(),
    })
}

/// `coil_a1` is the net the coil's A1 is on: `y` in the working circuit, `open` for a coil
/// branch that is connected to nothing.
fn request(coil_a1: &str, with_coil: bool) -> CompileRequest {
    let mut components = vec![
        json!({
            "typeId": "three_phase_source_star", "id": SOURCE, "position": {"x": 0, "y": 0},
            "rotationDeg": 0,
            "parameters": {"phaseVoltageRmsVolts": 230, "frequencyHz": 50, "phaseOffsetDegrees": 0,
                           "internalResistanceOhms": 0.1, "reversedSequence": 0},
            "distributedTerminals": {"l1": point("l1"), "l2": point("l2"), "l3": point("l3"), "n": point("n")},
        }),
        json!({
            "typeId": "induction_motor_three_terminal", "id": MOTOR, "position": {"x": 10, "y": 2},
            "rotationDeg": 0,
            "parameters": {"statorResistanceOhms": 1, "rotorResistanceOhms": 1,
                "statorLeakageHenries": 0.005, "rotorLeakageHenries": 0.005, "magnetizingHenries": 0.1,
                "polePairs": 2, "rotorInertiaKilogramMetersSquared": 0.02,
                "viscousFrictionNewtonMeterSecondsPerRadian": 0.01, "loadTorqueNewtonMeters": 0,
                "windingConnection": 0, "frequencyHz": 50, "touchVoltageLimitVolts": 50},
        }),
    ];
    let driver = with_coil.then_some(COIL);
    for id in POWER.iter().chain([&SEAL]) {
        let mut contact = json!({
            "typeId": "driven_contact_no", "id": id, "position": {"x": 5, "y": 5},
            "rotationDeg": 0, "parameters": {"closedContactResistanceOhms": 0.1},
        });
        if let Some(coil) = driver {
            contact["driverCoilId"] = json!(coil);
        }
        components.push(contact);
    }
    components.push(json!({
        "typeId": "push_button_nc", "id": STOP, "position": {"x": 1, "y": 5}, "rotationDeg": 0,
        "parameters": {"closedResistanceOhms": 0.01}}));
    components.push(json!({
        "typeId": "push_button_no", "id": START, "position": {"x": 2, "y": 5}, "rotationDeg": 0,
        "parameters": {"closedResistanceOhms": 0.01}}));
    if with_coil {
        components.push(json!({
            "typeId": "control_coil", "id": COIL, "position": {"x": 3, "y": 5}, "rotationDeg": 0,
            "parameters": {"coilResistanceOhms": 100, "coilInductanceHenries": 0.5,
                           "pickupCurrentAmps": 0.04, "dropoutCurrentAmps": 0.02}}));
    }

    let mut geometry = vec![
        pins(
            SOURCE,
            &[("l1", "l1"), ("l2", "l2"), ("l3", "l3"), ("n", "n")],
        ),
        pins(
            MOTOR,
            &[("t1", "t1"), ("t2", "t2"), ("t3", "t3"), ("pe", "pe")],
        ),
    ];
    for (id, (line, motor)) in POWER.iter().zip([("l1", "t1"), ("l2", "t2"), ("l3", "t3")]) {
        geometry.push(pins(id, &[("normally_open", line), ("common", motor)]));
    }
    geometry.push(pins(STOP, &[("pin1", "l1"), ("pin2", "x")]));
    geometry.push(pins(START, &[("pin1", "x"), ("pin2", "y")]));
    geometry.push(pins(SEAL, &[("normally_open", "x"), ("common", "y")]));
    if with_coil {
        geometry.push(pins(COIL, &[("a1", coil_a1), ("a2", "n")]));
    }

    serde_json::from_value(json!({
        "schematic": {
            "schemaVersion": 4, "components": components, "wires": [], "junctions": [],
            "referenceMarkers": [], "rails": [],
            "documentation": {"designators": [], "wireNumbers": [], "terminals": [], "notes": [],
                              "titleBlock": {"title": "", "drawingNumber": "", "revision": "", "author": "", "company": "", "date": ""},
                              "sheets": []},
        },
        "geometry": {"components": geometry},
        "documentRevision": "rev-1",
    }))
    .unwrap()
}

struct Run {
    revision: u32,
    engine: Engine,
    layout: ResultLayout,
    snapshot: ResultSnapshot,
}

impl Run {
    fn start(request: CompileRequest) -> Self {
        let mut engine = Engine::default();
        let CompileResult::Success {
            layout,
            initial_snapshot,
            ..
        } = engine.compile(request)
        else {
            panic!("the starter must compile");
        };
        Self {
            revision: 1,
            engine,
            layout,
            snapshot: initial_snapshot,
        }
    }

    fn advance(&mut self, steps: u32) {
        self.snapshot = self
            .engine
            .advance(AdvanceRequest {
                run_id: self.snapshot.metadata.run_id.clone(),
                step_count: steps,
            })
            .unwrap();
    }

    fn operate(&mut self, id: &str, position: OperatorPosition) {
        let result = self.engine.set_operator_state(SetOperatorStateRequest {
            run_id: self.snapshot.metadata.run_id.clone(),
            expected_document_revision: format!("rev-{}", self.revision),
            document_revision: format!("rev-{}", self.revision + 1),
            component_id: StableId::parse(id).unwrap(),
            position,
        });
        let SetOperatorStateResult::Success { snapshot, .. } = result else {
            panic!("operator change refused: {result:?}");
        };
        self.revision += 1;
        self.snapshot = snapshot;
    }

    fn value(&self, key: &str) -> f64 {
        let offset = self
            .layout
            .slots
            .iter()
            .find(|slot| slot.key == key)
            .unwrap_or_else(|| panic!("no slot {key}"))
            .offset;
        self.snapshot.values[offset as usize]
    }

    fn state(&self, id: &str) -> RelayContactState {
        self.snapshot
            .states
            .iter()
            .find_map(|state| match state {
                DeviceState::Relay {
                    component_id,
                    state,
                    ..
                } if component_id.as_str() == id => Some(*state),
                _ => None,
            })
            .unwrap_or_else(|| panic!("no relay record for {id}"))
    }

    fn speed(&self) -> f64 {
        self.value(&format!("{MOTOR}/angular_velocity"))
    }
}

/// The state record of every linked contact must agree with what the solve did with it in the
/// same step: a picked normally-open contact has the closed resistance (0.1 ohm), a released
/// one the open resistance (100 kohm).
fn assert_contacts_agree(run: &Run, when: &str) {
    for id in POWER.iter().chain([&SEAL]) {
        let state = run.state(id);
        let voltage = run.value(&format!("{id}/normally_open/voltage"));
        let current = run.value(&format!("{id}/normally_open/current"));
        // Too small a current says nothing about the resistance.
        if current.abs() < 1e-6 {
            continue;
        }
        let resistance = (voltage / current).abs();
        assert_eq!(
            resistance < 1.0,
            state == RelayContactState::Picked,
            "{when}: contact {id} is {state:?} but its resistance is {resistance} ohm"
        );
    }
}

/// Start, hold, then Stop: the coil must let go within a few periods of the supply, the contacts
/// must open with it, the run must go on through that cut of the motor's current (it used to be
/// refused as an inconsistent state, or not to converge, and the screen kept the last frame with
/// the motor "turning" for ever), and the motor must only slow down afterwards.
#[test]
fn stop_cuts_the_motor_and_the_run_goes_on() {
    let mut run = Run::start(request("y", true));
    run.advance(20);
    assert_eq!(run.state(COIL), RelayContactState::Released);
    assert!(run.speed().abs() < 0.1, "idle: {}", run.speed());

    run.operate(START, OperatorPosition::Pressed);
    for step in 0..60 {
        run.advance(1);
        assert_contacts_agree(&run, &format!("start pressed step {step}"));
    }
    run.operate(START, OperatorPosition::Released);
    run.advance(100);
    assert_eq!(
        run.state(COIL),
        RelayContactState::Picked,
        "the seal-in holds"
    );
    for id in POWER.iter().chain([&SEAL]) {
        assert_eq!(run.state(id), RelayContactState::Picked);
    }
    let running = run.speed();
    assert!(running > 0.5, "the motor runs: {running}");

    run.operate(STOP, OperatorPosition::Pressed);
    let stop_step = run.snapshot.metadata.simulation_step;
    let mut released_at = None;
    for _ in 0..16 {
        run.advance(10);
        assert_contacts_agree(&run, "after Stop");
        if released_at.is_none() && run.state(COIL) == RelayContactState::Released {
            released_at = Some(run.snapshot.metadata.simulation_step - stop_step);
        }
    }
    let released_at = released_at.expect("Stop must release the coil within 160 ms");
    assert!(released_at <= 100, "released after {released_at} ms");
    for id in POWER.iter().chain([&SEAL]) {
        assert_eq!(run.state(id), RelayContactState::Released);
    }
    // The run went on past the cut and the motor is slowing down, never speeding up.
    let after_cut = run.speed();
    run.advance(60);
    assert!(run.speed() < after_cut, "{} !< {after_cut}", run.speed());
    assert!(run.speed() > 0.0);
}

/// An unpowered starter must not start by itself: coil, contacts and motor stay at rest.
#[test]
fn an_idle_starter_stays_at_rest() {
    let mut run = Run::start(request("y", true));
    for end_ms in [60, 120] {
        let now = run.snapshot.metadata.simulation_step as u32;
        run.advance(end_ms - now);
        assert_eq!(
            run.state(COIL),
            RelayContactState::Released,
            "at {end_ms} ms"
        );
        for id in POWER.iter().chain([&SEAL]) {
            assert_eq!(
                run.state(id),
                RelayContactState::Released,
                "{id} at {end_ms} ms"
            );
        }
        assert!(
            run.speed().abs() < 0.1,
            "{} rad/s at {end_ms} ms",
            run.speed()
        );
        assert_contacts_agree(&run, &format!("idle at {end_ms} ms"));
    }
}

/// A coil whose branch is connected to nothing never picks and leaves the motor at rest.
#[test]
fn a_coil_with_an_open_branch_never_picks() {
    let mut run = Run::start(request("open", true));
    run.advance(120);
    assert_eq!(run.state(COIL), RelayContactState::Released);
    for id in POWER.iter().chain([&SEAL]) {
        assert_eq!(run.state(id), RelayContactState::Released);
    }
    assert!(run.speed().abs() < 0.1, "{}", run.speed());
}

/// The starter with a motor on 230/400 V 50 Hz must not be pinned to the 64-substep cap
/// (issue #411): the rate bound of the motor uses the supply's limits and the coil, the contacts
/// and the buttons are part of the network it bounds.
#[test]
fn a_motor_starter_needs_few_substeps() {
    let mut engine = Engine::default();
    let CompileResult::Success {
        internal_substeps,
        diagnostics,
        ..
    } = engine.compile(request("y", true))
    else {
        panic!("the starter must compile");
    };
    assert!(internal_substeps <= 16, "{internal_substeps} substeps");
    assert!(
        !diagnostics
            .iter()
            .any(|diagnostic| format!("{:?}", diagnostic.code) == "StepAccuracyLimited"),
        "{diagnostics:?}"
    );
}

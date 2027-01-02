//! Stage 6 contactor (docs/contracts/stage-6-control-circuits.md sections 3.2, 5, and 8).

use open_circuit_engine::schematic::{ControlCoilParameters, DrivenContactParameters};
use open_circuit_engine::{
    AdvanceRequest, CompileRequest, CompileResult, ComponentGeometry, ComponentSpec,
    DcVoltageSourceParameters, DeviceState, DiagnosticCode, Engine, FaultKind, FaultSpec,
    GeometryEnvelope, GridPoint, OperatorPosition, ParameterId, PushButtonParameters,
    ReferenceMarkerSpec, RelayContactState, RelayParameters, ResistorParameters,
    ResolvedPinPosition, ResultLayout, ResultSnapshot, SCHEMA_VERSION, Schematic,
    SetOperatorStateRequest, SetOperatorStateResult, SetParameterRequest, SetParameterResult,
    StableId, component_catalog,
};
use serde_json::Value;

const LATCHING: &str =
    include_str!("../../../tests/golden/stage-6-start-stop-latching.expected.json");

const SOURCE: &str = "00000000-0000-4000-8000-000000000001";
const STOP: &str = "00000000-0000-4000-8000-000000000002";
const START: &str = "00000000-0000-4000-8000-000000000003";
const QA: &str = "00000000-0000-4000-8000-000000000004";
const LOAD_SOURCE: &str = "00000000-0000-4000-8000-000000000005";
const LOAD: &str = "00000000-0000-4000-8000-000000000006";
const MARKER: &str = "00000000-0000-4000-8000-000000000009";
const SECOND_MARKER: &str = "00000000-0000-4000-8000-00000000000a";

fn id(value: &str) -> StableId {
    StableId::parse(value).unwrap()
}

fn point(x: i32, y: i32) -> GridPoint {
    GridPoint { x, y }
}

/// A component and the named grid points its pins sit on; equal points are one node.
struct Part {
    spec: ComponentSpec,
    pins: Vec<(&'static str, GridPoint)>,
}

fn two_pins(pin1: GridPoint, pin2: GridPoint) -> Vec<(&'static str, GridPoint)> {
    vec![("pin1", pin1), ("pin2", pin2)]
}

fn source(component_id: &str, volts: f64, pin1: GridPoint, pin2: GridPoint) -> Part {
    Part {
        spec: ComponentSpec::DcVoltageSource {
            id: id(component_id),
            position: pin1,
            rotation_deg: 0,
            mirrored: None,
            parameters: DcVoltageSourceParameters {
                voltage_volts: volts,
                internal_resistance_ohms: 0.0,
            },
        },
        pins: two_pins(pin1, pin2),
    }
}

fn resistor(component_id: &str, ohms: f64, pin1: GridPoint, pin2: GridPoint) -> Part {
    Part {
        spec: ComponentSpec::Resistor {
            id: id(component_id),
            position: pin1,
            rotation_deg: 0,
            mirrored: None,
            parameters: ResistorParameters {
                resistance_ohms: ohms,
            },
        },
        pins: two_pins(pin1, pin2),
    }
}

fn button(component_id: &str, normally_closed: bool, pin1: GridPoint, pin2: GridPoint) -> Part {
    let parameters = PushButtonParameters {
        closed_resistance_ohms: 0.01,
    };
    let (id, position, rotation_deg) = (id(component_id), pin1, 0);
    let spec = if normally_closed {
        ComponentSpec::PushButtonNc {
            id,
            position,
            rotation_deg,
            mirrored: None,
            parameters,
        }
    } else {
        ComponentSpec::PushButtonNo {
            id,
            position,
            rotation_deg,
            mirrored: None,
            parameters,
        }
    };
    Part {
        spec,
        pins: two_pins(pin1, pin2),
    }
}

/// A contactor with the catalog defaults, except for the coil inductance. Its pins are the
/// coil on `a1` and `a2`, then the normally open contact, then the normally closed one.
fn contactor(
    coil_inductance_henries: f64,
    coil: (GridPoint, GridPoint),
    normally_open: (GridPoint, GridPoint),
    normally_closed: (GridPoint, GridPoint),
) -> Part {
    Part {
        spec: ComponentSpec::Contactor {
            id: id(QA),
            position: coil.0,
            rotation_deg: 0,
            mirrored: None,
            parameters: RelayParameters {
                coil_resistance_ohms: 100.0,
                coil_inductance_henries,
                pickup_current_amps: 0.04,
                dropout_current_amps: 0.02,
                closed_contact_resistance_ohms: 0.1,
            },
        },
        pins: vec![
            ("a1", coil.0),
            ("a2", coil.1),
            ("no_1", normally_open.0),
            ("no_2", normally_open.1),
            ("nc_1", normally_closed.0),
            ("nc_2", normally_closed.1),
        ],
    }
}

fn request(parts: Vec<Part>, grounds: &[GridPoint], revision: &str) -> CompileRequest {
    let geometry = GeometryEnvelope {
        components: parts
            .iter()
            .map(|part| ComponentGeometry {
                component_id: part.spec.id().clone(),
                pins: part
                    .pins
                    .iter()
                    .map(|(pin_id, position)| ResolvedPinPosition {
                        pin_id: (*pin_id).to_owned(),
                        position: *position,
                    })
                    .collect(),
            })
            .collect(),
    };
    CompileRequest {
        schematic: Schematic {
            rails: Vec::new(),
            documentation: Default::default(),
            schema_version: SCHEMA_VERSION,
            components: parts.into_iter().map(|part| part.spec).collect(),
            wires: Vec::new(),
            junctions: Vec::new(),
            reference_markers: grounds
                .iter()
                .zip([MARKER, SECOND_MARKER])
                .map(|(position, marker)| ReferenceMarkerSpec {
                    id: id(marker),
                    position: *position,
                })
                .collect(),
        },
        geometry,
        document_revision: revision.to_owned(),
        faults: None,
    }
}

/// A 5 V source, a normally closed STOP button, START in parallel with the contactor's normally
/// open contact, and the contactor coil, in series (stage-6-start-stop-latching).
fn start_stop(seal_in: bool, revision: &str) -> CompileRequest {
    let ground = point(0, 10);
    let (p0, p1, p2) = (point(0, 0), point(4, 0), point(8, 0));
    let normally_open = if seal_in {
        (p1, p2)
    } else {
        (point(30, 0), point(32, 0))
    };
    request(
        vec![
            source(SOURCE, 5.0, p0, ground),
            button(STOP, true, p0, p1),
            button(START, false, p1, p2),
            contactor(
                0.01,
                (p2, ground),
                normally_open,
                (point(40, 0), point(42, 0)),
            ),
        ],
        &[ground],
        revision,
    )
}

struct Run {
    engine: Engine,
    run_id: StableId,
    layout: ResultLayout,
    snapshot: ResultSnapshot,
    internal_substeps: u32,
    revisions: u32,
}

impl Run {
    fn new(request: CompileRequest) -> Self {
        let mut engine = Engine::default();
        let CompileResult::Success {
            run_id,
            layout,
            internal_substeps,
            initial_snapshot,
            ..
        } = engine.compile(request)
        else {
            panic!("the circuit should compile");
        };
        Self {
            engine,
            run_id,
            layout,
            snapshot: initial_snapshot,
            internal_substeps,
            revisions: 0,
        }
    }

    fn step(&self) -> u64 {
        self.snapshot.metadata.simulation_step
    }

    fn advance_to(&mut self, step: u64) {
        let count = step - self.step();
        if count > 0 {
            self.snapshot = self
                .engine
                .advance(AdvanceRequest {
                    run_id: self.run_id.clone(),
                    step_count: u32::try_from(count).unwrap(),
                })
                .expect("the run should advance");
        }
    }

    fn operate_request(
        &mut self,
        component_id: &str,
        position: OperatorPosition,
    ) -> SetOperatorStateRequest {
        self.revisions += 1;
        SetOperatorStateRequest {
            run_id: self.run_id.clone(),
            expected_document_revision: self.snapshot.metadata.document_revision.clone(),
            document_revision: format!("operator-{}", self.revisions),
            component_id: id(component_id),
            position,
        }
    }

    fn operate(&mut self, component_id: &str, position: OperatorPosition) {
        let request = self.operate_request(component_id, position);
        match self.engine.set_operator_state(request) {
            SetOperatorStateResult::Success { snapshot, .. } => self.snapshot = snapshot,
            SetOperatorStateResult::Failure { diagnostics } => {
                panic!("the position change should succeed: {diagnostics:?}")
            }
        }
    }

    fn set_parameter(&mut self, component_id: &str, parameter_id: ParameterId, value: f64) {
        self.revisions += 1;
        let SetParameterResult::Success { snapshot, .. } =
            self.engine.set_parameter(SetParameterRequest {
                run_id: self.run_id.clone(),
                expected_document_revision: self.snapshot.metadata.document_revision.clone(),
                document_revision: format!("parameter-{}", self.revisions),
                component_id: id(component_id),
                parameter_id,
                value,
            })
        else {
            panic!("the parameter update should succeed");
        };
        self.snapshot = snapshot;
    }

    fn value(&self, key: &str) -> f64 {
        let slot = self
            .layout
            .slots
            .iter()
            .find(|slot| slot.key == key)
            .unwrap();
        self.snapshot.values[slot.offset as usize]
    }

    fn coil_current(&self) -> f64 {
        self.value(&format!("{QA}/coil/current"))
    }

    fn contactor(&self) -> (RelayContactState, Option<f64>) {
        self.snapshot
            .states
            .iter()
            .find_map(|state| match state {
                DeviceState::Contactor {
                    state,
                    last_transition_time_seconds,
                    ..
                } => Some((*state, *last_transition_time_seconds)),
                _ => None,
            })
            .expect("the snapshot has a contactor state")
    }
}

fn state_name(state: RelayContactState) -> &'static str {
    match state {
        RelayContactState::Released => "released",
        RelayContactState::Picked => "picked",
    }
}

/// Replays the operator events of the latching fixture and checks `expected` at its steps.
fn replay_latching(run: &mut Run, events: &[Value], expected: &[Value], tolerance: f64) {
    let last_step = expected
        .iter()
        .map(|entry| entry["step"].as_u64().unwrap())
        .max()
        .unwrap();
    for step in 0..=last_step {
        run.advance_to(step);
        for event in events {
            if event["sentWhenNewestStep"].as_u64().unwrap() == step {
                let component = match event["component"].as_str().unwrap() {
                    "START" => START,
                    "STOP" => STOP,
                    other => panic!("unknown component {other}"),
                };
                let position = match event["position"].as_str().unwrap() {
                    "pressed" => OperatorPosition::Pressed,
                    "released" => OperatorPosition::Released,
                    other => panic!("unknown position {other}"),
                };
                run.operate(component, position);
            }
        }
        for entry in expected {
            if entry["step"].as_u64().unwrap() == step {
                assert_eq!(
                    state_name(run.contactor().0),
                    entry["contactor"].as_str().unwrap(),
                    "contactor at step {step}"
                );
                let current = entry["coilCurrentAmps"].as_f64().unwrap();
                assert!(
                    (run.coil_current() - current).abs() <= tolerance,
                    "coil current at step {step}: {} against {current}",
                    run.coil_current()
                );
            }
        }
    }
}

#[test]
fn a_start_stop_circuit_latches_through_the_contactor() {
    let fixture: Value = serde_json::from_str(LATCHING).unwrap();
    replay_latching(
        &mut Run::new(start_stop(true, "latching")),
        fixture["operatorEvents"].as_array().unwrap(),
        fixture["expected"].as_array().unwrap(),
        fixture["coilCurrentToleranceAmps"].as_f64().unwrap(),
    );
}

#[test]
fn without_a_seal_in_contact_the_circuit_does_not_latch() {
    let fixture: Value = serde_json::from_str(LATCHING).unwrap();
    let variant = &fixture["wrongVariants"][0];
    assert_eq!(variant["name"], "no seal-in contact");
    replay_latching(
        &mut Run::new(start_stop(false, "no-seal-in")),
        fixture["operatorEvents"].as_array().unwrap(),
        variant["expected"].as_array().unwrap(),
        fixture["coilCurrentToleranceAmps"].as_f64().unwrap(),
    );
}

#[test]
fn the_latching_run_is_bit_identical_when_repeated() {
    let play = || {
        let mut run = Run::new(start_stop(true, "determinism"));
        let mut trace = Vec::new();
        for step in 1..=30_u64 {
            run.advance_to(step);
            match step {
                5 => run.operate(START, OperatorPosition::Pressed),
                10 => run.operate(START, OperatorPosition::Released),
                15 => run.operate(STOP, OperatorPosition::Pressed),
                20 => run.operate(STOP, OperatorPosition::Released),
                _ => {}
            }
            trace.push((
                run.snapshot
                    .values
                    .iter()
                    .map(|value| value.to_bits())
                    .collect::<Vec<_>>(),
                run.snapshot.states.clone(),
            ));
        }
        trace
    };
    assert_eq!(play(), play());
}

/// A 5 V source across the coil alone: a coil that rises and decays over many public steps.
fn coil_on_a_source(revision: &str) -> CompileRequest {
    let ground = point(0, 10);
    request(
        vec![
            source(SOURCE, 0.0, point(0, 0), ground),
            contactor(
                1.0,
                (point(0, 0), ground),
                (point(20, 0), point(22, 0)),
                (point(24, 0), point(26, 0)),
            ),
        ],
        &[ground],
        revision,
    )
}

#[test]
fn the_coil_picks_and_drops_out_at_the_analytical_times() {
    const R: f64 = 100.0;
    const L: f64 = 1.0;
    const TAU: f64 = L / R;
    const STEP: f64 = 0.001;
    let mut run = Run::new(coil_on_a_source("coil-response"));
    assert_eq!(run.contactor(), (RelayContactState::Released, None));
    let tolerance = STEP / f64::from(run.internal_substeps);

    // 5 V from the start of step 2 (t = 1 ms): i = 50 mA (1 - exp(-(t - 1 ms) / tau)).
    run.advance_to(2);
    run.set_parameter(SOURCE, ParameterId::VoltageVolts, 5.0);
    let source_start = STEP;
    let pickup_time = source_start + TAU * (1.0_f64 / (1.0 - 0.04 / 0.05)).ln();
    run.advance_to(30);
    let (state, transition) = run.contactor();
    assert_eq!(state, RelayContactState::Picked);
    let picked_at = transition.unwrap();
    assert!(
        (picked_at - pickup_time).abs() <= 2.0 * tolerance,
        "picked at {picked_at}, expected {pickup_time} within {}",
        2.0 * tolerance
    );

    // 0 V from the start of step 40 (t = 39 ms): the coil current decays from its value there.
    run.advance_to(40);
    let decay_start = 39.0 * STEP;
    let start_current = 0.05 * (1.0 - (-(decay_start - source_start) / TAU).exp());
    run.set_parameter(SOURCE, ParameterId::VoltageVolts, 0.0);
    run.advance_to(80);
    let (state, transition) = run.contactor();
    assert_eq!(state, RelayContactState::Released);
    let dropout_time = decay_start + TAU * (start_current / 0.02).ln();
    let dropped_at = transition.unwrap();
    assert!(
        (dropped_at - dropout_time).abs() <= 2.0 * tolerance,
        "dropped out at {dropped_at}, expected {dropout_time} within {}",
        2.0 * tolerance
    );
}

#[test]
fn the_contacts_are_isolated_from_the_coil_and_from_each_other() {
    // The coil is fed by a 5 V source. The normally open contact switches a 12 V source onto a
    // 100 Ohm load, and the normally closed contact connects a second 100 Ohm load: three
    // separate circuits that share no node.
    let (ground_a, ground_b, ground_c) = (point(0, 10), point(20, 10), point(40, 10));
    let mut circuit = request(
        vec![
            source(SOURCE, 5.0, point(0, 0), ground_a),
            contactor(
                0.01,
                (point(0, 0), ground_a),
                (point(20, 2), point(20, 4)),
                (point(40, 2), point(40, 4)),
            ),
            source(LOAD_SOURCE, 12.0, point(20, 0), ground_b),
            resistor(LOAD, 100.0, point(20, 4), ground_b),
            resistor(STOP, 100.0, point(40, 4), ground_c),
            source(START, 12.0, point(40, 2), ground_c),
        ],
        &[ground_a, ground_b],
        "isolation",
    );
    // The normally open contact sits between the 12 V source and its load.
    circuit.geometry.components[1].pins[2].position = point(20, 0);
    circuit.geometry.components[1].pins[3].position = point(20, 4);
    circuit.geometry.components[1].pins[4].position = point(40, 2);
    circuit.geometry.components[1].pins[5].position = point(40, 4);
    circuit
        .schematic
        .reference_markers
        .push(ReferenceMarkerSpec {
            id: id("00000000-0000-4000-8000-00000000000b"),
            position: ground_c,
        });
    let run = Run::new(circuit);

    // 5 V over the 100 Ohm coil is 50 mA, above the 40 mA pickup: picked at initialization.
    assert_eq!(run.contactor().0, RelayContactState::Picked);
    let close = |actual: f64, expected: f64, what: &str| {
        assert!(
            (actual - expected).abs() < 1e-9,
            "{what}: {actual} against {expected}"
        );
    };
    close(run.coil_current(), 0.05, "coil current");
    close(
        run.value(&format!("{QA}/no/current")),
        12.0 / 100.1,
        "normally open current",
    );
    close(
        run.value(&format!("{QA}/no/voltage")),
        12.0 / 100.1 * 0.1,
        "normally open voltage",
    );
    close(
        run.value(&format!("{QA}/nc/current")),
        0.0,
        "normally closed current",
    );
    close(
        run.value(&format!("{LOAD}:current")),
        12.0 / 100.1,
        "load current",
    );
}

#[test]
fn contacts_with_no_coil_stay_at_rest() {
    const NO: &str = "00000000-0000-4000-8000-000000000013";
    const NC: &str = "00000000-0000-4000-8000-000000000014";
    let (ground_b, ground_c) = (point(20, 10), point(40, 10));
    let contact = |no: bool, x: i32| Part {
        spec: if no {
            ComponentSpec::DrivenContactNo {
                id: id(NO),
                position: point(x, 0),
                rotation_deg: 0,
                mirrored: None,
                driver_coil_id: None,
                driver_output: None,
                parameters: DrivenContactParameters {
                    closed_contact_resistance_ohms: 0.1,
                },
            }
        } else {
            ComponentSpec::DrivenContactNc {
                id: id(NC),
                position: point(x, 0),
                rotation_deg: 0,
                mirrored: None,
                driver_coil_id: None,
                driver_output: None,
                parameters: DrivenContactParameters {
                    closed_contact_resistance_ohms: 0.1,
                },
            }
        },
        pins: vec![
            ("common", point(x, 0)),
            (
                if no {
                    "normally_open"
                } else {
                    "normally_closed"
                },
                point(x, 4),
            ),
        ],
    };
    let circuit = request(
        vec![
            source(LOAD_SOURCE, 12.0, point(20, 0), ground_b),
            contact(true, 20),
            resistor(LOAD, 100.0, point(20, 4), ground_b),
            source(START, 9.0, point(40, 0), ground_c),
            contact(false, 40),
            resistor(STOP, 100.0, point(40, 4), ground_c),
        ],
        &[ground_b, ground_c],
        "unlinked",
    );

    // A contact that no coil drives is a valid drawing and rests: a make contact is open
    // and a break contact is closed.
    let run = Run::new(circuit);
    assert_eq!(run.value(&format!("{NO}/normally_open/current")), 0.0);
    assert!((run.value(&format!("{NC}/normally_closed/current")) - 9.0 / 100.1).abs() < 1e-9);
}

#[test]
fn separate_coil_seals_in_on_dc_and_50_hz_ac_until_stop() {
    const CONTACT: &str = "00000000-0000-4000-8000-000000000012";
    for ac in [false, true] {
        let mut fixture: Value = serde_json::from_str(include_str!(
            "../../../tests/golden/stage-352-linked-start-stop.request.json"
        ))
        .unwrap();
        if ac {
            let source = &mut fixture["schematic"]["components"][0];
            source["typeId"] = serde_json::json!("ac_voltage_source");
            source["parameters"] = serde_json::json!({
                "voltageRmsVolts": 5.0, "frequencyHz": 50.0,
                "phaseOffsetDegrees": 0.0, "internalResistanceOhms": 0.0
            });
        }
        let mut run = Run::new(serde_json::from_value(fixture).unwrap());
        let check = |run: &Run, expected, step| {
            for id in [QA, CONTACT] {
                assert!(
                    run.snapshot.states.iter().any(|state| matches!(
                        state,
                        DeviceState::Relay { component_id, state, .. }
                            if component_id.as_str() == id && *state == expected
                    )),
                    "AC={ac}, step={step}, component={id}, expected {expected:?}"
                );
            }
        };
        check(&run, RelayContactState::Released, 0);
        run.operate(START, OperatorPosition::Pressed);
        run.advance_to(120);
        check(&run, RelayContactState::Picked, 120);
        run.operate(START, OperatorPosition::Released);
        for step in 121..=320 {
            run.advance_to(step);
            check(&run, RelayContactState::Picked, step);
        }
        run.operate(STOP, OperatorPosition::Pressed);
        run.advance_to(420);
        check(&run, RelayContactState::Released, 420);
        run.operate(START, OperatorPosition::Pressed);
        run.advance_to(520);
        check(&run, RelayContactState::Released, 520);

        // Release both buttons before making a fresh Start request.
        run.operate(START, OperatorPosition::Released);
        run.operate(STOP, OperatorPosition::Released);
        run.advance_to(560);
        check(&run, RelayContactState::Released, 560);
        run.operate(START, OperatorPosition::Pressed);
        run.advance_to(680);
        check(&run, RelayContactState::Picked, 680);
    }
}

#[test]
fn standalone_coil_changes_contacts_in_other_islands_at_one_event() {
    const NO: &str = "00000000-0000-4000-8000-000000000013";
    const NC: &str = "00000000-0000-4000-8000-000000000014";
    const CHANGEOVER: &str = "00000000-0000-4000-8000-000000000015";
    let (ground_a, ground_b, ground_c) = (point(0, 10), point(20, 10), point(40, 10));
    let coil = Part {
        spec: ComponentSpec::ControlCoil {
            id: id(QA),
            position: point(0, 0),
            rotation_deg: 0,
            mirrored: None,
            parameters: ControlCoilParameters {
                coil_resistance_ohms: 100.0,
                coil_inductance_henries: 0.01,
                pickup_current_amps: 0.04,
                dropout_current_amps: 0.02,
            },
        },
        pins: vec![("a1", point(0, 0)), ("a2", ground_a)],
    };
    let normally_open = Part {
        spec: ComponentSpec::DrivenContactNo {
            id: id(NO),
            position: point(20, 0),
            rotation_deg: 0,
            mirrored: None,
            driver_coil_id: Some(id(QA)),
            driver_output: None,
            parameters: DrivenContactParameters {
                closed_contact_resistance_ohms: 0.1,
            },
        },
        pins: vec![("common", point(20, 0)), ("normally_open", point(20, 4))],
    };
    let normally_closed = Part {
        spec: ComponentSpec::DrivenContactNc {
            id: id(NC),
            position: point(40, 0),
            rotation_deg: 0,
            mirrored: None,
            driver_coil_id: Some(id(QA)),
            driver_output: None,
            parameters: DrivenContactParameters {
                closed_contact_resistance_ohms: 0.1,
            },
        },
        pins: vec![("common", point(40, 0)), ("normally_closed", point(40, 4))],
    };
    let changeover = Part {
        spec: ComponentSpec::DrivenContactChangeover {
            id: id(CHANGEOVER),
            position: point(60, 0),
            rotation_deg: 0,
            mirrored: None,
            driver_coil_id: Some(id(QA)),
            driver_output: None,
            parameters: DrivenContactParameters {
                closed_contact_resistance_ohms: 0.1,
            },
        },
        pins: vec![
            ("common", point(60, 0)),
            ("normally_open", point(60, 4)),
            ("normally_closed", point(63, 4)),
        ],
    };
    let circuit = request(
        vec![
            source(SOURCE, 5.0, point(0, 0), ground_a),
            coil,
            source(LOAD_SOURCE, 12.0, point(20, 0), ground_b),
            normally_open,
            resistor(LOAD, 100.0, point(20, 4), ground_b),
            source(START, 9.0, point(40, 0), ground_c),
            normally_closed,
            resistor(STOP, 100.0, point(40, 4), ground_c),
            source(
                "00000000-0000-4000-8000-000000000016",
                6.0,
                point(60, 0),
                point(60, 10),
            ),
            changeover,
            resistor(
                "00000000-0000-4000-8000-000000000017",
                100.0,
                point(60, 4),
                point(60, 10),
            ),
            resistor(
                "00000000-0000-4000-8000-000000000018",
                200.0,
                point(63, 4),
                point(60, 10),
            ),
        ],
        &[ground_a],
        "linked-islands",
    );
    let netlist =
        open_circuit_engine::netlist::derive_netlist(&circuit.schematic, &circuit.geometry)
            .unwrap();
    assert_eq!(netlist.islands.len(), 4);
    for invalid_driver in [NO, SOURCE, "00000000-0000-4000-8000-000000000099"] {
        let mut invalid = circuit.clone();
        let ComponentSpec::DrivenContactNo { driver_coil_id, .. } =
            &mut invalid.schematic.components[3]
        else {
            panic!("normally open contact");
        };
        *driver_coil_id = Some(id(invalid_driver));
        assert!(matches!(
            Engine::default().compile(invalid),
            CompileResult::Failure { .. }
        ));
    }
    let mut run = Run::new(circuit);
    assert!((run.value(&format!("{NO}/normally_open/current")) - 12.0 / 100.1).abs() < 1e-9);
    // An open linked contact of every kind carries the leakage of its 100 kohm open resistance.
    assert!((run.value(&format!("{NC}/normally_closed/current")) - 9.0 / 100_100.0).abs() < 1e-12);
    assert!((run.value(&format!("{CHANGEOVER}/normally_open/current")) - 6.0 / 100.1).abs() < 1e-9);
    assert!(
        (run.value(&format!("{CHANGEOVER}/normally_closed/current")) - 6.0 / 100_200.0).abs()
            < 1e-12
    );
    run.advance_to(4);
    run.set_parameter(SOURCE, ParameterId::VoltageVolts, 0.0);
    run.advance_to(45);
    assert!((run.value(&format!("{NO}/normally_open/current")) - 12.0 / 100_100.0).abs() < 1e-12);
    assert!((run.value(&format!("{NC}/normally_closed/current")) - 9.0 / 100.1).abs() < 1e-9);
    assert!(
        (run.value(&format!("{CHANGEOVER}/normally_open/current")) - 6.0 / 100_100.0).abs() < 1e-12
    );
    assert!(
        (run.value(&format!("{CHANGEOVER}/normally_closed/current")) - 6.0 / 200.1).abs() < 1e-9
    );
    let transition = |component: &str| {
        run.snapshot
            .states
            .iter()
            .find_map(|output| match output {
                DeviceState::Relay {
                    component_id,
                    state: RelayContactState::Released,
                    last_transition_time_seconds,
                } if component_id.as_str() == component => *last_transition_time_seconds,
                _ => None,
            })
            .unwrap_or_else(|| {
                panic!(
                    "{component} released with an event time: {:?}",
                    run.snapshot.states
                )
            })
    };
    assert_eq!(transition(QA), transition(NO));
    assert_eq!(transition(QA), transition(NC));
    assert_eq!(transition(QA), transition(CHANGEOVER));
}

#[test]
fn a_contactor_that_is_not_energized_conducts_through_the_normally_closed_contact() {
    let ground = point(0, 10);
    let mut circuit = request(
        vec![
            source(SOURCE, 0.0, point(0, 0), ground),
            contactor(
                0.01,
                (point(0, 0), ground),
                (point(20, 0), point(20, 4)),
                (point(40, 0), point(40, 4)),
            ),
            source(LOAD_SOURCE, 12.0, point(40, 0), point(40, 10)),
            resistor(LOAD, 100.0, point(40, 4), point(40, 10)),
        ],
        &[ground, point(40, 10)],
        "released",
    );
    circuit.geometry.components[1].pins[2].position = point(20, 0);
    let run = Run::new(circuit);
    assert_eq!(run.contactor(), (RelayContactState::Released, None));
    assert!((run.value(&format!("{QA}/nc/current")) - 12.0 / 100.1).abs() < 1e-9);
    assert_eq!(run.value(&format!("{QA}/no/current")), 0.0);
}

#[test]
fn a_contactor_cannot_be_operated() {
    let mut run = Run::new(start_stop(true, "operate"));
    let request = run.operate_request(QA, OperatorPosition::Closed);
    let SetOperatorStateResult::Failure { diagnostics } = run.engine.set_operator_state(request)
    else {
        panic!("a contactor has no operator position");
    };
    assert_eq!(diagnostics[0].code, DiagnosticCode::InvalidParameter);
}

#[test]
fn the_cross_parameter_rule_and_domains_are_checked() {
    for (pickup, dropout) in [(0.04, 0.04), (0.04, 0.05), (0.04, -0.01)] {
        let mut circuit = start_stop(true, "hysteresis");
        let ComponentSpec::Contactor { parameters, .. } = &mut circuit.schematic.components[3]
        else {
            panic!("the contactor is the fourth component");
        };
        parameters.pickup_current_amps = pickup;
        parameters.dropout_current_amps = dropout;
        let CompileResult::Failure { diagnostics } = Engine::default().compile(circuit) else {
            panic!("pickup {pickup} and dropout {dropout} should be refused");
        };
        assert_eq!(diagnostics[0].code, DiagnosticCode::InvalidParameter);
    }
    let mut circuit = start_stop(true, "coil");
    let ComponentSpec::Contactor { parameters, .. } = &mut circuit.schematic.components[3] else {
        panic!("the contactor is the fourth component");
    };
    parameters.coil_resistance_ohms = 0.0;
    assert!(matches!(
        Engine::default().compile(circuit),
        CompileResult::Failure { .. }
    ));
}

#[test]
fn a_fault_on_a_contactor_is_refused() {
    for kind in [FaultKind::Open, FaultKind::Short] {
        let mut circuit = start_stop(true, "fault");
        circuit.faults = Some(vec![FaultSpec {
            id: id("00000000-0000-4000-8000-0000000000f1"),
            kind,
            component_id: id(QA),
            parameter_id: None,
            value: None,
            pin_id: None,
            frame_id: None,
        }]);
        let CompileResult::Failure { diagnostics } = Engine::default().compile(circuit) else {
            panic!("a {kind:?} fault on a contactor should be refused");
        };
        assert_eq!(diagnostics[0].code, DiagnosticCode::InvalidFault);
    }
}

#[test]
fn the_closed_contact_resistance_is_a_live_parameter() {
    let mut run = Run::new(start_stop(true, "live"));
    run.advance_to(5);
    run.operate(START, OperatorPosition::Pressed);
    run.advance_to(12);
    run.operate(START, OperatorPosition::Released);
    assert_eq!(run.contactor().0, RelayContactState::Picked);
    run.set_parameter(QA, ParameterId::ClosedContactResistanceOhms, 1.0);
    // 5 V over the STOP button, the 1 Ohm seal-in contact, and the 100 Ohm coil.
    assert!((run.coil_current() - 5.0 / 101.01).abs() < 1e-6);
    assert_eq!(run.contactor().0, RelayContactState::Picked);
}

#[test]
fn a_coil_that_switches_itself_is_deterministic_and_never_panics() {
    // The contactor's own normally closed contact feeds its coil, which the contract leaves
    // undefined. Whatever the Engine does, it must do the same thing every time and stay finite.
    let ground = point(0, 10);
    let (p0, p1) = (point(0, 0), point(4, 0));
    let build = || {
        request(
            vec![
                source(SOURCE, 5.0, p0, ground),
                contactor(0.01, (p1, ground), (point(30, 0), point(32, 0)), (p0, p1)),
            ],
            &[ground],
            "self-switching",
        )
    };
    let play = || {
        let mut engine = Engine::default();
        match engine.compile(build()) {
            CompileResult::Failure { diagnostics } => Err(diagnostics),
            CompileResult::Success {
                run_id,
                initial_snapshot,
                ..
            } => {
                let mut snapshots = vec![initial_snapshot];
                for _ in 0..40 {
                    match engine.advance(AdvanceRequest {
                        run_id: run_id.clone(),
                        step_count: 1,
                    }) {
                        Ok(snapshot) => snapshots.push(snapshot),
                        Err(diagnostics) => return Err(diagnostics),
                    }
                }
                for snapshot in &snapshots {
                    assert!(snapshot.values.iter().all(|value| value.is_finite()));
                }
                // The run ID is random; everything else must repeat.
                Ok(snapshots
                    .into_iter()
                    .map(|snapshot| {
                        (
                            snapshot.metadata.simulation_step,
                            snapshot
                                .values
                                .iter()
                                .map(|value| value.to_bits())
                                .collect::<Vec<_>>(),
                            snapshot.states,
                        )
                    })
                    .collect::<Vec<_>>())
            }
        }
    };
    assert_eq!(play(), play());
}

#[test]
fn the_catalog_describes_the_contactor() {
    let catalog = component_catalog();
    let entry = catalog
        .component_types
        .iter()
        .find(|entry| serde_json::to_value(entry.type_id).unwrap() == "contactor")
        .expect("contactor is in the catalog");
    let pins = entry
        .pins
        .iter()
        .map(|pin| pin.id.as_str())
        .collect::<Vec<_>>();
    assert_eq!(pins, ["a1", "a2", "no_1", "no_2", "nc_1", "nc_2"]);
    let roles = entry
        .pins
        .iter()
        .map(|pin| serde_json::to_value(pin.role).unwrap())
        .collect::<Vec<_>>();
    assert_eq!(
        roles,
        [
            "positive",
            "negative",
            "unpolarized",
            "unpolarized",
            "unpolarized",
            "unpolarized"
        ]
    );
    let parameters = entry
        .parameters
        .iter()
        .map(|parameter| {
            (
                serde_json::to_value(parameter.id)
                    .unwrap()
                    .as_str()
                    .unwrap()
                    .to_owned(),
                parameter.default_value,
                parameter.description_key.clone(),
            )
        })
        .collect::<Vec<_>>();
    assert_eq!(
        parameters,
        [
            (
                "coilResistanceOhms".to_owned(),
                100.0,
                "component.contactor.coilResistance".to_owned()
            ),
            (
                "coilInductanceHenries".to_owned(),
                0.01,
                "component.contactor.coilInductance".to_owned()
            ),
            (
                "pickupCurrentAmps".to_owned(),
                0.04,
                "component.contactor.pickupCurrent".to_owned()
            ),
            (
                "dropoutCurrentAmps".to_owned(),
                0.02,
                "component.contactor.dropoutCurrent".to_owned()
            ),
            (
                "closedContactResistanceOhms".to_owned(),
                0.1,
                "component.contactor.closedContactResistance".to_owned()
            ),
        ]
    );
    assert_eq!(entry.display_name_key, "component.contactor.name");
    assert!(entry.fault_kinds.is_empty());
    assert!(entry.parameters.iter().all(|parameter| !parameter.optional));
}

#[test]
fn the_saved_form_is_a_typed_component_with_the_relay_parameters() {
    let circuit = start_stop(true, "saved");
    let saved = serde_json::to_value(&circuit.schematic).unwrap();
    let contactor = &saved["components"][3];
    assert_eq!(contactor["typeId"], "contactor");
    assert_eq!(
        contactor["parameters"],
        serde_json::json!({
            "coilResistanceOhms": 100.0,
            "coilInductanceHenries": 0.01,
            "pickupCurrentAmps": 0.04,
            "dropoutCurrentAmps": 0.02,
            "closedContactResistanceOhms": 0.1,
        })
    );
    let parsed: Schematic = serde_json::from_value(saved).unwrap();
    assert_eq!(parsed, circuit.schematic);
}

#[test]
fn the_snapshot_orders_every_kind_of_state_by_component_id() {
    let run = Run::new(start_stop(true, "order"));
    let ids = run
        .snapshot
        .states
        .iter()
        .map(|state| state.component_id().as_str().to_owned())
        .collect::<Vec<_>>();
    // STOP, START, then the contactor: a push button, a push button, and a contactor.
    assert_eq!(ids, [STOP, START, QA]);
    assert!(matches!(
        run.snapshot.states[2],
        DeviceState::Contactor { .. }
    ));
}

#[test]
fn refused_live_edit_keeps_both_contacts_and_their_replay() {
    let mut control = Run::new(start_stop(true, "linked-poles"));
    let mut candidate = Run::new(start_stop(true, "linked-poles"));
    for run in [&mut control, &mut candidate] {
        run.advance_to(5);
        run.operate(START, OperatorPosition::Pressed);
        run.advance_to(10);
        assert_eq!(run.contactor().0, RelayContactState::Picked);
    }
    let refused = candidate.engine.set_parameter(SetParameterRequest {
        run_id: candidate.run_id.clone(),
        expected_document_revision: candidate.snapshot.metadata.document_revision.clone(),
        document_revision: "refused".to_owned(),
        component_id: id(QA),
        parameter_id: ParameterId::DropoutCurrentAmps,
        value: -1.0,
    });
    assert!(
        matches!(refused, SetParameterResult::Failure { diagnostics }
        if diagnostics[0].code == DiagnosticCode::InvalidParameter)
    );
    for step in 11..=20 {
        candidate.advance_to(step);
        control.advance_to(step);
        assert_eq!(
            candidate.snapshot.metadata.document_revision,
            control.snapshot.metadata.document_revision
        );
        assert_eq!(candidate.snapshot.states, control.snapshot.states);
        assert!(
            candidate
                .snapshot
                .values
                .iter()
                .map(|value| value.to_bits())
                .eq(control.snapshot.values.iter().map(|value| value.to_bits()))
        );
    }
}

#[test]
fn cross_wired_contacts_interlock_two_coils_and_control_a_series_lamp() {
    use open_circuit_engine::schematic::{AcVoltageSourceParameters, LampParameters};

    const QB: &str = "00000000-0000-4000-8000-000000000020";
    const NC_A: &str = "00000000-0000-4000-8000-000000000021";
    const NC_B: &str = "00000000-0000-4000-8000-000000000022";
    const NO_A: &str = "00000000-0000-4000-8000-000000000023";
    const LAMP_NC_B: &str = "00000000-0000-4000-8000-000000000024";
    let ground = point(0, 0);
    let line = point(1, 0);
    let coil = |name, node| Part {
        spec: ComponentSpec::ControlCoil {
            id: id(name),
            position: node,
            rotation_deg: 0,
            mirrored: None,
            parameters: ControlCoilParameters {
                coil_resistance_ohms: 100.0,
                coil_inductance_henries: 0.01,
                pickup_current_amps: 0.04,
                dropout_current_amps: 0.02,
            },
        },
        pins: vec![("a1", node), ("a2", ground)],
    };
    let contact = |name, driver, normally_open, from, to| {
        let parameters = DrivenContactParameters {
            closed_contact_resistance_ohms: 0.1,
        };
        let spec = if normally_open {
            ComponentSpec::DrivenContactNo {
                id: id(name),
                position: from,
                rotation_deg: 0,
                mirrored: None,
                driver_coil_id: Some(id(driver)),
                driver_output: None,
                parameters,
            }
        } else {
            ComponentSpec::DrivenContactNc {
                id: id(name),
                position: from,
                rotation_deg: 0,
                mirrored: None,
                driver_coil_id: Some(id(driver)),
                driver_output: None,
                parameters,
            }
        };
        let throw = if normally_open {
            "normally_open"
        } else {
            "normally_closed"
        };
        Part {
            spec,
            pins: vec![("common", from), (throw, to)],
        }
    };
    let picked = |run: &Run, name| {
        run.snapshot.states.iter().any(|state| {
            matches!(
                state,
                DeviceState::Relay { component_id, state: RelayContactState::Picked, .. }
                    if component_id.as_str() == name
            )
        })
    };
    for ac in [false, true] {
        let mut supply = source(SOURCE, 12.0, line, ground);
        if ac {
            supply.spec = ComponentSpec::AcVoltageSource {
                id: id(SOURCE),
                position: line,
                rotation_deg: 0,
                mirrored: None,
                parameters: AcVoltageSourceParameters {
                    voltage_rms_volts: 12.0,
                    frequency_hz: 50.0,
                    phase_offset_degrees: 0.0,
                    internal_resistance_ohms: 0.0,
                },
            };
        }
        let mut run = Run::new(request(
            vec![
                supply,
                button(START, false, line, point(2, 0)),
                contact(NC_B, QB, false, point(2, 0), point(3, 0)),
                coil(QA, point(3, 0)),
                button(STOP, false, line, point(4, 0)),
                contact(NC_A, QA, false, point(4, 0), point(5, 0)),
                coil(QB, point(5, 0)),
                contact(NO_A, QA, true, line, point(6, 0)),
                contact(LAMP_NC_B, QB, false, point(6, 0), point(7, 0)),
                Part {
                    spec: ComponentSpec::Lamp {
                        id: id(LOAD),
                        position: point(7, 0),
                        rotation_deg: 0,
                        mirrored: None,
                        parameters: LampParameters {
                            resistance_ohms: 100.0,
                        },
                    },
                    pins: vec![("p", point(7, 0)), ("n", ground)],
                },
            ],
            &[ground],
            "interlock",
        ));
        let lamp_voltage = |run: &Run| run.value(&format!("{LOAD}/voltageVolts")).abs();

        run.operate(START, OperatorPosition::Pressed);
        run.advance_to(65); // 50 Hz crest, after coil pickup.
        assert!(picked(&run, QA) && !picked(&run, QB), "AC={ac}");
        assert!(lamp_voltage(&run) > 10.0, "AC={ac}");
        run.operate(STOP, OperatorPosition::Pressed);
        run.advance_to(125);
        assert!(picked(&run, QA) && !picked(&run, QB), "AC={ac}");

        run.operate(START, OperatorPosition::Released);
        run.advance_to(225);
        assert!(!picked(&run, QA) && picked(&run, QB), "AC={ac}");
        assert!(lamp_voltage(&run) < 0.05, "AC={ac}");
        run.operate(START, OperatorPosition::Pressed);
        run.advance_to(285);
        assert!(!picked(&run, QA) && picked(&run, QB), "AC={ac}");
    }
}

#[test]
fn the_unloaded_coil_picks_holds_between_thresholds_and_drops_on_dc_and_ac() {
    use open_circuit_engine::schematic::AcVoltageSourceParameters;

    let ground = point(0, 0);
    let line = point(1, 0);
    for ac in [false, true] {
        let mut supply = source(SOURCE, 3.0, line, ground);
        let amplitude = if ac {
            supply.spec = ComponentSpec::AcVoltageSource {
                id: id(SOURCE),
                position: line,
                rotation_deg: 0,
                mirrored: None,
                parameters: AcVoltageSourceParameters {
                    voltage_rms_volts: 3.0,
                    frequency_hz: 50.0,
                    phase_offset_degrees: 0.0,
                    internal_resistance_ohms: 0.0,
                },
            };
            ParameterId::VoltageRmsVolts
        } else {
            ParameterId::VoltageVolts
        };
        let coil = Part {
            spec: ComponentSpec::ControlCoil {
                id: id(QA),
                position: line,
                rotation_deg: 0,
                mirrored: None,
                parameters: ControlCoilParameters {
                    coil_resistance_ohms: 100.0,
                    coil_inductance_henries: 0.01,
                    pickup_current_amps: 0.04,
                    dropout_current_amps: 0.02,
                },
            },
            pins: vec![("a1", line), ("a2", ground)],
        };
        let mut run = Run::new(request(vec![supply, coil], &[ground], "coil-thresholds"));
        let check = |run: &Run, expected| {
            assert!(
                run.snapshot.states.iter().any(|state| matches!(
                    state,
                    DeviceState::Relay { component_id, state, .. }
                        if component_id.as_str() == QA && *state == expected
                )),
                "AC={ac}, step={}: expected {expected:?}",
                run.step()
            );
        };
        run.advance_to(60);
        check(&run, RelayContactState::Released);
        run.set_parameter(SOURCE, amplitude, 6.0);
        run.advance_to(120);
        check(&run, RelayContactState::Picked);
        run.set_parameter(SOURCE, amplitude, 3.0);
        for step in 121..=220 {
            run.advance_to(step);
            check(&run, RelayContactState::Picked);
        }
        run.set_parameter(SOURCE, amplitude, 1.0);
        run.advance_to(280);
        check(&run, RelayContactState::Released);
    }
}

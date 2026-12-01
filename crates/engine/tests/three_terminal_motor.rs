//! The three-terminal induction motor (issue #371, docs/contracts/three-terminal-induction-motor.md):
//! the connection made inside against the six-terminal motor wired outside, the frame as an
//! exposed part, and the catalog and compile-time refusals.

use open_circuit_engine::netlist::derive_netlist;
use open_circuit_engine::{
    AdvanceRequest, CompileRequest, CompileResult, ComponentTypeId, Diagnostic, DiagnosticCode,
    DiagnosticReference, Engine, OperatorPosition, ParameterId, PinId, ResultLayout,
    ResultSnapshot, SetOperatorStateRequest, SetOperatorStateResult, SetParameterRequest,
    SetParameterResult, StableId, component_catalog,
};
use serde_json::{Value, json};

fn id(n: usize) -> String {
    format!("00000000-0000-4000-8000-{n:012}")
}

type Part<'a> = (&'a str, Value, &'a [(&'a str, i32)]);

const MACHINE: &str = r#"{"statorResistanceOhms":1,"rotorResistanceOhms":1,
    "statorLeakageHenries":0.005,"rotorLeakageHenries":0.005,"magnetizingHenries":0.1,
    "polePairs":2,"rotorInertiaKilogramMetersSquared":0.002,
    "viscousFrictionNewtonMeterSecondsPerRadian":0.01,"loadTorqueNewtonMeters":0.1"#;

fn six_terminal() -> Value {
    serde_json::from_str(&format!("{MACHINE}}}")).unwrap()
}

fn three_terminal(delta: bool) -> Value {
    serde_json::from_str(&format!(
        r#"{MACHINE},"windingConnection":{},"frequencyHz":50,"touchVoltageLimitVolts":50}}"#,
        u8::from(delta)
    ))
    .unwrap()
}

fn source(phase_volts: f64) -> Part<'static> {
    (
        "three_phase_source_star",
        json!({"phaseVoltageRmsVolts":phase_volts,"frequencyHz":50,"phaseOffsetDegrees":0,
            "internalResistanceOhms":0,"reversedSequence":0}),
        &[("l1", 1), ("l2", 2), ("l3", 3), ("n", 0)],
    )
}

fn request(parts: &[Part<'_>]) -> CompileRequest {
    let components: Vec<_> = parts
        .iter()
        .enumerate()
        .map(|(index, (kind, parameters, _))| {
            json!({"id": id(index), "typeId": kind, "position": {"x": index, "y": 2},
            "rotationDeg": 0, "parameters": parameters})
        })
        .collect();
    let geometry: Vec<_> = parts
        .iter()
        .enumerate()
        .map(|(index, (_, _, pins))| {
            let pins: Vec<_> = pins
                .iter()
                .map(|(pin, node)| json!({"pinId": pin, "position": {"x": node, "y": 0}}))
                .collect();
            json!({"componentId": id(index), "pins": pins})
        })
        .collect();
    serde_json::from_value(json!({
        "documentRevision": "base", "geometry": {"components": geometry},
        "schematic": {"schemaVersion": 4, "documentation": {"designators":[],"wireNumbers":[],
            "terminals":[],"notes":[],"titleBlock":{"title":"","drawingNumber":"","revision":"",
            "author":"","company":"","date":""},"sheets":[]}, "components": components,
            "wires": [], "rails": [], "junctions": [], "referenceMarkers": [
                {"id": id(parts.len()), "position": {"x": 0, "y": 0}}
            ]}
    }))
    .unwrap()
}

/// The six-terminal motor wired outside as the part wires itself inside.
fn six_terminal_request(delta: bool, phase_volts: f64) -> CompileRequest {
    let windings: &[(&str, i32)] = if delta {
        &[
            ("u1", 1),
            ("u2", 2),
            ("v1", 2),
            ("v2", 3),
            ("w1", 3),
            ("w2", 1),
        ]
    } else {
        // An isolated star point, not the neutral of the source.
        &[
            ("u1", 1),
            ("u2", 9),
            ("v1", 2),
            ("v2", 9),
            ("w1", 3),
            ("w2", 9),
        ]
    };
    request(&[
        ("induction_motor_three_phase", six_terminal(), windings),
        source(phase_volts),
    ])
}

fn three_terminal_request(delta: bool, phase_volts: f64, pe: i32) -> CompileRequest {
    request(&[
        (
            "induction_motor_three_terminal",
            three_terminal(delta),
            &[("t1", 1), ("t2", 2), ("t3", 3), ("pe", pe)],
        ),
        source(phase_volts),
    ])
}

#[test]
fn a_live_switch_operates_a_three_phase_starter_with_a_separate_coil() {
    let request = serde_json::from_str(include_str!(
        "../../../tests/golden/stage-10-linked-motor-starter.request.json"
    ))
    .unwrap();
    let mut run = Run::compile(request);
    run.advance(5);
    let result = run.engine.set_operator_state(SetOperatorStateRequest {
        run_id: run.snapshot.metadata.run_id.clone(),
        expected_document_revision: run.snapshot.metadata.document_revision.clone(),
        document_revision: "switch-closed".into(),
        component_id: StableId::parse(id(4)).unwrap(),
        position: OperatorPosition::Closed,
    });
    let SetOperatorStateResult::Success { snapshot, .. } = result else {
        panic!("{result:?}");
    };
    run.snapshot = snapshot;
    let mut peak_motor_current: f64 = 0.0;
    for _ in 0..12 {
        let step = run.snapshot.metadata.simulation_step;
        run.snapshot = run
            .engine
            .advance(AdvanceRequest {
                run_id: run.snapshot.metadata.run_id.clone(),
                step_count: 1,
            })
            .unwrap_or_else(|diagnostics| panic!("advance after step {step}: {diagnostics:?}"));
        peak_motor_current = peak_motor_current.max(run.value(1, "u/current").abs());
    }
    assert!(
        peak_motor_current > 1.0,
        "the switch should power the motor"
    );

    let result = run.engine.set_operator_state(SetOperatorStateRequest {
        run_id: run.snapshot.metadata.run_id.clone(),
        expected_document_revision: "switch-closed".into(),
        document_revision: "switch-open".into(),
        component_id: StableId::parse(id(4)).unwrap(),
        position: OperatorPosition::Open,
    });
    let SetOperatorStateResult::Success { snapshot, .. } = result else {
        panic!("{result:?}");
    };
    run.snapshot = snapshot;
    assert!(run.value(1, "angular_velocity").abs() > 0.0);
    run.advance(75);
    for winding in ["u/current", "v/current", "w/current"] {
        assert!(run.value(1, winding).abs() < 0.01, "{winding}");
    }
}

#[test]
fn the_starter_explains_an_ideal_phase_short_and_solves_a_resistive_one() {
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../tests/golden/stage-10-linked-motor-starter.request.json"
    ))
    .unwrap();
    let jumper = |from, to| json!({"id": id(22), "points":[{"x":from,"y":0},{"x":to,"y":0}]});
    let mut hard_short = fixture.clone();
    // These phases start at equal voltage, but their ideal constraints diverge with time.
    hard_short["schematic"]["components"][0]["parameters"]["phaseOffsetDegrees"] = json!(150.0);
    hard_short["schematic"]["wires"]
        .as_array_mut()
        .unwrap()
        .push(jumper(1, 2));
    let result = Engine::default().compile(serde_json::from_value(hard_short).unwrap());
    let CompileResult::Failure { diagnostics } = result else {
        panic!("directly shorting ideal L1 to L2 should be refused");
    };
    let expected = [
        DiagnosticReference::Component {
            component_id: StableId::parse(id(0)).unwrap(),
        },
        DiagnosticReference::pin(StableId::parse(id(0)).unwrap(), PinId::L1),
        DiagnosticReference::pin(StableId::parse(id(0)).unwrap(), PinId::L2),
        DiagnosticReference::Wire {
            wire_id: StableId::parse(id(22)).unwrap(),
        },
    ];
    assert!(
        diagnostics.iter().any(|diagnostic| {
            diagnostic.code == DiagnosticCode::ShortCircuit
                && expected
                    .iter()
                    .all(|reference| diagnostic.references.contains(reference))
        }),
        "{diagnostics:?}"
    );

    let mut bounded_short = fixture;
    bounded_short["schematic"]["wires"]
        .as_array_mut()
        .unwrap()
        .push(jumper(11, 12));
    let mut run = Run::compile(serde_json::from_value(bounded_short).unwrap());
    run.advance(5);
    let result = run.engine.set_operator_state(SetOperatorStateRequest {
        run_id: run.snapshot.metadata.run_id.clone(),
        expected_document_revision: run.snapshot.metadata.document_revision.clone(),
        document_revision: "switch-closed".into(),
        component_id: StableId::parse(id(4)).unwrap(),
        position: OperatorPosition::Closed,
    });
    let SetOperatorStateResult::Success { snapshot, .. } = result else {
        panic!("{result:?}");
    };
    run.snapshot = snapshot;
    let mut peak: f64 = 0.0;
    for _ in 0..15 {
        run.advance(1);
        peak = peak.max(run.value(0, "l1/current").abs());
    }
    assert!(peak > 100.0, "expected phase short current, got {peak} A");
}

struct Run {
    engine: Engine,
    layout: ResultLayout,
    snapshot: ResultSnapshot,
    diagnostics: Vec<Diagnostic>,
}

impl Run {
    fn compile(request: CompileRequest) -> Self {
        let mut engine = Engine::default();
        let result = engine.compile(request);
        let CompileResult::Success {
            layout,
            initial_snapshot,
            diagnostics,
            ..
        } = result
        else {
            panic!("{result:?}");
        };
        Self {
            engine,
            layout,
            snapshot: initial_snapshot,
            diagnostics,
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

    fn value(&self, part: usize, path: &str) -> f64 {
        let key = format!("{}/{path}", id(part));
        let offset = self
            .layout
            .slots
            .iter()
            .find(|slot| slot.key == key)
            .unwrap_or_else(|| panic!("no slot {key}"))
            .offset;
        self.snapshot.values[offset as usize]
    }
}

const WINDING_KEYS: [&str; 9] = [
    "u/voltage",
    "u/current",
    "v/voltage",
    "v/current",
    "w/voltage",
    "w/current",
    "angular_velocity",
    "electromagnetic_torque",
    "u/current",
];

#[test]
fn star_and_delta_match_the_six_terminal_motor_wired_outside() {
    for delta in [false, true] {
        let mut inside = Run::compile(three_terminal_request(delta, 48.0, 7));
        let mut outside = Run::compile(six_terminal_request(delta, 48.0));
        for step in 1..=120 {
            inside.advance(1);
            outside.advance(1);
            for key in WINDING_KEYS {
                let (actual, expected) = (inside.value(0, key), outside.value(0, key));
                assert!(
                    (actual - expected).abs() <= 1e-6 * expected.abs().max(1.0),
                    "delta={delta} step={step} {key}: {actual} against {expected}"
                );
            }
        }
        assert!(inside.value(0, "angular_velocity") > 1.0);
    }
}

#[test]
fn delta_on_line_voltage_equals_star_on_phase_voltage_in_steady_state() {
    // The same winding voltage U gives the same winding currents, speed and torque: a star motor
    // on a source of phase voltage U and a delta motor on a source of phase voltage U/sqrt(3),
    // whose line voltage is U. The phase of the winding voltage differs by 30 degrees, so the
    // comparison is of RMS values and of the settled speed and torque (Stage 10 tolerances).
    let mut star = Run::compile(three_terminal_request(false, 48.0, 7));
    let mut delta = Run::compile(three_terminal_request(true, 48.0 / 3.0_f64.sqrt(), 7));
    star.advance(240);
    delta.advance(240);
    let rms = |run: &mut Run| {
        let mut sum = 0.0;
        for _ in 0..20 {
            run.advance(1);
            sum += run.value(0, "u/current").powi(2);
        }
        (sum / 20.0).sqrt()
    };
    let (star_current, delta_current) = (rms(&mut star), rms(&mut delta));
    assert!(star_current > 0.1);
    assert!((star_current - delta_current).abs() <= 0.02 * star_current);
    let (speed, other_speed) = (
        star.value(0, "angular_velocity"),
        delta.value(0, "angular_velocity"),
    );
    assert!(speed > 100.0);
    assert!((speed - other_speed).abs() <= 0.5_f64.max(0.02 * speed.abs()));
    let (torque, other_torque) = (
        star.value(0, "electromagnetic_torque"),
        delta.value(0, "electromagnetic_torque"),
    );
    assert!((torque - other_torque).abs() <= 0.05_f64.max(0.03 * torque.abs()));
}

#[test]
fn a_swapped_pair_of_lines_reverses_the_motor() {
    let mut run = Run::compile(request(&[
        (
            "induction_motor_three_terminal",
            three_terminal(false),
            &[("t1", 1), ("t2", 3), ("t3", 2), ("pe", 7)],
        ),
        source(48.0),
    ]));
    run.advance(400);
    assert!(run.value(0, "angular_velocity") < -10.0);
}

fn touch(run: &Run, key: &str) -> f64 {
    run.value(0, key)
}

fn warnings(run: &Run) -> Vec<DiagnosticCode> {
    run.diagnostics
        .iter()
        .filter(|diagnostic| {
            diagnostic.references.iter().any(|reference| {
                matches!(reference, DiagnosticReference::Component { component_id }
                    if component_id.as_str() == id(0))
            })
        })
        .map(|diagnostic| diagnostic.code)
        .collect()
}

#[test]
fn a_motor_with_pe_unconnected_runs_and_says_that_the_frame_is_not_bonded() {
    let mut run = Run::compile(three_terminal_request(false, 48.0, 7));
    let codes = warnings(&run);
    assert!(codes.contains(&DiagnosticCode::ExposedPartNotBonded));
    run.advance(400);
    assert!(run.value(0, "angular_velocity") > 50.0);
    // The frame floats at the reference; an island joined to an explicit marker is read.
    assert_eq!(touch(&run, "valid"), 1.0);
    assert!(touch(&run, "touch_voltage_rms") < 1e-6);
    assert_eq!(touch(&run, "hazard"), 0.0);
}

/// The motor and a leakage from L1 to its frame; `bonded` wires the frame to an earth electrode.
fn leak_request(bonded: bool, leak_ohms: f64, earth_ohms: f64) -> CompileRequest {
    let frame = if bonded { 5 } else { 6 };
    let motor_pins = [("t1", 1), ("t2", 2), ("t3", 3), ("pe", frame)];
    let leak_pins = [("pin1", 1), ("pin2", frame)];
    let mut parts: Vec<Part<'_>> = vec![
        (
            "induction_motor_three_terminal",
            three_terminal(false),
            &motor_pins,
        ),
        source(48.0),
        ("resistor", json!({"resistanceOhms": leak_ohms}), &leak_pins),
    ];
    if bonded {
        parts.push((
            "earth_electrode",
            json!({"earthResistanceOhms": earth_ohms}),
            &[("pe", 5)],
        ));
    }
    request(&parts)
}

#[test]
fn the_frame_of_a_bonded_motor_reads_the_drop_across_the_electrode() {
    // 48 V RMS through 990 ohm and 10 ohm: 48 mA and 0.48 V on the frame.
    let mut run = Run::compile(leak_request(true, 990.0, 10.0));
    assert!(!warnings(&run).contains(&DiagnosticCode::ExposedPartNotBonded));
    run.advance(60);
    assert_eq!(touch(&run, "valid"), 1.0);
    let expected = 48.0 * 10.0 / 1000.0;
    assert!((touch(&run, "touch_voltage_rms") - expected).abs() <= 2e-3 * expected);
    assert!((touch(&run, "touch_voltage_peak") - expected * 2.0_f64.sqrt()).abs() <= 5e-3);
    assert_eq!(touch(&run, "hazard"), 0.0);
}

#[test]
fn the_frame_of_an_unbonded_motor_floats_to_the_voltage_of_the_leak() {
    // The frame of 48 V is below the default limit of 50 V and above a limit of 25 V.
    for (limit, hazard) in [(50.0, 0.0), (25.0, 1.0)] {
        let mut request = leak_request(false, 990.0, 10.0);
        let open_circuit_engine::ComponentSpec::InductionMotorThreeTerminal { parameters, .. } =
            &mut request.schematic.components[0]
        else {
            unreachable!()
        };
        parameters.touch_voltage_limit_volts = limit;
        let mut run = Run::compile(request);
        assert!(warnings(&run).contains(&DiagnosticCode::ExposedPartNotBonded));
        run.advance(60);
        assert_eq!(touch(&run, "valid"), 1.0);
        let expected = 48.0 * (1.0 - 990.0 / 1.0e9);
        assert!((touch(&run, "touch_voltage_rms") - expected).abs() <= 2e-3 * expected);
        assert_eq!(touch(&run, "hazard"), hazard, "limit {limit}");
    }
}

#[test]
fn a_frame_without_an_earth_node_is_not_valid_and_warns() {
    let mut request = three_terminal_request(false, 48.0, 7);
    request.schematic.reference_markers.clear();
    let mut run = Run::compile(request);
    assert!(warnings(&run).contains(&DiagnosticCode::NoEarthPath));
    run.advance(60);
    assert_eq!(touch(&run, "valid"), 0.0);
}

#[test]
fn only_the_load_the_frequency_and_the_limit_are_live() {
    let mut run = Run::compile(three_terminal_request(false, 48.0, 7));
    run.advance(1);
    let mut revision = 0;
    for (parameter_id, value, accepted) in [
        (ParameterId::LoadTorqueNewtonMeters, 0.3, true),
        (ParameterId::FrequencyHz, 60.0, true),
        (ParameterId::TouchVoltageLimitVolts, 25.0, true),
        (ParameterId::WindingConnection, 1.0, false),
        (ParameterId::PolePairs, 3.0, false),
    ] {
        revision += 1;
        let result = run.engine.set_parameter(SetParameterRequest {
            run_id: run.snapshot.metadata.run_id.clone(),
            expected_document_revision: run.snapshot.metadata.document_revision.clone(),
            document_revision: format!("rev-{revision}"),
            component_id: StableId::parse(id(0)).unwrap(),
            parameter_id,
            value,
        });
        match result {
            SetParameterResult::Success { snapshot, .. } if accepted => run.snapshot = snapshot,
            SetParameterResult::Failure { .. } if !accepted => {}
            other => panic!("{parameter_id:?}: {other:?}"),
        }
    }
}

#[test]
fn the_star_point_is_an_internal_node_and_delta_has_none() {
    let nodes = |delta| {
        let request = three_terminal_request(delta, 48.0, 7);
        derive_netlist(&request.schematic, &request.geometry).unwrap()
    };
    let (star, delta) = (nodes(false), nodes(true));
    assert_eq!(star.nodes.len(), delta.nodes.len() + 1);
    let internal = star
        .nodes
        .iter()
        .filter(|node| node.pins.iter().any(|pin| pin.pin_id == PinId::StarPoint))
        .collect::<Vec<_>>();
    assert_eq!(internal.len(), 1);
    assert_eq!(internal[0].pins.len(), 1);
    assert!(
        delta
            .nodes
            .iter()
            .all(|node| node.pins.iter().all(|pin| pin.pin_id != PinId::StarPoint))
    );
    // The star point joins the island of the motor and takes no part in a diagnostic.
    assert!(star.islands.iter().any(|island| {
        island.node_indices.contains(&internal[0].index) && island.node_indices.len() > 2
    }));
    for diagnostic in &star.diagnostics {
        assert!(diagnostic.references.iter().all(|reference| !matches!(
            reference,
            DiagnosticReference::Pin { pin_id, .. } if pin_id == "star_point"
        )));
    }
}

#[test]
fn the_catalog_lists_the_part_with_four_pins_and_the_connection_parameter() {
    let catalog = component_catalog();
    let entry = catalog
        .component_types
        .iter()
        .find(|entry| entry.type_id == ComponentTypeId::InductionMotorThreeTerminal)
        .expect("the part is in the catalog");
    let pins: Vec<_> = entry.pins.iter().map(|pin| pin.id).collect();
    assert_eq!(pins, [PinId::T1, PinId::T2, PinId::T3, PinId::Pe]);
    let connection = entry
        .parameters
        .iter()
        .find(|parameter| parameter.id == ParameterId::WindingConnection)
        .unwrap();
    assert_eq!(connection.default_value, 0.0);
    assert_eq!(entry.fault_kinds, []);
    // The six-terminal motor keeps its twelve pins' worth of definition: six pins, nine parameters.
    let six = catalog
        .component_types
        .iter()
        .find(|entry| entry.type_id == ComponentTypeId::InductionMotorThreePhase)
        .unwrap();
    assert_eq!(six.pins.len(), 6);
    assert_eq!(six.parameters.len(), 9);
    assert_eq!(entry.parameters.len(), 12);
}

#[test]
fn a_wrong_pin_set_or_connection_value_is_refused() {
    let mut request = three_terminal_request(false, 48.0, 7);
    request.geometry.components[0].pins.pop();
    assert!(matches!(
        Engine::default().compile(request),
        CompileResult::Failure { .. }
    ));
    let mut request = three_terminal_request(false, 48.0, 7);
    let open_circuit_engine::ComponentSpec::InductionMotorThreeTerminal { parameters, .. } =
        &mut request.schematic.components[0]
    else {
        unreachable!()
    };
    parameters.winding_connection = 2.0;
    let result = Engine::default().compile(request);
    let CompileResult::Failure { diagnostics } = result else {
        panic!("{result:?}");
    };
    assert!(
        diagnostics
            .iter()
            .any(|diagnostic| diagnostic.code == DiagnosticCode::InvalidParameter)
    );
}

#[test]
fn the_induction_motor_coasts_after_the_linked_contacts_open() {
    for (three_terminals, delta) in [(true, false), (true, true), (false, false), (false, true)] {
        let mut fixture: Value = serde_json::from_str(include_str!(
            "../../../tests/golden/stage-10-linked-motor-starter.request.json"
        ))
        .unwrap();
        let motor = &mut fixture["schematic"]["components"][1];
        let mut parameters = if three_terminals {
            three_terminal(delta)
        } else {
            six_terminal()
        };
        parameters["rotorInertiaKilogramMetersSquared"] = json!(0.02);
        parameters["loadTorqueNewtonMeters"] = json!(0);
        motor["parameters"] = parameters;
        if !three_terminals {
            motor["typeId"] = json!("induction_motor_three_phase");
            let return_nodes = if delta { [12, 13, 11] } else { [15; 3] };
            let pins = ["u1", "u2", "v1", "v2", "w1", "w2"]
                .into_iter()
                .zip([
                    11,
                    return_nodes[0],
                    12,
                    return_nodes[1],
                    13,
                    return_nodes[2],
                ])
                .map(|(pin, x)| json!({"pinId":pin,"position":{"x":x,"y":0}}))
                .collect::<Vec<_>>();
            fixture["geometry"]["components"][1]["pins"] = json!(pins);
        }
        let mut run = Run::compile(serde_json::from_value(fixture).unwrap());
        let operate = |run: &mut Run, revision: &str, position| {
            let result = run.engine.set_operator_state(SetOperatorStateRequest {
                run_id: run.snapshot.metadata.run_id.clone(),
                expected_document_revision: run.snapshot.metadata.document_revision.clone(),
                document_revision: revision.into(),
                component_id: StableId::parse(id(4)).unwrap(),
                position,
            });
            let SetOperatorStateResult::Success { snapshot, .. } = result else {
                panic!("{result:?}");
            };
            run.snapshot = snapshot;
        };
        operate(&mut run, "switch-closed", OperatorPosition::Closed);
        run.advance(150);
        operate(&mut run, "switch-open", OperatorPosition::Open);
        run.advance(100);
        let coast_start = run.snapshot.metadata.simulation_time_seconds;
        let initial_speed = run.value(1, "angular_velocity");
        assert!(initial_speed > 10.0, "motor never spun up: {initial_speed}");
        for _ in 0..4 {
            run.advance(100);
            let elapsed = run.snapshot.metadata.simulation_time_seconds - coast_start;
            // With the contacts open and the electrical transient settled, J/b is 2 s.
            let expected = initial_speed * (-elapsed / 2.0).exp();
            let speed = run.value(1, "angular_velocity");
            assert!(
                (speed - expected).abs() <= 0.01 * expected,
                "three terminals={three_terminals}, delta={delta}, t={elapsed}: {speed} vs {expected}",
            );
        }
    }
}

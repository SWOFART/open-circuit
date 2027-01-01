//! The per-wire potential slots of docs/contracts/wire-energized.md.

use open_circuit_engine::{
    AdvanceRequest, CompileRequest, CompileResult, Engine, ResultLayout, ResultQuantity,
    ResultSignConvention, ResultSnapshot, StableId, Unit,
};
use serde_json::from_str;

const SCHEMATIC_JSON: &str = include_str!("../../../tests/golden/stage-1-divider.schematic.json");
const GEOMETRY_JSON: &str = include_str!("../../../tests/golden/stage-1-divider.geometry.json");

const SOURCE_TO_R1: &str = "00000000-0000-4000-8000-000000000004";
const R1_TO_R2: &str = "00000000-0000-4000-8000-000000000005";
const R2_TO_SOURCE: &str = "00000000-0000-4000-8000-000000000006";

fn compile() -> (Engine, ResultLayout, ResultSnapshot) {
    let mut engine = Engine::default();
    let CompileResult::Success {
        layout,
        initial_snapshot,
        diagnostics,
        ..
    } = engine.compile(CompileRequest {
        schematic: from_str(SCHEMATIC_JSON).unwrap(),
        geometry: from_str(GEOMETRY_JSON).unwrap(),
        document_revision: "wire-potential-1".to_owned(),
        faults: None,
    })
    else {
        panic!("the divider must compile");
    };
    assert!(diagnostics.is_empty());
    (engine, layout, initial_snapshot)
}

fn potential(layout: &ResultLayout, snapshot: &ResultSnapshot, wire_id: &str) -> f64 {
    let slot = layout
        .slots
        .iter()
        .find(|slot| slot.key == format!("{wire_id}/potential"))
        .expect("the layout has a potential slot for the wire");
    assert_eq!(slot.component_id, StableId::parse(wire_id).unwrap());
    assert_eq!(slot.quantity, ResultQuantity::RmsPotential);
    assert_eq!(slot.unit, Unit::Volt);
    assert_eq!(slot.sign_convention, ResultSignConvention::Unsigned);
    snapshot.values[slot.offset as usize]
}

fn voltage(layout: &ResultLayout, snapshot: &ResultSnapshot, component_id: &str) -> f64 {
    let slot = layout
        .slots
        .iter()
        .find(|slot| {
            slot.component_id.as_str() == component_id && slot.quantity == ResultQuantity::Voltage
        })
        .unwrap();
    snapshot.values[slot.offset as usize]
}

#[test]
fn each_wire_reports_the_potential_of_its_net_against_the_island_reference() {
    let (_, layout, snapshot) = compile();
    let r1 = voltage(&layout, &snapshot, "00000000-0000-4000-8000-000000000002");
    let r2 = voltage(&layout, &snapshot, "00000000-0000-4000-8000-000000000003");

    assert!((potential(&layout, &snapshot, SOURCE_TO_R1) - (r1 + r2)).abs() < 1e-9);
    assert!((potential(&layout, &snapshot, R1_TO_R2) - r2).abs() < 1e-9);
    assert!(potential(&layout, &snapshot, R2_TO_SOURCE).abs() < 1e-9);
    assert!(snapshot.values.iter().all(|value| value.is_finite()));
}

#[test]
fn wire_slots_follow_the_component_slots_in_wire_id_order() {
    let (_, layout, _) = compile();
    let wire_slots = layout
        .slots
        .iter()
        .filter(|slot| slot.quantity == ResultQuantity::RmsPotential)
        .collect::<Vec<_>>();
    assert_eq!(wire_slots.len(), 3);
    let first_wire = wire_slots[0].offset as usize;
    assert_eq!(wire_slots.len() + first_wire, layout.slots.len());
    assert!(
        wire_slots
            .windows(2)
            .all(|pair| pair[0].key < pair[1].key && pair[0].offset + 1 == pair[1].offset)
    );
    assert_eq!(layout.value_count as usize, layout.slots.len());
}

#[test]
fn the_potential_stays_exact_for_direct_current_while_the_run_advances() {
    let (mut engine, layout, first) = compile();
    let run_id = engine.latest_snapshot().unwrap().metadata.run_id.clone();
    let later = engine
        .advance(AdvanceRequest {
            run_id,
            step_count: 50,
        })
        .unwrap();
    for wire_id in [SOURCE_TO_R1, R1_TO_R2, R2_TO_SOURCE] {
        let before = potential(&layout, &first, wire_id);
        let after = potential(&layout, &later, wire_id);
        assert!((before - after).abs() < 1e-9, "{wire_id}: {before} {after}");
    }
}

const AC_REQUEST: &str =
    include_str!("../../../tests/golden/stage-9-drawn-rc-50-phase-0.request.json");

#[test]
fn an_alternating_wire_reports_a_steady_rms_not_the_instantaneous_value() {
    let mut engine = Engine::default();
    let CompileResult::Success {
        run_id,
        layout,
        initial_snapshot,
        ..
    } = engine.compile(from_str::<CompileRequest>(AC_REQUEST).unwrap())
    else {
        panic!("the AC circuit must compile");
    };
    const SOURCE_SIDE: &str = "00000000-0000-4000-8000-000000000004";
    const RETURN: &str = "00000000-0000-4000-8000-000000000006";
    // 10 V RMS, 50 Hz: after ten periods the smoothed RMS sits near 10 V (within 10 %) at every
    // millisecond of the next two periods, never near the 0 V of a zero crossing, while the
    // return wire at the island reference stays at 0 V.
    engine
        .advance(AdvanceRequest {
            run_id: run_id.clone(),
            step_count: 200,
        })
        .unwrap();
    let mut lowest = f64::MAX;
    let mut highest = f64::MIN;
    for _ in 0..40 {
        let snapshot = engine
            .advance(AdvanceRequest {
                run_id: run_id.clone(),
                step_count: 1,
            })
            .unwrap();
        let value = potential(&layout, &snapshot, SOURCE_SIDE);
        lowest = lowest.min(value);
        highest = highest.max(value);
        assert!(potential(&layout, &snapshot, RETURN).abs() < 1e-9);
    }
    assert!(lowest > 9.0 && highest < 11.0, "{lowest}..{highest}");
    // The compile snapshot is the instantaneous initial state, exactly the magnitude.
    assert!(potential(&layout, &initial_snapshot, SOURCE_SIDE) >= 0.0);
}

#[test]
fn the_star_neutral_references_all_three_phases_with_the_control_switch_open() {
    let fixture = include_str!("../../../tests/golden/stage-10-linked-motor-starter.request.json");
    // Make the source sort before and after the other components.
    for source_suffix in ["000", "099"] {
        let fixture = fixture.replace(
            "00000000-0000-4000-8000-000000000000",
            &format!("00000000-0000-4000-8000-000000000{source_suffix}"),
        );
        let mut request: serde_json::Value = from_str(&fixture).unwrap();
        request["schematic"]["referenceMarkers"] = serde_json::json!([]);
        let wires = request["schematic"]["wires"].as_array_mut().unwrap();
        let wire_id = |x| format!("00000000-0000-4000-8000-{:012}", 30 + x);
        for x in [0, 2, 3, 11, 12, 13] {
            wires.push(serde_json::json!({
                "id": wire_id(x),
                "points": [{"x":x,"y":0},{"x":x,"y":1}],
            }));
        }
        let mut engine = Engine::default();
        let result = engine.compile(serde_json::from_value(request).unwrap());
        let CompileResult::Success { run_id, layout, .. } = result else {
            panic!("{result:?}");
        };
        let snapshot = engine
            .advance(AdvanceRequest {
                run_id,
                step_count: 200,
            })
            .unwrap();
        for phase in [
            "00000000-0000-4000-8000-000000000020",
            &wire_id(2),
            &wire_id(3),
        ] {
            let rms = potential(&layout, &snapshot, phase);
            assert!((207.0..253.0).contains(&rms), "{phase}: {rms}");
        }
        for dark in [
            &wire_id(0),
            &wire_id(11),
            &wire_id(12),
            &wire_id(13),
            "00000000-0000-4000-8000-000000000021",
        ] {
            assert!(potential(&layout, &snapshot, dark) < 0.5, "{dark}");
        }
    }
}

#[test]
fn the_divider_keeps_running_after_a_part_leaves_an_unconnected_wire() {
    use open_circuit_engine::{Diagnostic, DiagnosticCode, DiagnosticReference};
    use serde_json::{Value, json};

    let starter: Value = from_str(include_str!(
        "../../../tests/golden/stage-10-linked-motor-starter.request.json"
    ))
    .unwrap();
    let wire_id = "00000000-0000-4000-8000-000000000051";
    for part in [2, 3, 5] {
        let mut component = starter["schematic"]["components"][part].clone();
        let mut geometry = starter["geometry"]["components"][part].clone();
        let part_id = "00000000-0000-4000-8000-000000000050";
        component["id"] = json!(part_id);
        component.as_object_mut().unwrap().remove("driverCoilId");
        component["position"]["y"] = json!(100);
        geometry["componentId"] = json!(part_id);
        let pins = geometry["pins"].as_array_mut().unwrap();
        for pin in pins.iter_mut() {
            pin["position"]["y"] = json!(100);
        }
        let x = pins[0]["position"]["x"].as_i64().unwrap();
        let mut schematic: Value = from_str(SCHEMATIC_JSON).unwrap();
        let mut pins: Value = from_str(GEOMETRY_JSON).unwrap();
        schematic["wires"].as_array_mut().unwrap().push(json!({
            "id": wire_id,
            "points": [{"x":x,"y":100},{"x":x,"y":101}],
        }));
        schematic["components"]
            .as_array_mut()
            .unwrap()
            .push(component);
        pins["components"].as_array_mut().unwrap().push(geometry);
        let mut engine = Engine::default();
        let compile_request = |schematic, geometry, revision: &str| CompileRequest {
            schematic: serde_json::from_value(schematic).unwrap(),
            geometry: serde_json::from_value(geometry).unwrap(),
            document_revision: revision.to_owned(),
            faults: None,
        };
        let before = engine.compile(compile_request(schematic.clone(), pins.clone(), "before"));
        let CompileResult::Success {
            run_id,
            diagnostics,
            ..
        } = before
        else {
            panic!("{before:?}");
        };
        assert!(
            !diagnostics
                .iter()
                .any(|d| d.code == DiagnosticCode::UnconnectedWire)
        );
        engine
            .advance(AdvanceRequest {
                run_id,
                step_count: 1,
            })
            .unwrap();

        schematic["components"].as_array_mut().unwrap().pop();
        pins["components"].as_array_mut().unwrap().pop();
        let after = engine.compile(compile_request(schematic, pins, "after"));
        let CompileResult::Success {
            run_id,
            layout,
            diagnostics,
            ..
        } = after
        else {
            panic!("{after:?}");
        };
        assert_eq!(
            diagnostics,
            vec![Diagnostic::warning(
                DiagnosticCode::UnconnectedWire,
                vec![DiagnosticReference::Wire {
                    wire_id: StableId::parse(wire_id).unwrap()
                }],
            )]
        );
        let snapshot = engine
            .advance(AdvanceRequest {
                run_id,
                step_count: 1,
            })
            .unwrap();
        assert_eq!(potential(&layout, &snapshot, wire_id), 0.0);
        let (_, baseline_layout, baseline) = compile();
        assert_eq!(
            potential(&layout, &snapshot, SOURCE_TO_R1),
            potential(&baseline_layout, &baseline, SOURCE_TO_R1),
        );
    }
}

#[test]
fn without_a_ground_marker_the_minus_of_a_dc_source_is_zero_volts() {
    // The divider with the source turned over and no marker: the wire on the minus terminal is
    // dark and the wire on the plus terminal carries the supply.
    let mut schematic: serde_json::Value = from_str(SCHEMATIC_JSON).unwrap();
    schematic["referenceMarkers"] = serde_json::json!([]);
    let mut geometry: serde_json::Value = from_str(GEOMETRY_JSON).unwrap();
    let source = "00000000-0000-4000-8000-000000000001";
    for component in geometry["components"].as_array_mut().unwrap() {
        if component["componentId"] == source {
            let pins = component["pins"].as_array_mut().unwrap();
            let first = pins[0]["position"].clone();
            pins[0]["position"] = pins[1]["position"].clone();
            pins[1]["position"] = first;
        }
    }
    let mut engine = Engine::default();
    let CompileResult::Success {
        layout,
        initial_snapshot,
        ..
    } = engine.compile(CompileRequest {
        schematic: serde_json::from_value(schematic).unwrap(),
        geometry: serde_json::from_value(geometry).unwrap(),
        document_revision: "wire-potential-minus".to_owned(),
        faults: None,
    })
    else {
        panic!("the turned divider must compile");
    };
    let at = |wire| potential(&layout, &initial_snapshot, wire);

    // Turned over, the wire to R1 is on the minus and the wire back from R2 on the plus.
    assert!(at(SOURCE_TO_R1).abs() < 1e-9);
    assert!(at(R2_TO_SOURCE) > 1.0);
}

#[test]
fn an_ac_source_does_not_take_the_zero_volts_of_a_battery() {
    // One loop without a marker: an AC source in place of the battery of the divider, a battery
    // in place of R1, and R2. The AC terminal has the lower node, and it is not zero volts.
    let mut schematic: serde_json::Value = from_str(SCHEMATIC_JSON).unwrap();
    schematic["referenceMarkers"] = serde_json::json!([]);
    for component in schematic["components"].as_array_mut().unwrap() {
        if component["id"] == "00000000-0000-4000-8000-000000000001" {
            component["typeId"] = "ac_voltage_source".into();
            component["parameters"] = serde_json::json!({
                "voltageRmsVolts": 12.0, "frequencyHz": 50.0,
                "phaseOffsetDegrees": 0.0, "internalResistanceOhms": 0.1
            });
        } else if component["id"] == "00000000-0000-4000-8000-000000000002" {
            component["typeId"] = "dc_voltage_source".into();
            component["parameters"] =
                serde_json::json!({ "voltageVolts": 5.0, "internalResistanceOhms": 0.1 });
        }
    }
    let mut engine = Engine::default();
    let CompileResult::Success {
        layout,
        initial_snapshot,
        ..
    } = engine.compile(CompileRequest {
        schematic: serde_json::from_value(schematic).unwrap(),
        geometry: from_str(GEOMETRY_JSON).unwrap(),
        document_revision: "wire-potential-mixed".to_owned(),
        faults: None,
    })
    else {
        panic!("the mixed loop must compile");
    };

    // The wire from the battery's minus to R2.
    assert!(potential(&layout, &initial_snapshot, R1_TO_R2).abs() < 1e-9);
    assert!(potential(&layout, &initial_snapshot, R2_TO_SOURCE) > 1.0);
}

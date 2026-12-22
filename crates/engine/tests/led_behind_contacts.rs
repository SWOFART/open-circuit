//! Two faults of the owner's drawing with indicator LEDs behind the contacts of a reversing
//! starter.
//!
//! - The 100 kohm leak of an open linked contact put 2.3 mA from 230 V through the LED behind it:
//!   the LED read as lit and its wire as live.
//! - Closing a switch that puts an LED and a diode straight across a phase, beside the motor,
//!   made every public step run out of Newton iterations and repeat with 256 times more internal
//!   steps, which froze the application.

use open_circuit_engine::{
    AdvanceRequest, CompileRequest, CompileResult, DeviceState, Engine, OperatorPosition,
    ResultLayout, ResultQuantity, ResultSnapshot, SetOperatorStateRequest, SetOperatorStateResult,
    StableId,
};
use std::time::Instant;

fn compile(request: &str) -> (Engine, StableId, ResultLayout, ResultSnapshot) {
    let request: CompileRequest = serde_json::from_str(request).unwrap();
    let mut engine = Engine::default();
    match engine.compile(request) {
        CompileResult::Success {
            run_id,
            layout,
            initial_snapshot,
            ..
        } => (engine, run_id, layout, initial_snapshot),
        CompileResult::Failure { diagnostics } => {
            panic!("the drawing does not compile: {diagnostics:?}")
        }
    }
}

#[test]
fn an_led_behind_an_open_contact_stays_dark() {
    let request = include_str!("../../../tests/golden/owner-leds-behind-contacts.request.json");
    let drawing: serde_json::Value = serde_json::from_str(request).unwrap();
    let drawn_leds: Vec<&str> = drawing["schematic"]["components"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|component| component["typeId"] == "led")
        .map(|component| component["id"].as_str().unwrap())
        .collect();
    let (mut engine, run_id, layout, _) = compile(request);
    let behind_contacts: Vec<&str> = drawing["schematic"]["wires"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|wire| {
            // The wire from each open contact of the indicator branches to its load.
            let ends = wire["points"].as_array().unwrap();
            ends.iter()
                .all(|p| [46, 54].contains(&p["x"].as_i64().unwrap()))
                && ends
                    .iter()
                    .all(|p| (4..=8).contains(&p["y"].as_i64().unwrap()))
        })
        .map(|wire| wire["id"].as_str().unwrap())
        .collect();
    assert_eq!(behind_contacts.len(), 2);
    // Every step of one period of the supply.
    for _ in 0..20 {
        let snapshot = engine
            .advance(AdvanceRequest {
                run_id: run_id.clone(),
                step_count: 1,
            })
            .unwrap();
        let lit = snapshot.states.iter().any(|state| {
            matches!(state, DeviceState::Led { lit: true, component_id, .. }
                if drawn_leds.contains(&component_id.as_str()))
        });
        assert!(!lit);
        for slot in layout.slots.iter().filter(|slot| {
            slot.quantity == ResultQuantity::RmsPotential
                && behind_contacts.contains(&slot.component_id.as_str())
        }) {
            assert_eq!(snapshot.values[slot.offset as usize], 0.0, "{}", slot.key);
        }
    }
    assert!(!drawn_leds.is_empty());
}

#[test]
fn a_short_through_an_led_beside_a_motor_does_not_stall_the_run() {
    let (mut engine, run_id, layout, _) = compile(include_str!(
        "../../../tests/golden/owner-leds-behind-contacts.request.json"
    ));
    // The cost of the same steps before the switch closes is the measure of this machine.
    let started = Instant::now();
    engine
        .advance(AdvanceRequest {
            run_id: run_id.clone(),
            step_count: 10,
        })
        .unwrap();
    let open = started.elapsed();
    let result = engine.set_operator_state(SetOperatorStateRequest {
        run_id: run_id.clone(),
        expected_document_revision: "owner".into(),
        document_revision: "closed".into(),
        component_id: serde_json::from_value(serde_json::json!(
            "b68e72f0-8f08-4f74-827a-8d9801419c72"
        ))
        .unwrap(),
        position: OperatorPosition::Closed,
    });
    assert!(
        matches!(result, SetOperatorStateResult::Success { .. }),
        "{result:?}"
    );
    // Step 25 is the crest of L1: the LED carries the current of a short.
    let started = Instant::now();
    let snapshot = engine
        .advance(AdvanceRequest {
            run_id,
            step_count: 15,
        })
        .unwrap();
    // The stall cost more than a hundred times the open circuit.
    let closed = started.elapsed();
    assert!(closed < open * 30, "{closed:?} against {open:?}");
    let largest = layout
        .slots
        .iter()
        .filter(|slot| slot.quantity == ResultQuantity::Current)
        .map(|slot| snapshot.values[slot.offset as usize])
        .fold(0.0_f64, f64::max);
    assert!((1000.0..4000.0).contains(&largest), "{largest} A");
}

/// A 24 V DC supply, one more part with its pins at the given points, and an LED from the point
/// (8, 0) to the minus of the supply. Returns whether the LED is lit and the volts on its wire.
fn led_behind(part: serde_json::Value, pins: &[(&str, i64, i64)], capacitor: bool) -> (bool, f64) {
    use serde_json::json;
    const SOURCE: &str = "00000000-0000-4000-8000-000000004830";
    const PART: &str = "00000000-0000-4000-8000-000000004831";
    const LED: &str = "00000000-0000-4000-8000-000000004832";
    const WIRE: &str = "00000000-0000-4000-8000-000000004833";
    const CAPACITOR: &str = "00000000-0000-4000-8000-000000004834";
    let pin = |id: &str, x: i64, y: i64| json!({"pinId": id, "position": {"x": x, "y": y}});
    let placed = |id: &str, type_id: &str, parameters: serde_json::Value| {
        json!({"id": id, "typeId": type_id, "position": {"x": 0, "y": 0}, "rotationDeg": 0,
               "parameters": parameters})
    };
    let mut part = part;
    part["id"] = json!(PART);
    part["position"] = json!({"x": 4, "y": 0});
    part["rotationDeg"] = json!(0);
    let mut components = vec![
        placed(
            SOURCE,
            "dc_voltage_source",
            json!({"voltageVolts": 24, "internalResistanceOhms": 0.1}),
        ),
        part,
        placed(
            LED,
            "led",
            json!({"saturationCurrentAmps": 1e-14, "idealityFactor": 2,
                                  "litCurrentAmps": 0.00001}),
        ),
    ];
    let mut geometry = vec![
        json!({"componentId": SOURCE, "pins": [pin("pin1", 0, 0), pin("pin2", 0, 8)]}),
        json!({"componentId": PART, "pins":
               pins.iter().map(|&(id, x, y)| pin(id, x, y)).collect::<Vec<_>>()}),
        json!({"componentId": LED, "pins": [pin("p", 10, 0), pin("n", 0, 8)]}),
    ];
    if capacitor {
        components.push(placed(
            CAPACITOR,
            "capacitor",
            json!({"capacitanceFarads": 0.001}),
        ));
        geometry.push(
            json!({"componentId": CAPACITOR, "pins": [pin("pin1", 0, 0), pin("pin2", 0, 8)]}),
        );
    }
    let mut schematic: serde_json::Value = serde_json::from_str(include_str!(
        "../../../tests/golden/stage-1-divider.schematic.json"
    ))
    .unwrap();
    schematic["components"] = json!(components);
    schematic["wires"] = json!([{"id": WIRE, "points": [{"x": 8, "y": 0}, {"x": 10, "y": 0}]}]);
    schematic["referenceMarkers"] = json!([
        {"id": "00000000-0000-4000-8000-000000004835", "position": {"x": 0, "y": 8}},
    ]);
    let request = json!({"schematic": schematic, "geometry": {"components": geometry},
                         "documentRevision": "owner"});
    let (mut engine, run_id, layout, _) = compile(&request.to_string());
    let snapshot = engine
        .advance(AdvanceRequest {
            run_id,
            step_count: 5,
        })
        .unwrap();
    let lit = snapshot
        .states
        .iter()
        .any(|state| matches!(state, DeviceState::Led { lit: true, .. }));
    let volts = layout
        .slots
        .iter()
        .find(|slot| {
            slot.quantity == ResultQuantity::RmsPotential && slot.component_id.as_str() == WIRE
        })
        .map(|slot| snapshot.values[slot.offset as usize])
        .unwrap();
    (lit, volts)
}

#[test]
fn an_led_behind_an_open_power_pole_of_a_contactor_stays_dark() {
    let contactor = serde_json::json!({"typeId": "contactor_three_pole", "parameters": {
        "coilResistanceOhms": 100, "coilInductanceHenries": 0.5, "pickupCurrentAmps": 0.04,
        "dropoutCurrentAmps": 0.02, "closedContactResistanceOhms": 0.1,
        "coilSenseSeconds": 0.02}});
    let pins = [
        ("a1", 20, 20),
        ("a2", 22, 20),
        ("l1", 0, 0),
        ("t1", 8, 0),
        ("l2", 24, 20),
        ("t2", 26, 20),
        ("l3", 28, 20),
        ("t3", 30, 20),
        ("no_1", 32, 20),
        ("no_2", 34, 20),
        ("nc_1", 36, 20),
        ("nc_2", 38, 20),
    ];
    for capacitor in [false, true] {
        assert_eq!(
            led_behind(contactor.clone(), &pins, capacitor),
            (false, 0.0)
        );
    }
}

#[test]
fn an_led_behind_a_closed_switch_is_lit_with_a_capacitor_on_the_supply() {
    let resistor = serde_json::json!({"typeId": "resistor",
                                      "parameters": {"resistanceOhms": 1000}});
    let (lit, volts) = led_behind(resistor, &[("pin1", 0, 0), ("pin2", 8, 0)], true);
    assert!(lit && volts > 1.0, "{lit} {volts}");
}

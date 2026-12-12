//! The wires beyond a coil are not energized by the coil (issues 445 and 447): a button that
//! opens the circuit of a coil that still carries current lets the coil drive a flyback voltage
//! through the leakage of the open contacts, and the display used to light the wires of the coil
//! for about 150 ms, as if a source supplied them. The display rule does not treat a coil of any
//! model as a path of supply: a wire that only a coil connects to the source reports 0 V.
//!
//! Each case is a source whose plus pin is wired to the coil's first pin, with the coil's second
//! pin wired to a stub that nothing else touches. Without the rule the stub would sit at the
//! source's potential through the coil.

use open_circuit_engine::{CompileRequest, CompileResult, Engine, ResultQuantity};
use serde_json::{Value, json};

const SOURCE: &str = "00000000-0000-4000-8000-000000004470";
const COIL: &str = "00000000-0000-4000-8000-000000004471";
const FEED: &str = "00000000-0000-4000-8000-000000004472";
const STUB: &str = "00000000-0000-4000-8000-000000004473";

struct Model {
    type_id: &'static str,
    parameters: Value,
    /// The coil's two pins and the pins of its contacts, which stay unconnected.
    pins: &'static [&'static str],
}

fn request(model: &Model) -> CompileRequest {
    let mut schematic: Value = serde_json::from_str(include_str!(
        "../../../tests/golden/stage-1-divider.schematic.json"
    ))
    .unwrap();
    schematic["components"] = json!([
        {"id": SOURCE, "position": {"x": 0, "y": 0}, "rotationDeg": 0,
         "typeId": "dc_voltage_source",
         "parameters": {"voltageVolts": 24, "internalResistanceOhms": 0.1}},
        {"id": COIL, "position": {"x": 6, "y": 0}, "rotationDeg": 0,
         "typeId": model.type_id, "parameters": model.parameters},
    ]);
    schematic["wires"] = json!([
        {"id": FEED, "points": [{"x": 0, "y": 0}, {"x": 6, "y": 0}]},
        {"id": STUB, "points": [{"x": 6, "y": 4}, {"x": 9, "y": 4}]},
    ]);
    schematic["referenceMarkers"] = json!([
        {"id": "00000000-0000-4000-8000-000000004474", "position": {"x": 0, "y": 4}},
    ]);
    // The coil on (6, 0) and (6, 4); the pins of the contacts far to the right.
    let coil_pins = model
        .pins
        .iter()
        .enumerate()
        .map(|(index, pin)| match index {
            0 => json!({"pinId": pin, "position": {"x": 6, "y": 0}}),
            1 => json!({"pinId": pin, "position": {"x": 6, "y": 4}}),
            other => {
                json!({"pinId": pin, "position": {"x": 20 + 2 * other as i64, "y": 10}})
            }
        });
    serde_json::from_value(json!({
        "schematic": schematic,
        "geometry": {"components": [
            {"componentId": SOURCE, "pins": [
                {"pinId": "pin1", "position": {"x": 0, "y": 0}},
                {"pinId": "pin2", "position": {"x": 0, "y": 4}},
            ]},
            {"componentId": COIL, "pins": coil_pins.collect::<Vec<_>>()},
        ]},
        "documentRevision": "coil-display",
    }))
    .unwrap()
}

fn potentials(model: &Model) -> (f64, f64) {
    let mut engine = Engine::default();
    let CompileResult::Success {
        layout,
        initial_snapshot,
        ..
    } = engine.compile(request(model))
    else {
        panic!("{} does not compile", model.type_id);
    };
    let potential = |wire: &str| {
        let slot = layout
            .slots
            .iter()
            .find(|slot| {
                slot.quantity == ResultQuantity::RmsPotential && slot.component_id.as_str() == wire
            })
            .unwrap_or_else(|| panic!("no potential slot for {wire}"));
        initial_snapshot.values[slot.offset as usize]
    };
    (potential(FEED), potential(STUB))
}

#[test]
fn a_wire_that_only_a_coil_connects_to_the_source_is_not_energized() {
    let coil = json!({
        "coilResistanceOhms": 100, "coilInductanceHenries": 0.5,
        "pickupCurrentAmps": 0.04, "dropoutCurrentAmps": 0.02,
    });
    let with_contacts = json!({
        "coilResistanceOhms": 100, "coilInductanceHenries": 0.5,
        "pickupCurrentAmps": 0.04, "dropoutCurrentAmps": 0.02,
        "closedContactResistanceOhms": 0.1,
    });
    let timer = json!({
        "coilResistanceOhms": 240, "pickupCurrentAmps": 0.08, "dropoutCurrentAmps": 0.04,
        "closedResistanceOhms": 0.01, "delaySeconds": 1.0,
    });
    for model in [
        Model {
            type_id: "control_coil",
            parameters: coil,
            pins: &["a1", "a2"],
        },
        Model {
            type_id: "relay_spdt",
            parameters: with_contacts.clone(),
            pins: &[
                "coil_positive",
                "coil_negative",
                "common",
                "normally_open",
                "normally_closed",
            ],
        },
        Model {
            type_id: "contactor",
            parameters: with_contacts,
            pins: &["a1", "a2", "no_1", "no_2", "nc_1", "nc_2"],
        },
        Model {
            type_id: "relay_on_delay",
            parameters: timer.clone(),
            pins: &["a1", "a2", "no1", "no2", "nc1", "nc2"],
        },
        Model {
            type_id: "relay_off_delay",
            parameters: timer,
            pins: &["a1", "a2", "no1", "no2", "nc1", "nc2"],
        },
    ] {
        let (feed, stub) = potentials(&model);
        assert!(
            feed > 20.0,
            "{}: the wire of the source is energized: {feed} V",
            model.type_id
        );
        assert!(
            stub < 0.5,
            "{}: the wire beyond the coil is not: {stub} V",
            model.type_id
        );
    }
}

/// Two coils in series: the wire between them and the stub beyond the second one have no route to
/// the source that avoids a coil, so both report 0 V, while the wire of the source is energized.
#[test]
fn the_wires_between_and_beyond_two_coils_in_series_are_not_energized() {
    const SECOND: &str = "00000000-0000-4000-8000-000000004475";
    const MIDDLE: &str = "00000000-0000-4000-8000-000000004476";
    let coil = json!({
        "coilResistanceOhms": 100, "coilInductanceHenries": 0.5,
        "pickupCurrentAmps": 0.04, "dropoutCurrentAmps": 0.02,
    });
    let mut schematic: Value = serde_json::from_str(include_str!(
        "../../../tests/golden/stage-1-divider.schematic.json"
    ))
    .unwrap();
    schematic["components"] = json!([
        {"id": SOURCE, "position": {"x": 0, "y": 0}, "rotationDeg": 0,
         "typeId": "dc_voltage_source",
         "parameters": {"voltageVolts": 24, "internalResistanceOhms": 0.1}},
        {"id": COIL, "position": {"x": 6, "y": 0}, "rotationDeg": 0,
         "typeId": "control_coil", "parameters": coil},
        {"id": SECOND, "position": {"x": 12, "y": 0}, "rotationDeg": 0,
         "typeId": "control_coil", "parameters": coil},
    ]);
    schematic["wires"] = json!([
        {"id": FEED, "points": [{"x": 0, "y": 0}, {"x": 6, "y": 0}]},
        {"id": MIDDLE, "points": [{"x": 6, "y": 4}, {"x": 9, "y": 4}, {"x": 9, "y": 0}, {"x": 12, "y": 0}]},
        {"id": STUB, "points": [{"x": 12, "y": 4}, {"x": 15, "y": 4}]},
    ]);
    schematic["referenceMarkers"] = json!([
        {"id": "00000000-0000-4000-8000-000000004474", "position": {"x": 0, "y": 4}},
    ]);
    let request: CompileRequest = serde_json::from_value(json!({
        "schematic": schematic,
        "geometry": {"components": [
            {"componentId": SOURCE, "pins": [
                {"pinId": "pin1", "position": {"x": 0, "y": 0}},
                {"pinId": "pin2", "position": {"x": 0, "y": 4}},
            ]},
            {"componentId": COIL, "pins": [
                {"pinId": "a1", "position": {"x": 6, "y": 0}},
                {"pinId": "a2", "position": {"x": 6, "y": 4}},
            ]},
            {"componentId": SECOND, "pins": [
                {"pinId": "a1", "position": {"x": 12, "y": 0}},
                {"pinId": "a2", "position": {"x": 12, "y": 4}},
            ]},
        ]},
        "documentRevision": "two-coils",
    }))
    .unwrap();
    let mut engine = Engine::default();
    let result = engine.compile(request);
    let CompileResult::Success {
        layout,
        initial_snapshot,
        ..
    } = result
    else {
        panic!("two coils in series do not compile: {result:?}");
    };
    let potential = |wire: &str| {
        let slot = layout
            .slots
            .iter()
            .find(|slot| {
                slot.quantity == ResultQuantity::RmsPotential && slot.component_id.as_str() == wire
            })
            .unwrap_or_else(|| panic!("no potential slot for {wire}"));
        initial_snapshot.values[slot.offset as usize]
    };
    assert!(
        potential(FEED) > 20.0,
        "the wire of the source is energized"
    );
    assert!(potential(MIDDLE) < 0.5, "the wire between the coils is not");
    assert!(
        potential(STUB) < 0.5,
        "the wire beyond the second coil is not"
    );
}

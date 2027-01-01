//! The Stage 20 time relay functions through project persistence and the real Engine/OCF2 bridge.

mod common;

use common::Run;
use open_circuit_app_lib::project::{read_project_file, write_project_file};
use open_circuit_engine::{
    CompileRequest, DeviceState, RelayContactState, ResultSnapshot, component_catalog,
};
use serde_json::{Value, json};

const SOURCE: &str = "00000000-0000-4000-8000-000000000001";

/// Every time relay, the two Stage 14 ones included.
const RELAYS: [&str; 9] = [
    "relay_on_delay",
    "relay_off_delay",
    "relay_pulse_on",
    "relay_pulse_off",
    "relay_on_off_delay",
    "relay_flasher",
    "relay_star_delta",
    "relay_control_off_delay",
    "relay_control_pulse",
];

/// The one relay with two outputs cannot drive a separately drawn contact.
const NOT_A_DRIVER: &str = "relay_star_delta";

fn id(number: usize) -> String {
    format!("00000000-0000-4000-8000-{number:012}")
}

fn part(id: &str, kind: &str, parameters: Value) -> Value {
    json!({
        "id": id, "typeId": kind, "parameters": parameters,
        "position": {"x": 0, "y": 0}, "rotationDeg": 0,
    })
}

fn geometry(id: &str, pins: &[(&str, i32)]) -> Value {
    json!({
        "componentId": id,
        "pins": pins.iter().map(|(pin, x)| json!({
            "pinId": pin, "position": {"x": x, "y": 0}
        })).collect::<Vec<_>>(),
    })
}

fn defaults(kind: &str) -> Value {
    let catalog = component_catalog();
    let entry = catalog
        .component_types
        .iter()
        .find(|entry| serde_json::to_value(entry.type_id).unwrap() == kind)
        .unwrap_or_else(|| panic!("missing catalog entry {kind}"));
    Value::Object(
        entry
            .parameters
            .iter()
            .map(|parameter| {
                let key: String =
                    serde_json::from_value(serde_json::to_value(parameter.id).unwrap()).unwrap();
                (key, json!(parameter.default_value))
            })
            .collect(),
    )
}

/// Every relay on one supply, with B1 tied to A1 where there is one, and a
/// separately drawn contact on each relay that can drive one.
fn circuit() -> CompileRequest {
    let mut components = vec![part(
        SOURCE,
        "dc_voltage_source",
        json!({"voltageVolts": 24.0, "internalResistanceOhms": 0.0}),
    )];
    let mut shapes = vec![geometry(SOURCE, &[("pin1", 1), ("pin2", 0)])];
    let mut designators = Vec::new();
    for (index, kind) in RELAYS.into_iter().enumerate() {
        let relay = id(index + 2);
        let node = 10 * (i32::try_from(index).unwrap() + 1);
        components.push(part(&relay, kind, defaults(kind)));
        let contacts = if kind == NOT_A_DRIVER {
            ["star1", "star2", "delta1", "delta2"]
        } else {
            ["no1", "no2", "nc1", "nc2"]
        };
        let mut pins = vec![("a1", 1), ("a2", 0)];
        pins.extend(
            contacts
                .into_iter()
                .enumerate()
                .map(|(offset, pin)| (pin, node + i32::try_from(offset).unwrap())),
        );
        if kind.starts_with("relay_control_") {
            pins.push(("b1", 1));
        }
        shapes.push(geometry(&relay, &pins));
        if kind == NOT_A_DRIVER {
            continue;
        }
        let contact = id(index + 102);
        let mut driven = part(
            &contact,
            "driven_contact_no",
            json!({"closedContactResistanceOhms": 0.01}),
        );
        driven["driverCoilId"] = json!(relay);
        components.push(driven);
        shapes.push(geometry(
            &contact,
            &[("common", 1), ("normally_open", node + 5)],
        ));
        designators.push(json!({"componentId": relay, "designator": format!("K{}", index + 1)}));
    }
    serde_json::from_value(json!({
        "documentRevision": "rev-1",
        "schematic": {
            "schemaVersion": 4,
            "components": components,
            "wires": [], "junctions": [], "rails": [], "referenceMarkers": [],
            "documentation": {
                "designators": designators, "wireNumbers": [], "terminals": [], "notes": [],
                "titleBlock": {"title": "", "drawingNumber": "", "revision": "", "author": "",
                    "company": "", "date": ""},
                "sheets": [],
            },
        },
        "geometry": {"components": shapes},
    }))
    .expect("Stage 20 compile request")
}

/// The JSON state kind reported for a part, and whether its (first) output is closed.
fn relay_state(snapshot: &ResultSnapshot, component: &str) -> (String, bool) {
    snapshot
        .states
        .iter()
        .map(|state| serde_json::to_value(state).unwrap())
        .find(|state| state["componentId"] == component)
        .map(|state| {
            let on = state["outputOn"].as_bool().or(state["starOn"].as_bool());
            (state["kind"].as_str().unwrap().to_owned(), on.unwrap())
        })
        .unwrap_or_else(|| panic!("no state for {component}"))
}

fn contact_picked(snapshot: &ResultSnapshot, component: &str) -> bool {
    snapshot
        .states
        .iter()
        .find_map(|state| match state {
            DeviceState::Relay {
                component_id,
                state,
                ..
            } if component_id.as_str() == component => Some(*state == RelayContactState::Picked),
            _ => None,
        })
        .unwrap_or_else(|| panic!("no contact state for {component}"))
}

#[test]
fn every_time_relay_state_passes_through_the_bridge() {
    let mut run = Run::start_every_step(circuit());
    // Past every default delay and pulse of 0.1 s.
    run.advance(150);
    let kinds = [
        "relayOnDelay",
        "relayOffDelay",
        "relayPulseOn",
        "relayPulseOff",
        "relayOnOffDelay",
        "relayFlasher",
        "relayStarDelta",
        "relayControlOffDelay",
        "relayControlPulse",
    ];
    // The supply and B1 stay on. At step 150 the 0.1 s delays and pulses are over,
    // the flasher is still in its first phase and the star-delta relay is in delta.
    for (step, expected) in [
        (1, [false, true, true, false, false, true, true, true, true]),
        (
            150,
            [true, true, false, false, true, true, false, true, false],
        ),
    ] {
        let frame = &run.frame_at(step).0;
        for (index, kind) in kinds.into_iter().enumerate() {
            let (actual, on) = relay_state(frame, &id(index + 2));
            assert_eq!(
                (actual.as_str(), on),
                (kind, expected[index]),
                "step {step}"
            );
            if RELAYS[index] != NOT_A_DRIVER {
                assert_eq!(
                    contact_picked(frame, &id(index + 102)),
                    on,
                    "{kind} contact at step {step}"
                );
            }
        }
        let star_delta = frame
            .states
            .iter()
            .find_map(|state| match state {
                DeviceState::RelayStarDelta {
                    star_on, delta_on, ..
                } => Some((*star_on, *delta_on)),
                _ => None,
            })
            .expect("a star-delta state");
        assert_eq!(star_delta, (step == 1, step == 150), "step {step}");
    }
}

#[test]
fn time_relay_projects_save_reopen_and_restart_from_drawn_inputs() {
    let request = circuit();
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("stage20.ocircuit");
    write_project_file(&path, &request.schematic).unwrap();

    // Only drawn inputs are stored, in the schema version old projects use.
    let file: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    assert_eq!(file, serde_json::to_value(&request.schematic).unwrap());
    assert_eq!(file["schemaVersion"], 4);

    let reopened = read_project_file(&path).unwrap();
    assert_eq!(reopened, request.schematic);
    let first = Run::start_every_step(request.clone());
    let restarted = Run::start_every_step(CompileRequest {
        schematic: reopened,
        ..request
    });
    assert_eq!(restarted.initial_snapshot.metadata.simulation_step, 0);
    assert_eq!(
        restarted.initial_snapshot.states,
        first.initial_snapshot.states
    );
}

#[test]
fn a_relay_that_drives_a_contact_needs_its_designator_to_be_saved() {
    let mut schematic = circuit().schematic;
    schematic.documentation.designators.clear();
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("undesignated.ocircuit");
    assert!(write_project_file(&path, &schematic).is_err());
    assert!(!path.exists());
}

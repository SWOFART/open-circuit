//! The change-over switch (Umschalter) and the change-over push button (Wechsler-Taster): a
//! source, the part, and a 1 kohm load on `throw1` and a 2 kohm load on `throw2`. Known answers:
//! the current of the throw that `com` is joined to is 10 V / (load + 0.11 ohm) and the other
//! throw carries none, in every position and at every moment, so the two never conduct together.

use open_circuit_engine::{
    AdvanceRequest, CompileRequest, CompileResult, DeviceState, Engine, OperatorPosition,
    ResultLayout, ResultSnapshot, SetOperatorStateRequest, SetOperatorStateResult, StableId,
};
use serde_json::{Value, json};

const SOURCE: &str = "00000000-0000-4000-8000-000000001510";
const PART: &str = "00000000-0000-4000-8000-000000001511";
const LOAD_1: &str = "00000000-0000-4000-8000-000000001512";
const LOAD_2: &str = "00000000-0000-4000-8000-000000001513";

fn pin(id: &str, x: i32, y: i32) -> Value {
    json!({"pinId": id, "position": {"x":x,"y":y}})
}

fn request(type_id: &str, initial_position: Option<u8>) -> CompileRequest {
    let mut schematic: Value = serde_json::from_str(include_str!(
        "../../../tests/golden/stage-1-divider.schematic.json"
    ))
    .unwrap();
    let mut parameters = json!({"closedResistanceOhms": 0.01});
    if let Some(position) = initial_position {
        parameters["initialPosition"] = json!(position);
    }
    schematic["components"] = json!([
        {"id":SOURCE,"typeId":"dc_voltage_source","rotationDeg":0,"position":{"x":0,"y":2},
         "parameters":{"voltageVolts":10,"internalResistanceOhms":0.1}},
        {"id":PART,"typeId":type_id,"rotationDeg":0,"position":{"x":2,"y":0},"parameters":parameters},
        {"id":LOAD_1,"typeId":"resistor","rotationDeg":0,"position":{"x":3,"y":-1},
         "parameters":{"resistanceOhms":1000}},
        {"id":LOAD_2,"typeId":"resistor","rotationDeg":0,"position":{"x":3,"y":1},
         "parameters":{"resistanceOhms":2000}},
    ]);
    schematic["wires"] = json!([]);
    schematic["referenceMarkers"] = json!([]);
    serde_json::from_value(json!({
        "schematic": schematic,
        "geometry": {"components": [
            {"componentId":SOURCE,"pins":[pin("pin1",0,0),pin("pin2",0,4)]},
            {"componentId":PART,"pins":[pin("com",0,0),pin("throw1",4,-1),pin("throw2",4,1)]},
            {"componentId":LOAD_1,"pins":[pin("pin1",4,-1),pin("pin2",0,4)]},
            {"componentId":LOAD_2,"pins":[pin("pin1",4,1),pin("pin2",0,4)]},
        ]},
        "documentRevision": "operator-0"
    }))
    .unwrap()
}

struct Run {
    engine: Engine,
    run_id: StableId,
    layout: ResultLayout,
    snapshot: ResultSnapshot,
    revision: u32,
}

impl Run {
    fn new(type_id: &str, initial_position: Option<u8>) -> Self {
        let mut engine = Engine::default();
        let CompileResult::Success {
            run_id,
            layout,
            initial_snapshot,
            ..
        } = engine.compile(request(type_id, initial_position))
        else {
            panic!("compile failed");
        };
        Self {
            engine,
            run_id,
            layout,
            snapshot: initial_snapshot,
            revision: 0,
        }
    }

    fn operate(&mut self, position: OperatorPosition) -> Result<(), ()> {
        let result = self.engine.set_operator_state(SetOperatorStateRequest {
            run_id: self.run_id.clone(),
            component_id: StableId::parse(PART).unwrap(),
            position,
            expected_document_revision: format!("operator-{}", self.revision),
            document_revision: format!("operator-{}", self.revision + 1),
        });
        match result {
            SetOperatorStateResult::Success { snapshot, .. } => {
                self.revision += 1;
                self.snapshot = snapshot;
                Ok(())
            }
            SetOperatorStateResult::Failure { .. } => Err(()),
        }
    }

    fn advance(&mut self, steps: u32) {
        self.snapshot = self
            .engine
            .advance(AdvanceRequest {
                run_id: self.run_id.clone(),
                step_count: steps,
            })
            .unwrap();
    }

    fn throw_currents(&self) -> (f64, f64) {
        let value = |key: &str| {
            let slot = self
                .layout
                .slots
                .iter()
                .find(|slot| slot.key == format!("{PART}/{key}"))
                .unwrap_or_else(|| panic!("no slot {key}"));
            self.snapshot.values[slot.offset as usize]
        };
        (value("throw1CurrentAmps"), value("throw2CurrentAmps"))
    }
}

const THROW_1: f64 = 10.0 / 1000.11;
const THROW_2: f64 = 10.0 / 2000.11;

fn assert_current(actual: f64, expected: f64) {
    assert!((actual - expected).abs() < 1e-9, "{actual} vs {expected}");
}

#[test]
fn the_change_over_switch_joins_com_to_the_throw_it_is_on_and_stays_there() {
    let mut run = Run::new("switch_changeover", None);
    // It starts on throw 1 (left).
    let (one, two) = run.throw_currents();
    assert_current(one, THROW_1);
    assert_eq!(two, 0.0);

    run.advance(5);
    run.operate(OperatorPosition::Right).unwrap();
    let (one, two) = run.throw_currents();
    assert_eq!(one, 0.0);
    assert_current(two, THROW_2);
    assert!(matches!(
        run.snapshot.states.as_slice(),
        [DeviceState::SelectorSwitch {
            last_transition_time_seconds: Some(0.005),
            ..
        }]
    ));

    // It stays where it was put: nothing springs back.
    run.advance(20);
    assert_current(run.throw_currents().1, THROW_2);

    run.operate(OperatorPosition::Left).unwrap();
    assert_current(run.throw_currents().0, THROW_1);
    assert_eq!(run.throw_currents().1, 0.0);
}

#[test]
fn the_change_over_switch_has_two_positions_and_may_start_on_the_right() {
    let mut run = Run::new("switch_changeover", Some(1));
    assert_eq!(run.throw_currents().0, 0.0);
    assert_current(run.throw_currents().1, THROW_2);
    // A selector's neutral position and a push button's press are not positions of this part.
    assert!(run.operate(OperatorPosition::Center).is_err());
    assert!(run.operate(OperatorPosition::Pressed).is_err());
    assert_current(run.throw_currents().1, THROW_2);
}

#[test]
fn the_change_over_push_button_joins_the_normally_open_throw_only_while_pressed() {
    let mut run = Run::new("push_button_changeover", None);
    // Released: the normally closed throw (throw 2) conducts.
    assert_eq!(run.throw_currents().0, 0.0);
    assert_current(run.throw_currents().1, THROW_2);

    run.advance(5);
    run.operate(OperatorPosition::Pressed).unwrap();
    // Pressed: the normally open throw (throw 1) conducts and the other one does not.
    assert_current(run.throw_currents().0, THROW_1);
    assert_eq!(run.throw_currents().1, 0.0);
    run.advance(20);
    assert_current(run.throw_currents().0, THROW_1);
    assert_eq!(run.throw_currents().1, 0.0);

    // The spring returns it when the press ends.
    run.operate(OperatorPosition::Released).unwrap();
    assert_eq!(run.throw_currents().0, 0.0);
    assert_current(run.throw_currents().1, THROW_2);
    assert!(run.operate(OperatorPosition::Left).is_err());
}

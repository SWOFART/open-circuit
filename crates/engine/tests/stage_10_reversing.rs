//! The owner's reversing starter (two contactor coils interlocked through normally closed
//! contacts, a separate coil each, two push-button stations, a motor on the power contacts).
//! Pressing a Start button used to stop the run with `InconsistentState`: the other coil carried
//! the leakage of its open seal-in contact, and the interlock contact that opened cut that current
//! without any path, because only the normally open linked contacts had an open resistance.

use open_circuit_engine::{
    AdvanceRequest, CompileRequest, CompileResult, Engine, OperatorPosition, ResultLayout,
    ResultSnapshot, SetOperatorStateRequest, SetOperatorStateResult, StableId,
};

const START_FORWARD: &str = "8e59110b-927b-40bc-a519-24fa01eb4075";
const STOP_FORWARD: &str = "21062168-5bba-4d57-84bf-cb57e140544f";
const START_REVERSE: &str = "51253a98-86d0-4898-839b-8cde0a43c5ad";
const MOTOR: &str = "ae625f1b-aa02-496f-8d16-156632d29597";

struct Run {
    engine: Engine,
    layout: ResultLayout,
    snapshot: ResultSnapshot,
    revision: u32,
}

impl Run {
    fn new() -> Self {
        let request: CompileRequest = serde_json::from_str(include_str!(
            "../../../tests/golden/stage-10-reversing-starter.request.json"
        ))
        .unwrap();
        let mut engine = Engine::default();
        let CompileResult::Success {
            layout,
            initial_snapshot,
            ..
        } = engine.compile(request)
        else {
            panic!("the reversing starter does not compile");
        };
        Self {
            engine,
            layout,
            snapshot: initial_snapshot,
            revision: 1,
        }
    }

    fn operate(&mut self, part: &str, position: OperatorPosition) {
        self.revision += 1;
        let result = self.engine.set_operator_state(SetOperatorStateRequest {
            run_id: self.snapshot.metadata.run_id.clone(),
            expected_document_revision: self.snapshot.metadata.document_revision.clone(),
            document_revision: format!("rev-{}", self.revision),
            component_id: StableId::parse(part).unwrap(),
            position,
        });
        let SetOperatorStateResult::Success { snapshot, .. } = result else {
            panic!("operating {part}: {result:?}");
        };
        self.snapshot = snapshot;
    }

    fn advance(&mut self, steps: u32) {
        for _ in 0..steps {
            let step = self.snapshot.metadata.simulation_step;
            self.snapshot = self
                .engine
                .advance(AdvanceRequest {
                    run_id: self.snapshot.metadata.run_id.clone(),
                    step_count: 1,
                })
                .unwrap_or_else(|errors| panic!("the run stopped after step {step}: {errors:?}"));
        }
    }

    fn motor_speed(&self) -> f64 {
        let key = format!("{MOTOR}/angular_velocity");
        let slot = self
            .layout
            .slots
            .iter()
            .find(|slot| slot.key == key)
            .expect("the motor has a speed slot");
        self.snapshot.values[slot.offset as usize]
    }
}

#[test]
fn pressing_either_start_button_does_not_stop_the_run() {
    let mut run = Run::new();
    run.advance(20);
    assert!(run.motor_speed().abs() < 0.1, "an idle motor stands still");

    // Forward: the interlock contact of the other coil opens while that coil carries leakage.
    run.operate(START_FORWARD, OperatorPosition::Pressed);
    run.advance(120);
    run.operate(START_FORWARD, OperatorPosition::Released);
    run.advance(200);
    let forward = run.motor_speed();
    assert!(forward > 10.0, "the motor runs forward: {forward}");

    // Stop breaks the seal-in; the motor coasts down, slowly but without a stop of the run.
    run.operate(STOP_FORWARD, OperatorPosition::Pressed);
    run.advance(120);
    run.operate(STOP_FORWARD, OperatorPosition::Released);
    run.advance(100);
    assert!(run.motor_speed() < forward, "the motor slows after Stop");

    // Reverse: the other interlock contact opens in turn.
    run.operate(START_REVERSE, OperatorPosition::Pressed);
    run.advance(120);
    run.operate(START_REVERSE, OperatorPosition::Released);
    run.advance(200);
}

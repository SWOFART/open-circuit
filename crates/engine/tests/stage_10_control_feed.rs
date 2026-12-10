//! The owner's two-motor reversing starter with a normally closed push button (S8) in the L1 feed
//! of the control circuit (issue 445). Pressing S8 de-energizes the control circuit while the
//! power lines stay energized. With the three switches of the first motor open the solve of the
//! second motor stopped the run with `NonConvergence`: the unknowns had settled, but a node's
//! current residual (1.15 fA) was above the tolerance of 1 fA, a hair below what double precision
//! can resolve on a node tied to a winding of 1 ohm.

use open_circuit_engine::{
    AdvanceRequest, CompileRequest, CompileResult, Engine, OperatorPosition, ResultSnapshot,
    SetOperatorStateRequest, SetOperatorStateResult, StableId,
};

const S8: &str = "5ab96297";
const SWITCHES: [&str; 3] = ["c730030a", "7a173685", "79ecc0e3"];

struct Run {
    engine: Engine,
    snapshot: ResultSnapshot,
    revision: u32,
    ids: Vec<String>,
}

impl Run {
    fn new() -> Self {
        let text = include_str!("../../../tests/golden/owner-reversing-s8.request.json");
        let request: CompileRequest = serde_json::from_str(text).unwrap();
        let ids =
            serde_json::from_str::<serde_json::Value>(text).unwrap()["schematic"]["components"]
                .as_array()
                .unwrap()
                .iter()
                .map(|component| component["id"].as_str().unwrap().to_owned())
                .collect();
        let mut engine = Engine::default();
        let CompileResult::Success {
            initial_snapshot, ..
        } = engine.compile(request)
        else {
            panic!("the owner's starter does not compile");
        };
        Self {
            engine,
            snapshot: initial_snapshot,
            revision: 1,
            ids,
        }
    }

    fn id(&self, prefix: &str) -> String {
        self.ids
            .iter()
            .find(|id| id.starts_with(prefix))
            .unwrap_or_else(|| panic!("no component {prefix}"))
            .clone()
    }

    fn operate(&mut self, prefix: &str, position: OperatorPosition) {
        self.revision += 1;
        let result = self.engine.set_operator_state(SetOperatorStateRequest {
            run_id: self.snapshot.metadata.run_id.clone(),
            expected_document_revision: self.snapshot.metadata.document_revision.clone(),
            document_revision: format!("rev-{}", self.revision),
            component_id: StableId::parse(self.id(prefix)).unwrap(),
            position,
        });
        let SetOperatorStateResult::Success { snapshot, .. } = result else {
            panic!("operating {prefix}: {result:?}");
        };
        self.snapshot = snapshot;
    }

    fn advance(&mut self, steps: u32, what: &str) {
        self.snapshot = self
            .engine
            .advance(AdvanceRequest {
                run_id: self.snapshot.metadata.run_id.clone(),
                step_count: steps,
            })
            .unwrap_or_else(|diagnostics| {
                panic!(
                    "{what}: the run stopped at step {}: {:?}",
                    self.snapshot.metadata.simulation_step,
                    diagnostics.iter().map(|d| d.code).collect::<Vec<_>>()
                )
            });
    }
}

#[test]
fn the_control_feed_button_does_not_stop_the_run_with_the_first_motor_switches_open() {
    let mut run = Run::new();
    run.advance(40, "idle");

    run.operate(S8, OperatorPosition::Pressed);
    run.advance(80, "S8 held");
    run.operate(S8, OperatorPosition::Released);
    run.advance(40, "S8 released");
}

#[test]
fn the_control_feed_button_does_not_stop_the_run_with_one_switch_of_the_first_motor_closed() {
    for switch in SWITCHES {
        let mut run = Run::new();
        run.operate(switch, OperatorPosition::Closed);
        run.advance(40, "one switch closed");
        run.operate(S8, OperatorPosition::Pressed);
        run.advance(80, "S8 held");
        run.operate(S8, OperatorPosition::Released);
        run.advance(40, "S8 released");
    }
}

#[test]
fn the_control_feed_button_does_not_stop_the_run_with_both_motors_powered() {
    let mut run = Run::new();
    for switch in SWITCHES {
        run.operate(switch, OperatorPosition::Closed);
    }
    run.operate("8e59110b", OperatorPosition::Pressed);
    run.advance(40, "start forward held");
    run.operate("8e59110b", OperatorPosition::Released);
    run.advance(80, "forward running");
    run.operate(S8, OperatorPosition::Pressed);
    run.advance(80, "S8 held");
    run.operate(S8, OperatorPosition::Released);
    run.advance(40, "S8 released");
}

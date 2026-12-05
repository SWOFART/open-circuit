//! The numbers and the picture of a starter agree (issue #412). On the owner's reversing starter,
//! driven by Start, Stop and Start of the other direction, after every step:
//!
//! - the state record of every linked contact equals the resistance the solve used: a contact
//!   reported closed is its closed resistance (0.1 ohm), one reported open is its 100 kohm leak,
//!   so a contact drawn open never carries load current and one drawn closed does (the result of
//!   a contact is computed from the same resistance that its stamp uses, so this catches a
//!   state record or a result that disagrees with the stamp);
//! - a net that reaches a source only through open contacts is not energized: the wires at the
//!   terminals of the motor are dark while the contacts in front of it are open and lit while
//!   they are closed.

use open_circuit_engine::netlist::derive_netlist;
use open_circuit_engine::{
    AdvanceRequest, CompileRequest, CompileResult, DeviceState, Engine, OperatorPosition, PinId,
    RelayContactState, ResultLayout, ResultSnapshot, SetOperatorStateRequest,
    SetOperatorStateResult, StableId,
};
use std::collections::HashMap;

const START_FORWARD: &str = "8e59110b-927b-40bc-a519-24fa01eb4075";
const STOP_FORWARD: &str = "21062168-5bba-4d57-84bf-cb57e140544f";
const START_REVERSE: &str = "51253a98-86d0-4898-839b-8cde0a43c5ad";
const MOTOR: &str = "ae625f1b-aa02-496f-8d16-156632d29597";
/// A wire is energized above this potential (docs/contracts/wire-energized.md section 4).
const ENERGIZED_VOLTS: f64 = 0.5;

struct Run {
    engine: Engine,
    layout: ResultLayout,
    snapshot: ResultSnapshot,
    revision: u32,
    /// (contact id, normally closed)
    contacts: Vec<(String, bool)>,
    /// The wires that touch the three terminals of the motor.
    motor_wires: Vec<String>,
    problems: Vec<String>,
    /// How many samples of closed and of open contacts were checked, so that a renamed slot
    /// cannot turn the check into a no-op.
    checked_closed: u32,
    checked_open: u32,
}

impl Run {
    fn new() -> Self {
        let request: CompileRequest = serde_json::from_str(include_str!(
            "../../../tests/golden/stage-10-reversing-starter.request.json"
        ))
        .unwrap();
        let contacts: Vec<(String, bool)> = request
            .schematic
            .components
            .iter()
            .filter_map(|component| {
                let value = serde_json::to_value(component).unwrap();
                let nc = match value["typeId"].as_str()? {
                    "driven_contact_no" => false,
                    "driven_contact_nc" => true,
                    _ => return None,
                };
                Some((component.id().as_str().to_owned(), nc))
            })
            .collect();
        let netlist = derive_netlist(&request.schematic, &request.geometry).unwrap();
        let motor_wires = netlist
            .nodes
            .iter()
            .filter(|node| {
                node.pins.iter().any(|pin| {
                    pin.component_id.as_str() == MOTOR
                        && matches!(pin.pin_id, PinId::T1 | PinId::T2 | PinId::T3)
                })
            })
            .flat_map(|node| node.wire_ids.iter().map(|id| id.as_str().to_owned()))
            .collect::<Vec<_>>();
        assert!(
            !motor_wires.is_empty(),
            "the motor has wires at its terminals"
        );
        assert!(!contacts.is_empty(), "the starter has linked contacts");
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
            contacts,
            motor_wires,
            problems: Vec::new(),
            checked_closed: 0,
            checked_open: 0,
        }
    }

    fn value(&self, key: &str) -> Option<f64> {
        self.layout
            .slots
            .iter()
            .find(|slot| slot.key == key)
            .map(|slot| self.snapshot.values[slot.offset as usize])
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
        self.check_contacts();
    }

    fn advance(&mut self, steps: u32) {
        for _ in 0..steps {
            self.snapshot = self
                .engine
                .advance(AdvanceRequest {
                    run_id: self.snapshot.metadata.run_id.clone(),
                    step_count: 1,
                })
                .unwrap();
            self.check_contacts();
        }
    }

    fn check_contacts(&mut self) {
        let step = self.snapshot.metadata.simulation_step;
        let states: HashMap<String, RelayContactState> = self
            .snapshot
            .states
            .iter()
            .filter_map(|state| match state {
                DeviceState::Relay {
                    component_id,
                    state,
                    ..
                } => Some((component_id.as_str().to_owned(), *state)),
                _ => None,
            })
            .collect();
        for (id, nc) in self.contacts.clone() {
            let Some(state) = states.get(&id) else {
                self.problems
                    .push(format!("step {step}: {id} has no state record"));
                continue;
            };
            let pole = if nc {
                "normally_closed"
            } else {
                "normally_open"
            };
            let (Some(volts), Some(amps)) = (
                self.value(&format!("{id}/{pole}/voltage")),
                self.value(&format!("{id}/{pole}/current")),
            ) else {
                continue;
            };
            let (volts, amps) = (volts.abs(), amps.abs());
            if amps <= 1e-6 && volts <= 0.05 {
                continue;
            }
            let ohms = volts / amps.max(1e-12);
            let closed = (*state == RelayContactState::Picked) != nc;
            if closed {
                self.checked_closed += 1;
            } else {
                self.checked_open += 1;
            }
            if closed && ohms > 1.0 {
                self.problems.push(format!(
                    "step {step}: {id} is reported closed but V/I = {ohms:.2} ohm"
                ));
            }
            if !closed && ohms < 5.0e4 {
                self.problems.push(format!(
                    "step {step}: {id} is reported open but V/I = {ohms:.2} ohm"
                ));
            }
        }
    }

    fn motor_wire_volts(&self) -> f64 {
        self.motor_wires
            .iter()
            .filter_map(|id| self.value(&format!("{id}/potential")))
            .fold(0.0, f64::max)
    }
}

#[test]
fn the_state_of_every_contact_matches_its_resistance_and_open_nets_stay_dark() {
    let mut run = Run::new();
    run.advance(20);
    // Everything open: the motor side of the contactors reaches the source only through open
    // contacts.
    assert!(run.motor_wire_volts() < ENERGIZED_VOLTS);

    run.operate(START_FORWARD, OperatorPosition::Pressed);
    run.advance(150);
    run.operate(START_FORWARD, OperatorPosition::Released);
    run.advance(300);
    // Running forward: the contacts are closed and the motor wires are lit.
    assert!(run.motor_wire_volts() > ENERGIZED_VOLTS);

    run.operate(STOP_FORWARD, OperatorPosition::Pressed);
    run.advance(150);
    run.operate(STOP_FORWARD, OperatorPosition::Released);
    run.advance(300);
    // Stopped: the contacts dropped out, the motor wires are dark again.
    assert!(
        run.motor_wire_volts() < ENERGIZED_VOLTS,
        "the motor wires are still energized: {} V",
        run.motor_wire_volts()
    );

    run.operate(START_REVERSE, OperatorPosition::Pressed);
    run.advance(150);
    run.operate(START_REVERSE, OperatorPosition::Released);
    run.advance(300);
    assert!(run.motor_wire_volts() > ENERGIZED_VOLTS);

    assert!(
        run.checked_closed > 100 && run.checked_open > 100,
        "the check ran on {} closed and {} open samples",
        run.checked_closed,
        run.checked_open
    );
    assert!(
        run.problems.is_empty(),
        "{} mismatches, the first: {:?}",
        run.problems.len(),
        &run.problems[..run.problems.len().min(5)]
    );
}

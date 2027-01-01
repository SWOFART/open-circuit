//! Issue 517: how much computing one second of circuit time costs with two three-phase motors.
//! Run with `cargo test --release -p open-circuit-engine --test motor_speed -- --ignored --nocapture`.

use OperatorPosition::{Closed, Pressed, Released};
use open_circuit_engine::{
    AdvanceRequest, CompileRequest, CompileResult, Engine, OperatorPosition, ResultQuantity,
    SetOperatorStateRequest, SetOperatorStateResult, StableId,
};
use std::time::Instant;

// The same allocator as the application.
#[global_allocator]
static ALLOCATOR: mimalloc::MiMalloc = mimalloc::MiMalloc;

#[test]
#[ignore = "a timing measurement, meaningful only in a release build"]
fn two_motors_run_in_real_time() {
    let text = include_str!("../../../tests/golden/owner-reversing-s8.request.json");
    let request: CompileRequest = serde_json::from_str(text).unwrap();
    let ids: Vec<String> = request
        .schematic
        .components
        .iter()
        .map(|component| component.id().to_string())
        .collect();
    let mut engine = Engine::default();
    let CompileResult::Success {
        layout,
        initial_snapshot,
        ..
    } = engine.compile(request)
    else {
        panic!("the circuit does not compile");
    };
    let mut snapshot = initial_snapshot;
    let script: &[(&str, OperatorPosition, u32)] = &[
        ("c730030a", Closed, 20),
        ("7a173685", Closed, 20),
        ("79ecc0e3", Closed, 20),
        ("8e59110b", Pressed, 100),
        ("8e59110b", Released, 100),
        ("51253a98", Pressed, 100),
        ("51253a98", Released, 100),
        ("51253a98", Released, 1000),
    ];
    for (index, (prefix, position, steps)) in script.iter().enumerate() {
        let id = ids.iter().find(|id| id.starts_with(prefix)).unwrap();
        let result = engine.set_operator_state(SetOperatorStateRequest {
            run_id: snapshot.metadata.run_id.clone(),
            expected_document_revision: snapshot.metadata.document_revision.clone(),
            document_revision: format!("rev-{}", index + 2),
            component_id: StableId::parse(id).unwrap(),
            position: *position,
        });
        let SetOperatorStateResult::Success { snapshot: next, .. } = result else {
            panic!("action {index} was refused: {result:?}");
        };
        let mut run_id = next.metadata.run_id.clone();
        let started = Instant::now();
        // One public step per call, as the application's simulation thread does.
        for _ in 0..*steps {
            snapshot = engine
                .advance(AdvanceRequest {
                    run_id,
                    step_count: 1,
                })
                .expect("the run continues");
            run_id = snapshot.metadata.run_id.clone();
        }
        let ratio = started.elapsed().as_secs_f64() / (f64::from(*steps) / 1000.0);
        println!("action {index}: {steps} steps, {ratio:.2} s of computing per second");
        // The last action is the long run with both motors turning. The target is 1.0 (issue 517);
        // the limit leaves room for a busy desktop and still catches the 2.2 of before.
        if index + 1 == script.len() {
            assert!(ratio <= 1.25, "too far from real time: {ratio:.2}");
        }
    }
    // The time above means little unless both motors really turned while it was measured.
    let speeds: Vec<f64> = layout
        .slots
        .iter()
        .filter(|slot| slot.quantity == ResultQuantity::AngularVelocity)
        .map(|slot| snapshot.values[slot.offset as usize])
        .collect();
    println!("motor speeds, rad/s: {speeds:?}");
    assert!(
        speeds.len() == 2 && speeds.iter().all(|speed| speed.abs() > 50.0),
        "both motors must be turning: {speeds:?}"
    );
}

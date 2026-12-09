//! How long an operator click takes on the simulation thread while the owner's reversing starter
//! runs in real time (issue #411): the round trip of `set_operator_state` while the stream runs
//! with both motors turning, and how fast the model advances against the clock.
//!
//! The budget is generous on purpose (a debug build on a loaded CI runner is many times slower
//! than a release build): it guards against the failures of the report, a click that waits for a
//! batch of steps and a queue that replays clicks for seconds, not against a few milliseconds.
//! The measured numbers are printed (`cargo test --release -p open-circuit-app --test
//! operator_latency -- --nocapture`).

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Sender};
use std::thread;
use std::time::{Duration, Instant};

use open_circuit_app_lib::frame::decode_frame;
use open_circuit_app_lib::simulation::{
    FrameSink, SimulationConfig, SimulationService, SinkClosed,
};
use open_circuit_engine::{
    CompileRequest, CompileResult, OperatorPosition, SetOperatorStateRequest,
    SetOperatorStateResult, StableId,
};

const REVERSING: &str =
    include_str!("../../../tests/golden/stage-10-reversing-starter.request.json");
const SWITCHES: [&str; 3] = [
    "c730030a-c9c0-4a24-a2d6-2af765a11bdd",
    "143e0ad9-166a-4748-8d32-22bbcf469112",
    "79ecc0e3-50b2-4c85-ba60-213461ba30ca",
];
const START_FORWARD: &str = "8e59110b-927b-40bc-a519-24fa01eb4075";

/// The longest a click, or the compile that an edit of the drawing starts, may take, for any
/// build on any runner (a person notices half a second).
const LATENCY_BUDGET: Duration = Duration::from_millis(500);

struct ChannelSink(Sender<Vec<u8>>);

impl FrameSink for ChannelSink {
    fn send(&mut self, frame: Vec<u8>) -> Result<(), SinkClosed> {
        self.0.send(frame).map_err(|_| SinkClosed)
    }
}

#[test]
fn an_operator_click_is_answered_within_the_budget_while_the_starter_runs() {
    let service = SimulationService::spawn(SimulationConfig::default());
    let request: CompileRequest = serde_json::from_str(REVERSING).expect("the fixture decodes");
    // An edit of the drawing that touches a coil recompiles the whole run: the time that costs.
    let compile_started = Instant::now();
    let CompileResult::Success {
        run_id,
        initial_snapshot,
        ..
    } = service.compile(request).expect("the thread answers")
    else {
        panic!("the reversing starter must compile");
    };
    let compile_took = compile_started.elapsed();

    let (sender, frames) = mpsc::channel();
    service
        .start(run_id.clone(), Box::new(ChannelSink(sender)))
        .expect("the thread answers")
        .expect("the run is active");

    let revision = AtomicU64::new(1);
    // The document revision is owned by the thread that clicks, and moves only with the answers
    // of its own requests: a frame carries the current revision but never changes it, so the
    // thread that acknowledges frames must not write it (an older frame would overwrite a newer
    // answer and the next click would be refused as stale).
    let current_revision = std::cell::RefCell::new(initial_snapshot.metadata.document_revision);
    let latest_step = AtomicU64::new(0);
    let frame_count = AtomicU64::new(0);
    let done = AtomicBool::new(false);

    let mut latencies = Vec::<Duration>::new();
    let started = Instant::now();

    thread::scope(|scope| {
        // The interface acknowledges every frame and counts them.
        let (service, latest_step, frame_count, done) =
            (&service, &latest_step, &frame_count, &done);
        scope.spawn(move || {
            while !done.load(Ordering::Relaxed) {
                let Ok(bytes) = frames.recv_timeout(Duration::from_millis(50)) else {
                    continue;
                };
                let frame = decode_frame(&bytes).expect("a frame decodes");
                latest_step.store(frame.metadata.simulation_step, Ordering::Relaxed);
                frame_count.fetch_add(1, Ordering::Relaxed);
                let _ = service.acknowledge(frame.metadata.frame_sequence);
            }
        });

        let operate = |part: &str, position: OperatorPosition| -> Duration {
            let next = revision.fetch_add(1, Ordering::Relaxed) + 1;
            let expected = current_revision.borrow().clone();
            let sent = Instant::now();
            let result = service
                .set_operator_state(SetOperatorStateRequest {
                    run_id: run_id.clone(),
                    expected_document_revision: expected,
                    document_revision: format!("latency-{next}"),
                    component_id: StableId::parse(part).unwrap(),
                    position,
                })
                .expect("the thread answers");
            let took = sent.elapsed();
            match result {
                SetOperatorStateResult::Success { snapshot, .. } => {
                    *current_revision.borrow_mut() = snapshot.metadata.document_revision;
                }
                SetOperatorStateResult::Failure { diagnostics } => {
                    panic!("operating {part}: {diagnostics:?}")
                }
            }
            took
        };

        // Power the first motor and start the second one through its contactor.
        for switch in SWITCHES {
            latencies.push(operate(switch, OperatorPosition::Closed));
        }
        latencies.push(operate(START_FORWARD, OperatorPosition::Pressed));
        thread::sleep(Duration::from_millis(300));
        latencies.push(operate(START_FORWARD, OperatorPosition::Released));
        thread::sleep(Duration::from_millis(700));

        // Both motors turn now: click a switch back and forth, a person's rate and a burst.
        for round in 0..12 {
            let position = if round % 2 == 0 {
                OperatorPosition::Open
            } else {
                OperatorPosition::Closed
            };
            latencies.push(operate(SWITCHES[0], position));
            thread::sleep(Duration::from_millis(if round < 6 { 150 } else { 5 }));
        }
        thread::sleep(Duration::from_millis(500));
        done.store(true, Ordering::Relaxed);
    });

    let wall = started.elapsed().as_secs_f64();
    let model = latest_step.load(Ordering::Relaxed) as f64 * 0.001;
    let frames = frame_count.load(Ordering::Relaxed);
    let mut sorted = latencies.clone();
    sorted.sort();
    let worst = *sorted.last().unwrap();
    let median = sorted[sorted.len() / 2];
    println!(
        "compile {:.1} ms; operator latency over {} clicks: median {:.1} ms, worst {:.1} ms; \
         model time {:.2} s in {:.2} s of the clock ({:.2} of real time); {} frames ({:.0} per s)",
        compile_took.as_secs_f64() * 1e3,
        sorted.len(),
        median.as_secs_f64() * 1e3,
        worst.as_secs_f64() * 1e3,
        model,
        wall,
        model / wall,
        frames,
        frames as f64 / wall,
    );

    assert!(
        worst < LATENCY_BUDGET,
        "a click took {worst:?}, over the budget of {LATENCY_BUDGET:?}"
    );
    assert!(
        compile_took < LATENCY_BUDGET,
        "the compile of an edit took {compile_took:?}, over the budget of {LATENCY_BUDGET:?}"
    );
    assert!(frames > 0, "no frame reached the interface");
    service.stop(None).ok();
}

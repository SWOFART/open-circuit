//! Stateful Engine API for compiling, updating, and advancing circuit simulations.

#[path = "analyses.rs"]
pub mod analyses;

#[path = "probe_engine.rs"]
mod probe_engine;

#[path = "measurements.rs"]
mod measurements;
#[path = "trace.rs"]
mod trace;
#[path = "transient.rs"]
mod transient;

use crate::time_relay::DelayMode;
use std::collections::{BTreeSet, HashMap, HashSet};

use uuid::Uuid;

use crate::{
    AdvanceRequest, CompileRequest, CompileResult, ComponentSpec, DeviceState, Diagnostic,
    DiagnosticCode, DiagnosticReference, DiagnosticSeverity, FaultSpec, FuseState,
    GeometryEnvelope, ParameterId, PinId, RelayContactState, ResultLayout, ResultQuantity,
    ResultSlot, ResultSnapshot, SIMULATION_TIMESTEP_SECONDS, Schematic, SetOperatorStateRequest,
    SetOperatorStateResult, SetParameterRequest, SetParameterResult, StableId, TraceBatch,
    TraceRequest,
    devices::SelectorDevice,
    devices::{
        BreakerDevice, BreakerState, CapacitorDevice, CapacitorMode, ContactorDevice,
        ContactorPoles, ControlCoilDevice, DcVoltageSourceDevice, Device, DeviceResult,
        DrivenContactDevice, FrequencyConverterDevice, FuseDevice, IndicatorDevice, IndicatorRule,
        InductionMotorDevice, InductorDevice, InductorMode, LedDevice, LinkedContacts, LinkedPole,
        MosfetDevice, MotorInterval, MotorParameters, OpAmpDevice, OverloadDevice, OverloadState,
        POWER_CONTACT_OPEN_RESISTANCE_OHMS, PmdcMotorDevice, PmdcMotorMode, RcdDevice, RcdState,
        RelayCoilMode, RelayDevice, ResistorDevice, Terminals, ThreePhaseSourceDevice,
        WattmeterDevice, ZenerDevice, component_diagnostic, motor_history,
    },
    faults::FaultOverlay,
    mna::{MnaSystem, NodeVariables},
    netlist::{ElectricalIsland, Netlist, PinRef, derive_netlist_with_open},
    operator::OperatorState,
    pin_groups::{
        CONTACTOR_AUXILIARIES, DELTA_LOAD_WINDINGS, INDUCTION_WINDINGS, POWER_POLES, PinGroup,
        STAR_LOAD_WINDINGS, TRANSFORMER_WINDINGS,
    },
    slots::component_slot_definitions,
};
use trace::TraceHistory;
use transient::{
    AccumulatedPhase, CapacitorState, CircuitInput, CircuitStates, InductorState, MotorState,
    SolveMode, advance_public_steps, choose_internal_substeps, circuit_states_from_results,
    settle_discrete_events,
};

/// Owns the active compiled run and its latest valid result.
#[derive(Default)]
pub struct Engine {
    compiled: Option<CompiledRun>,
}

struct CompiledRun {
    run_id: StableId,
    /// The document's schematic, as sent. Faults are not part of it.
    schematic: Schematic,
    /// The faults of the compile request, applied for the whole run.
    faults: Vec<FaultSpec>,
    /// The circuit that is solved: the schematic with the faults applied.
    overlay: FaultOverlay,
    /// The positions of the switches and push buttons (Stage 6 contract section 4).
    operator: OperatorState,
    /// The components whose branch is left out: the open faults and every contact that does not
    /// conduct in its position.
    open: HashSet<StableId>,
    /// The netlist of `overlay`, `geometry` and `open`, derived at the first step after any of them
    /// changed. It depends on nothing a step changes (not on states, time or parameters values).
    netlist: Option<std::sync::Arc<Netlist>>,
    geometry: GeometryEnvelope,
    layout: ResultLayout,
    snapshot: ResultSnapshot,
    states: CircuitStates,
    step_start_states: CircuitStates,
    /// The latest explicit breaker setting per device at the newest public step.
    breaker_overrides: HashMap<StableId, BreakerState>,
    /// The latest explicit residual-current-device setting per device at the newest step.
    rcd_overrides: HashMap<StableId, RcdState>,
    internal_substeps: u32,
    trace_history: TraceHistory,
    stopped: Option<Vec<Diagnostic>>,
    probe_graph:
        std::sync::OnceLock<Result<crate::netlist::probe_geometry::ConductorGraph, DiagnosticCode>>,
}

type InitializationOutcome =
    Result<(Vec<DeviceResult>, CircuitStates, Vec<Diagnostic>), Vec<Diagnostic>>;

#[derive(Clone, Copy)]
enum SwitchgearAction {
    Breaker(BreakerState),
    Rcd(RcdState),
    OverloadLatch {
        tripped: bool,
        last_transition_time_seconds: Option<f64>,
    },
}

impl CompiledRun {
    fn switchgear_replay_settings(&self) -> HashMap<StableId, SwitchgearAction> {
        let mut settings: HashMap<_, _> = self
            .breaker_overrides
            .iter()
            .map(|(id, state)| (id.clone(), SwitchgearAction::Breaker(*state)))
            .collect();
        settings.extend(
            self.states
                .breakers
                .iter()
                .filter(|(_, state)| state.tripped)
                .map(|(id, state)| (id.clone(), SwitchgearAction::Breaker(*state))),
        );
        settings.extend(
            self.rcd_overrides
                .iter()
                .map(|(id, state)| (id.clone(), SwitchgearAction::Rcd(*state))),
        );
        settings.extend(
            self.states
                .rcds
                .iter()
                .filter(|(_, state)| state.tripped)
                .map(|(id, state)| (id.clone(), SwitchgearAction::Rcd(*state))),
        );
        let time = self.snapshot.metadata.simulation_time_seconds;
        settings.extend(
            self.states
                .overloads
                .iter()
                .filter(|(_, state)| {
                    state.tripped || state.last_transition_time_seconds == Some(time)
                })
                .map(|(id, state)| {
                    (
                        id.clone(),
                        SwitchgearAction::OverloadLatch {
                            tripped: state.tripped,
                            last_transition_time_seconds: state.last_transition_time_seconds,
                        },
                    )
                }),
        );
        settings
    }
}

/// The fixed resistance of an exposed part to the reference of its island.
pub(crate) const EXPOSED_PART_RESISTANCE_OHMS: f64 = 1.0e9;

#[derive(Clone)]
struct DeviceSpec {
    component_id: StableId,
    driver_coil_id: Option<StableId>,
    /// The contact follows the delta output of a star-delta driver.
    follows_delta: bool,
    terminals: Terminals,
    model: DeviceModel,
}

/// The frame of a three-terminal motor (docs/contracts/three-terminal-induction-motor.md
/// section 3): whether the reference of its island is the earth node.
#[derive(Clone, Copy)]
struct MotorFrame {
    earth_joined: bool,
}

#[derive(Clone, Copy)]
enum DeviceModel {
    Bjt {
        collector_node: usize,
        pnp: bool,
        saturation_current_amps: f64,
        forward_beta: f64,
        reverse_beta: f64,
    },
    Diode {
        saturation_current_amps: f64,
        emission_coefficient: f64,
    },
    Resistor {
        resistance_ohms: f64,
    },
    /// A resistor to the reference of the island; `earth_joined` says whether that reference is
    /// the earth node.
    ExposedPart {
        earth_joined: bool,
    },
    DcVoltageSource {
        voltage_volts: f64,
        internal_resistance_ohms: f64,
    },
    ThreePhaseSource {
        windings: [Terminals; 3],
        winding_voltages: [f64; 3],
        internal_resistance_ohms: f64,
        star: bool,
    },
    Led {
        saturation_current_amps: f64,
        ideality_factor: f64,
        lit_current_amps: f64,
    },
    Zener {
        saturation_current_amps: f64,
        ideality_factor: f64,
        breakdown_volts: f64,
        breakdown_resistance_ohms: f64,
    },
    /// The terminals are the drain and the source; the gate is a node of its own.
    Mosfet {
        gate_node: usize,
        threshold_volts: f64,
        gain: f64,
    },
    /// The terminals are the output and its reference.
    OpAmp {
        plus_node: usize,
        minus_node: usize,
        open_loop_gain: f64,
        limit_volts: f64,
        output_resistance_ohms: f64,
    },
    /// The simplified frequency converter: a DC enable path and, while enabled, three
    /// Thevenin outputs to the neutral.
    FrequencyConverter {
        input_resistance: f64,
        outputs: [Terminals; 3],
        winding_voltages: [f64; 3],
        output_resistance: f64,
        enabled: bool,
    },
    Wattmeter {
        current_terminals: Terminals,
        input_resistance_ohms: f64,
        burden_resistance_ohms: f64,
    },
    Capacitor {
        capacitance_farads: f64,
        initial_voltage_volts: Option<f64>,
    },
    Inductor {
        inductance_henries: f64,
        initial_current_amps: Option<f64>,
    },
    RelaySpdt {
        coil_resistance_ohms: f64,
        coil_inductance_henries: f64,
        closed_contact_resistance_ohms: f64,
        common_node: usize,
        normally_open_node: usize,
        normally_closed_node: usize,
    },
    ControlCoil {
        coil_resistance_ohms: f64,
        coil_inductance_henries: f64,
    },
    DrivenContact {
        resistance: f64,
        poles: [Option<LinkedPole>; 2],
    },
    Fuse {
        intact_resistance_ohms: f64,
    },
    /// A lamp, an indicator or a buzzer: a resistor whose state is read from its endpoint.
    Indicator {
        resistance_ohms: f64,
        rule: IndicatorRule,
    },
    Selector {
        throws: [Terminals; 2],
        selected: Option<usize>,
        resistance: f64,
    },
    TimeRelay {
        coil_resistance: f64,
        contact_resistance: f64,
        poles: Option<[LinkedPole; 2]>,
        /// Two make contacts with their own outputs (star-delta) in place of a
        /// make and a break contact that follow one output.
        independent: bool,
        /// The B1 input of a relay with a control input: B1 to A2 and its resistance.
        control: Option<(Terminals, f64)>,
    },
    Contactor {
        coil_resistance_ohms: f64,
        coil_inductance_henries: f64,
        closed_contact_resistance_ohms: f64,
        poles: ContactorPoles,
    },
    Breaker {
        resistance: f64,
        poles: [LinkedPole; 3],
        initially_closed: bool,
        /// The breaker has a trip class: its thermal dose is a result.
        reports_dose: bool,
    },
    Rcd {
        resistance: f64,
        /// Two or four poles; only the first `pole_count` are real.
        poles: [LinkedPole; 4],
        pole_count: usize,
        initially_closed: bool,
    },
    Overload {
        poles: [LinkedPole; 3],
        auxiliaries: [LinkedPole; 2],
        sense_resistance: f64,
        contact_resistance: f64,
    },
    InductionMotor {
        windings: [Terminals; 3],
        parameters: MotorParameters,
        /// Present for the three-terminal motor, whose `spec.terminals` are its frame pin and the
        /// reference of its island.
        frame: Option<MotorFrame>,
    },
    Windings(crate::devices::WindingNetwork),
    PmdcMotor {
        armature_resistance_ohms: f64,
        armature_inductance_henries: f64,
        motor_constant_newton_meters_per_amp: f64,
        rotor_inertia_kilogram_meters_squared: f64,
        viscous_friction_newton_meter_seconds_per_radian: f64,
        load_torque_newton_meters: f64,
        initial_angular_velocity_radians_per_second: f64,
        initial_armature_current_amps: Option<f64>,
    },
}

impl Engine {
    /// Validate, compile, and solve the operating point at simulation step zero.
    pub fn compile(&mut self, request: CompileRequest) -> CompileResult {
        let faults = request.faults.clone().unwrap_or_default();
        let overlay = match FaultOverlay::new(&request.schematic, Some(&request.geometry), &faults)
        {
            Ok(overlay) => overlay,
            Err(diagnostics) => return CompileResult::Failure { diagnostics },
        };
        let operator = OperatorState::new(&request.schematic);
        let open = operator.effective_open(&overlay.open);
        let (device_results, states, mut diagnostics) =
            match initialize_circuit(&overlay.schematic, &overlay.geometry, &open) {
                Ok(computed) => computed,
                Err(diagnostics) => return CompileResult::Failure { diagnostics },
            };
        let (internal_substeps, limited) =
            choose_internal_substeps(&overlay.schematic, &overlay.geometry, &open);
        if limited {
            diagnostics.push(Diagnostic::warning(
                DiagnosticCode::StepAccuracyLimited,
                Vec::new(),
            ));
            sort_diagnostics(&mut diagnostics);
        }
        let layout = match build_result_layout(&request.schematic) {
            Ok(layout) => layout,
            Err(diagnostics) => return CompileResult::Failure { diagnostics },
        };
        let values = match values_for_layout(&layout, &device_results) {
            Ok(values) => values,
            Err(diagnostics) => return CompileResult::Failure { diagnostics },
        };
        let run_id = new_stable_uuid();
        let snapshot = ResultSnapshot {
            metadata: crate::FrameMetadata {
                run_id: run_id.clone(),
                document_revision: request.document_revision.clone(),
                layout_version: layout.layout_version,
                simulation_step: 0,
                simulation_time_seconds: 0.0,
                frame_sequence: 0,
            },
            values,
            states: snapshot_states(&states, &operator),
        };

        let Some(mut trace_history) = TraceHistory::new(layout.value_count as usize) else {
            return CompileResult::Failure {
                diagnostics: vec![Diagnostic::error(
                    DiagnosticCode::InvalidParameter,
                    Vec::new(),
                )],
            };
        };
        if trace_history
            .append(0, &snapshot.metadata.document_revision, &snapshot.values)
            .is_err()
        {
            return CompileResult::Failure {
                diagnostics: vec![Diagnostic::error(
                    DiagnosticCode::InvalidParameter,
                    Vec::new(),
                )],
            };
        }

        self.compiled = Some(CompiledRun {
            run_id: run_id.clone(),
            schematic: request.schematic,
            faults,
            overlay,
            operator,
            open,
            geometry: request.geometry,
            layout: layout.clone(),
            snapshot: snapshot.clone(),
            step_start_states: states.clone(),
            breaker_overrides: HashMap::new(),
            rcd_overrides: HashMap::new(),
            states,
            internal_substeps,
            trace_history,
            stopped: None,
            netlist: None,
            probe_graph: std::sync::OnceLock::new(),
        });

        CompileResult::Success {
            run_id,
            layout,
            internal_substeps,
            initial_snapshot: snapshot,
            diagnostics,
        }
    }

    /// Atomically update one parameter and recalculate the same compiled run.
    pub fn set_parameter(&mut self, request: SetParameterRequest) -> SetParameterResult {
        let Some(active) = self.compiled.as_ref() else {
            return SetParameterResult::Failure {
                diagnostics: vec![Diagnostic::error(DiagnosticCode::StaleRun, Vec::new())],
            };
        };
        if request.run_id != active.run_id {
            return SetParameterResult::Failure {
                diagnostics: vec![Diagnostic::error(DiagnosticCode::StaleRun, Vec::new())],
            };
        }
        if request.expected_document_revision != active.snapshot.metadata.document_revision
            || request.document_revision == active.snapshot.metadata.document_revision
        {
            return SetParameterResult::Failure {
                diagnostics: vec![component_diagnostic(
                    DiagnosticCode::StaleDocumentRevision,
                    &request.component_id,
                )],
            };
        }
        let Some(frame_sequence) = active.snapshot.metadata.frame_sequence.checked_add(1) else {
            return SetParameterResult::Failure {
                diagnostics: vec![Diagnostic::error(
                    DiagnosticCode::InvalidParameter,
                    vec![DiagnosticReference::Component {
                        component_id: request.component_id,
                    }],
                )],
            };
        };

        let mut candidate = active.schematic.clone();
        if !update_parameter(
            &mut candidate,
            &request.component_id,
            request.parameter_id,
            request.value,
        ) {
            return SetParameterResult::Failure {
                diagnostics: vec![component_diagnostic(
                    DiagnosticCode::InvalidParameter,
                    &request.component_id,
                )],
            };
        }

        // A parameter a fault overrides keeps the fault's value: the overlay is built again
        // from the edited schematic and the same faults, so such an update changes nothing.
        let mut candidate_overlay =
            match FaultOverlay::new(&candidate, Some(&active.geometry), &active.faults) {
                Ok(overlay) => overlay,
                Err(diagnostics) => return SetParameterResult::Failure { diagnostics },
            };
        active
            .operator
            .project_selectors(&mut candidate_overlay.schematic);
        let candidate_open = active.operator.effective_open(&candidate_overlay.open);
        let geometry = candidate_overlay.geometry.clone();
        let run_id = active.run_id.clone();
        let layout = active.layout.clone();
        let simulation_step = active.snapshot.metadata.simulation_step;
        let document_revision = request.document_revision;
        let mut previous_step_states = active.step_start_states.clone();
        let invalidated_measurements = match measurement_ids_invalidated_by_frequency_change(
            &active.schematic,
            &candidate_overlay.schematic,
            &candidate_open,
            &geometry,
            &request.component_id,
        ) {
            Ok(ids) => ids,
            Err(diagnostics) => return SetParameterResult::Failure { diagnostics },
        };
        measurements::reset_epoch(
            &mut previous_step_states.measurements,
            invalidated_measurements,
            previous_step_states.simulation_time_seconds,
        );
        let (internal_substeps, limited) =
            choose_internal_substeps(&candidate_overlay.schematic, &geometry, &candidate_open);
        let (mut device_results, mut states, step_start_states, mut diagnostics) =
            if simulation_step == 0 {
                match initialize_circuit(&candidate_overlay.schematic, &geometry, &candidate_open) {
                    Ok((results, states, diagnostics)) => {
                        (results, states.clone(), states, diagnostics)
                    }
                    Err(diagnostics) => return SetParameterResult::Failure { diagnostics },
                }
            } else {
                match advance_public_steps(
                    CircuitInput {
                        schematic: &candidate_overlay.schematic,
                        geometry: &geometry,
                        open: &candidate_open,
                        netlist: None,
                    },
                    previous_step_states,
                    internal_substeps,
                    simulation_step,
                    1,
                ) {
                    Ok((results, states, step_start_states, diagnostics)) => {
                        (results, states, step_start_states, diagnostics)
                    }
                    Err(diagnostics) => return SetParameterResult::Failure { diagnostics },
                }
            };
        let switchgear_settings = active.switchgear_replay_settings();
        if !switchgear_settings.is_empty() {
            match resolve_switchgear_actions(
                &candidate_overlay.schematic,
                &geometry,
                &candidate_open,
                states,
                &switchgear_settings,
            ) {
                Ok((results, resolved, warnings)) => {
                    device_results = results;
                    states = resolved;
                    diagnostics.extend(warnings);
                }
                Err(diagnostics) => return SetParameterResult::Failure { diagnostics },
            }
        }
        if limited {
            diagnostics.push(Diagnostic::warning(
                DiagnosticCode::StepAccuracyLimited,
                Vec::new(),
            ));
            sort_diagnostics(&mut diagnostics);
        }
        let values = match values_for_layout(&layout, &device_results) {
            Ok(values) => values,
            Err(diagnostics) => return SetParameterResult::Failure { diagnostics },
        };
        let simulation_time_seconds = simulation_step as f64 * SIMULATION_TIMESTEP_SECONDS;
        if !simulation_time_seconds.is_finite() {
            return SetParameterResult::Failure {
                diagnostics: vec![Diagnostic::error(
                    DiagnosticCode::InvalidParameter,
                    vec![DiagnosticReference::Component {
                        component_id: request.component_id,
                    }],
                )],
            };
        }

        let snapshot = ResultSnapshot {
            metadata: crate::FrameMetadata {
                run_id: run_id.clone(),
                document_revision: document_revision.clone(),
                layout_version: layout.layout_version,
                simulation_step,
                simulation_time_seconds,
                frame_sequence,
            },
            values,
            states: snapshot_states(&states, &active.operator),
        };
        let active = self
            .compiled
            .as_mut()
            .expect("active run was checked above");
        if active
            .trace_history
            .replace_latest(
                simulation_step,
                &snapshot.metadata.document_revision,
                &snapshot.values,
            )
            .is_err()
        {
            return SetParameterResult::Failure {
                diagnostics: vec![Diagnostic::error(
                    DiagnosticCode::InvalidParameter,
                    vec![DiagnosticReference::Component {
                        component_id: request.component_id,
                    }],
                )],
            };
        }
        active.schematic = candidate;
        active.overlay = candidate_overlay;
        active.open = candidate_open;
        active.netlist = None;
        active.stopped = None;
        active.snapshot = snapshot.clone();
        active.states = states.clone();
        active.step_start_states = step_start_states;
        active.internal_substeps = internal_substeps;
        SetParameterResult::Success {
            snapshot,
            internal_substeps,
            diagnostics,
        }
    }

    /// Move one switch or push button of the active run and recalculate the step that is
    /// newest, as `set_parameter` does (docs/contracts/stage-6-control-circuits.md section 4).
    /// A refusal leaves the run, its positions, and its revision as they were.
    pub fn set_operator_state(
        &mut self,
        request: SetOperatorStateRequest,
    ) -> SetOperatorStateResult {
        let Some(active) = self.compiled.as_ref() else {
            return SetOperatorStateResult::Failure {
                diagnostics: vec![Diagnostic::error(DiagnosticCode::StaleRun, Vec::new())],
            };
        };
        if request.run_id != active.run_id {
            return SetOperatorStateResult::Failure {
                diagnostics: vec![Diagnostic::error(DiagnosticCode::StaleRun, Vec::new())],
            };
        }
        if request.expected_document_revision != active.snapshot.metadata.document_revision
            || request.document_revision == active.snapshot.metadata.document_revision
        {
            return SetOperatorStateResult::Failure {
                diagnostics: vec![component_diagnostic(
                    DiagnosticCode::StaleDocumentRevision,
                    &request.component_id,
                )],
            };
        }
        if active.states.breakers.contains_key(&request.component_id)
            || active.states.overloads.contains_key(&request.component_id)
            || active.states.rcds.contains_key(&request.component_id)
        {
            return self.set_switchgear_operator(request);
        }
        let invalid = || SetOperatorStateResult::Failure {
            diagnostics: vec![component_diagnostic(
                DiagnosticCode::InvalidParameter,
                &request.component_id,
            )],
        };
        let Some(frame_sequence) = active.snapshot.metadata.frame_sequence.checked_add(1) else {
            return invalid();
        };

        let simulation_step = active.snapshot.metadata.simulation_step;
        // The position conducts from the start of the newest step; step 0 has no earlier step.
        let transition_time_seconds = simulation_step
            .checked_sub(1)
            .map_or(0.0, |earlier| earlier as f64 * SIMULATION_TIMESTEP_SECONDS);
        let simulation_time_seconds = simulation_step as f64 * SIMULATION_TIMESTEP_SECONDS;
        if !simulation_time_seconds.is_finite() {
            return invalid();
        }
        let additional = active.operator.is_additional(&request.component_id);
        let transition_time_seconds = if additional {
            simulation_time_seconds
        } else {
            transition_time_seconds
        };
        let mut operator = active.operator.clone();
        let Ok(changed) = operator.set_position(
            &request.component_id,
            request.position,
            transition_time_seconds,
        ) else {
            return invalid();
        };

        let geometry = active.overlay.geometry.clone();
        let mut projected = None;
        if additional && changed {
            let mut schematic = active.overlay.schematic.clone();
            operator.project_selectors(&mut schematic);
            projected = Some(schematic);
        }
        let solver_schematic = projected.as_ref().unwrap_or(&active.overlay.schematic);
        let layout = active.layout.clone();
        let open = operator.effective_open(&active.overlay.open);
        let (internal_substeps, limited) =
            choose_internal_substeps(solver_schematic, &geometry, &open);
        let (values, states, mut diagnostics) = if !changed {
            // The position is the one it already has: nothing is recomputed.
            (
                active.snapshot.values.clone(),
                active.states.clone(),
                Vec::new(),
            )
        } else {
            let computed = if additional {
                let mut states = active.states.clone();
                states.backward_euler_next_step = true;
                resolve_switchgear_actions(
                    solver_schematic,
                    &geometry,
                    &open,
                    states,
                    &HashMap::new(),
                )
            } else if simulation_step == 0 {
                initialize_circuit(solver_schematic, &geometry, &open)
            } else {
                // The circuit changed, so the first internal step that advances time is a
                // backward-Euler step, as after a relay transition.
                let mut previous_step_states = active.step_start_states.clone();
                previous_step_states.backward_euler_next_step = true;
                advance_public_steps(
                    CircuitInput {
                        schematic: solver_schematic,
                        geometry: &geometry,
                        open: &open,
                        netlist: None,
                    },
                    previous_step_states,
                    internal_substeps,
                    simulation_step,
                    1,
                )
                .map(|(results, states, _step_start_states, diagnostics)| {
                    (results, states, diagnostics)
                })
            };
            let (mut device_results, mut states, mut diagnostics) = match computed {
                Ok(computed) => computed,
                Err(diagnostics) => return SetOperatorStateResult::Failure { diagnostics },
            };
            let switchgear_settings = active.switchgear_replay_settings();
            if !additional && !switchgear_settings.is_empty() {
                match resolve_switchgear_actions(
                    solver_schematic,
                    &geometry,
                    &open,
                    states,
                    &switchgear_settings,
                ) {
                    Ok((results, resolved, warnings)) => {
                        device_results = results;
                        states = resolved;
                        diagnostics.extend(warnings);
                    }
                    Err(diagnostics) => return SetOperatorStateResult::Failure { diagnostics },
                }
            }
            let values = match values_for_layout(&layout, &device_results) {
                Ok(values) => values,
                Err(diagnostics) => return SetOperatorStateResult::Failure { diagnostics },
            };
            (values, states, diagnostics)
        };
        if limited {
            diagnostics.push(Diagnostic::warning(
                DiagnosticCode::StepAccuracyLimited,
                Vec::new(),
            ));
            sort_diagnostics(&mut diagnostics);
        }

        let snapshot = ResultSnapshot {
            metadata: crate::FrameMetadata {
                run_id: active.run_id.clone(),
                document_revision: request.document_revision.clone(),
                layout_version: layout.layout_version,
                simulation_step,
                simulation_time_seconds,
                frame_sequence,
            },
            values,
            states: snapshot_states(&states, &operator),
        };
        let active = self
            .compiled
            .as_mut()
            .expect("active run was checked above");
        if active
            .trace_history
            .replace_latest(
                simulation_step,
                &snapshot.metadata.document_revision,
                &snapshot.values,
            )
            .is_err()
        {
            return invalid();
        }
        if let Some(schematic) = projected {
            active.overlay.schematic = schematic;
        }
        active.operator = operator;
        active.open = open;
        active.netlist = None;
        active.stopped = None;
        active.snapshot = snapshot.clone();
        active.states = states.clone();
        if changed && simulation_step == 0 {
            active.step_start_states = states;
        }
        active.internal_substeps = internal_substeps;
        SetOperatorStateResult::Success {
            snapshot,
            internal_substeps,
            diagnostics,
        }
    }

    fn set_switchgear_operator(
        &mut self,
        request: SetOperatorStateRequest,
    ) -> SetOperatorStateResult {
        let active = self.compiled.as_mut().expect("checked active run");
        let invalid = || SetOperatorStateResult::Failure {
            diagnostics: vec![component_diagnostic(
                DiagnosticCode::InvalidParameter,
                &request.component_id,
            )],
        };
        let Some(sequence) = active.snapshot.metadata.frame_sequence.checked_add(1) else {
            return invalid();
        };
        let time = active.snapshot.metadata.simulation_time_seconds;
        let id = &request.component_id;
        let action = if let Some(state) = active.states.breakers.get(id) {
            state
                .actuated(request.position, time)
                .map(SwitchgearAction::Breaker)
        } else if let Some(state) = active.states.rcds.get(id) {
            state
                .actuated(request.position, time)
                .map(SwitchgearAction::Rcd)
        } else {
            active
                .overlay
                .schematic
                .components
                .iter()
                .find_map(|component| {
                    let ComponentSpec::ThermalOverloadThreePole {
                        id: component_id,
                        parameters,
                        ..
                    } = component
                    else {
                        return None;
                    };
                    if id != component_id || request.position != crate::OperatorPosition::Pressed {
                        return None;
                    }
                    active.states.overloads[id]
                        .reset(time, parameters)
                        .map(|state| SwitchgearAction::OverloadLatch {
                            tripped: state.tripped,
                            last_transition_time_seconds: state.last_transition_time_seconds,
                        })
                })
        };
        let Some(action) = action else {
            return invalid();
        };
        let actions = HashMap::from([(id.clone(), action)]);
        let (results, states, diagnostics) = match resolve_switchgear_actions(
            &active.overlay.schematic,
            &active.overlay.geometry,
            &active.open,
            active.states.clone(),
            &actions,
        ) {
            Ok(outcome) => outcome,
            Err(diagnostics) => return SetOperatorStateResult::Failure { diagnostics },
        };
        let values = match values_for_layout(&active.layout, &results) {
            Ok(values) => values,
            Err(diagnostics) => return SetOperatorStateResult::Failure { diagnostics },
        };
        let mut snapshot = active.snapshot.clone();
        snapshot.metadata.frame_sequence = sequence;
        snapshot.metadata.document_revision = request.document_revision;
        snapshot.values = values;
        snapshot.states = snapshot_states(&states, &active.operator);
        if active
            .trace_history
            .replace_latest(
                snapshot.metadata.simulation_step,
                &snapshot.metadata.document_revision,
                &snapshot.values,
            )
            .is_err()
        {
            return invalid();
        }
        active.snapshot = snapshot.clone();
        active.states = states;
        match action {
            SwitchgearAction::Breaker(state) => {
                active.breaker_overrides.insert(request.component_id, state);
            }
            SwitchgearAction::Rcd(state) => {
                active.rcd_overrides.insert(request.component_id, state);
            }
            SwitchgearAction::OverloadLatch { .. } => {}
        }
        active.stopped = None;
        SetOperatorStateResult::Success {
            snapshot,
            internal_substeps: active.internal_substeps,
            diagnostics,
        }
    }

    /// Advance the compiled circuit by the requested number of public transient steps.
    pub fn advance(&mut self, request: AdvanceRequest) -> Result<ResultSnapshot, Vec<Diagnostic>> {
        if let Some(active) = self.compiled.as_ref()
            && active.run_id == request.run_id
            && let Some(errors) = &active.stopped
        {
            return Err(errors.clone());
        }
        let result = self.advance_unchecked(request);
        if let Err(errors) = &result
            && errors.iter().any(|e| {
                matches!(
                    e.code,
                    DiagnosticCode::NonConvergence
                        | DiagnosticCode::ModelRangeExceeded
                        | DiagnosticCode::NonFiniteState
                        | DiagnosticCode::EventChatter
                )
            })
            && let Some(active) = self.compiled.as_mut()
        {
            active.stopped = Some(errors.clone());
        }
        result
    }

    fn advance_unchecked(
        &mut self,
        request: AdvanceRequest,
    ) -> Result<ResultSnapshot, Vec<Diagnostic>> {
        let Some(active) = self.compiled.as_mut() else {
            return Err(vec![Diagnostic::error(
                DiagnosticCode::StaleRun,
                Vec::new(),
            )]);
        };
        if request.run_id != active.run_id {
            return Err(vec![Diagnostic::error(
                DiagnosticCode::StaleRun,
                Vec::new(),
            )]);
        }
        if request.step_count == 0 {
            return Err(vec![Diagnostic::error(
                DiagnosticCode::InvalidParameter,
                Vec::new(),
            )]);
        }
        let Some(simulation_step) = active
            .snapshot
            .metadata
            .simulation_step
            .checked_add(u64::from(request.step_count))
        else {
            return Err(vec![Diagnostic::error(
                DiagnosticCode::InvalidParameter,
                Vec::new(),
            )]);
        };
        let Some(frame_sequence) = active.snapshot.metadata.frame_sequence.checked_add(1) else {
            return Err(vec![Diagnostic::error(
                DiagnosticCode::InvalidParameter,
                Vec::new(),
            )]);
        };
        if !(simulation_step as f64 * SIMULATION_TIMESTEP_SECONDS).is_finite() {
            return Err(vec![Diagnostic::error(
                DiagnosticCode::InvalidParameter,
                Vec::new(),
            )]);
        }

        let mut states = active.states.clone();
        let mut step_start_states = active.step_start_states.clone();
        let mut samples = TraceHistory::with_capacity(
            active.layout.value_count as usize,
            (request.step_count as usize).min(active.trace_history.capacity()),
        )
        .ok_or_else(|| {
            vec![Diagnostic::error(
                DiagnosticCode::InvalidParameter,
                Vec::new(),
            )]
        })?;
        let document_revision = active.snapshot.metadata.document_revision.clone();
        let mut final_values = None;
        let netlist = match &active.netlist {
            Some(netlist) => std::sync::Arc::clone(netlist),
            None => {
                let derived = std::sync::Arc::new(derive_netlist_with_open(
                    &active.overlay.schematic,
                    &active.overlay.geometry,
                    &active.open,
                )?);
                active.netlist = Some(std::sync::Arc::clone(&derived));
                derived
            }
        };

        for offset in 1..=request.step_count {
            let current_step = active.snapshot.metadata.simulation_step + u64::from(offset);
            let circuit = CircuitInput {
                schematic: &active.overlay.schematic,
                geometry: &active.overlay.geometry,
                open: &active.open,
                netlist: Some(&netlist),
            };
            let first_attempt = advance_public_steps(
                circuit,
                states.clone(),
                active.internal_substeps,
                current_step,
                1,
            );
            let (device_results, next_states, next_step_start_states, _diagnostics) =
                match first_attempt {
                    Ok(done) => done,
                    // A step the solver cannot converge on (cutting the current of a motor
                    // through the open resistance of its contacts is such a step) is repeated
                    // from the same state with a finer internal step before the run is stopped.
                    Err(failure) if retryable_step_failure(&failure) => {
                        let mut recovered = None;
                        for factor in STEP_RETRY_SUBSTEP_FACTORS {
                            let substeps = active.internal_substeps.saturating_mul(factor);
                            if let Ok(done) = advance_public_steps(
                                circuit,
                                states.clone(),
                                substeps,
                                current_step,
                                1,
                            ) {
                                recovered = Some(done);
                                break;
                            }
                        }
                        recovered.ok_or(failure)?
                    }
                    Err(failure) => return Err(failure),
                };
            let values = values_for_layout(&active.layout, &device_results)?;
            let simulation_time_seconds = current_step as f64 * SIMULATION_TIMESTEP_SECONDS;
            if !simulation_time_seconds.is_finite()
                || samples
                    .append(current_step, &document_revision, &values)
                    .is_err()
            {
                return Err(vec![Diagnostic::error(
                    DiagnosticCode::InvalidParameter,
                    Vec::new(),
                )]);
            }

            states = next_states;
            step_start_states = next_step_start_states;
            final_values = Some(values);
        }

        active.trace_history.append_history(&samples).map_err(|_| {
            vec![Diagnostic::error(
                DiagnosticCode::InvalidParameter,
                Vec::new(),
            )]
        })?;
        active.step_start_states = step_start_states;
        active.breaker_overrides.clear();
        active.rcd_overrides.clear();
        active.states = states;
        active.snapshot.values = final_values.expect("advance requires at least one step");
        active.snapshot.states = snapshot_states(&active.states, &active.operator);
        active.snapshot.metadata.simulation_step = simulation_step;
        active.snapshot.metadata.simulation_time_seconds =
            simulation_step as f64 * SIMULATION_TIMESTEP_SECONDS;
        active.snapshot.metadata.frame_sequence = frame_sequence;
        Ok(active.snapshot.clone())
    }

    pub fn latest_snapshot(&self) -> Option<&ResultSnapshot> {
        self.compiled.as_ref().map(|active| &active.snapshot)
    }

    pub fn result_layout(&self) -> Option<&ResultLayout> {
        self.compiled.as_ref().map(|active| &active.layout)
    }

    /// Reads a bounded selection of samples from the active run's trace history.
    pub fn read_traces(&self, request: TraceRequest) -> Result<TraceBatch, Vec<Diagnostic>> {
        let Some(active) = self.compiled.as_ref() else {
            return Err(vec![Diagnostic::error(
                DiagnosticCode::StaleRun,
                Vec::new(),
            )]);
        };
        if request.run_id != active.run_id || request.layout_version != active.layout.layout_version
        {
            return Err(vec![Diagnostic::error(
                DiagnosticCode::StaleRun,
                Vec::new(),
            )]);
        }

        active
            .trace_history
            .read(&request, active.run_id.clone(), &active.layout)
    }
}

/// How much finer the internal step becomes on each retry of a step that did not converge.
const STEP_RETRY_SUBSTEP_FACTORS: [u32; 3] = [4, 16, 64];

/// A refusal that a finer step can cure: the solver ran out of iterations.
fn retryable_step_failure(diagnostics: &[Diagnostic]) -> bool {
    diagnostics
        .iter()
        .any(|diagnostic| diagnostic.code == DiagnosticCode::NonConvergence)
}

/// The typed state records of a snapshot: the relays and fuses, which the solver owns, and the
/// switches and push buttons, which the operator owns, in one canonical component-ID order.
fn snapshot_states(states: &CircuitStates, operator: &OperatorState) -> Vec<DeviceState> {
    let mut all = states.device_states();
    all.extend(operator.device_states());
    all.sort_by(|left, right| {
        left.component_id()
            .as_str()
            .cmp(right.component_id().as_str())
    });
    all
}

fn resolve_switchgear_actions(
    schematic: &Schematic,
    geometry: &GeometryEnvelope,
    open: &HashSet<StableId>,
    mut states: CircuitStates,
    overrides: &HashMap<StableId, SwitchgearAction>,
) -> InitializationOutcome {
    let time = states.simulation_time_seconds;
    for (id, action) in overrides {
        match *action {
            SwitchgearAction::Breaker(next) => {
                // The position, the latch and the transition time are the setting; the thermal
                // detector and dose stay those of the state being replayed.
                let carried = states
                    .breakers
                    .get(id)
                    .map(|state| (state.detector, state.dose, state.peak_amps));
                let (detector, dose, peak_amps) = carried.unwrap_or((0.0, 0.0, 0.0));
                let next = BreakerState {
                    detector,
                    dose,
                    peak_amps,
                    ..next
                };
                if let Some(previous) = states.breakers.insert(id.clone(), next) {
                    states.backward_euler_next_step |= previous.conducting() != next.conducting();
                }
            }
            SwitchgearAction::Rcd(next) => {
                if let Some(state) = states.rcds.get_mut(id) {
                    states.backward_euler_next_step |= state.conducting() != next.conducting();
                    state.position = next.position;
                    state.tripped = next.tripped;
                    state.last_transition_time_seconds = next.last_transition_time_seconds;
                    // An explicit open starts the detector and the dose from rest again.
                    if next.position == crate::SwitchPosition::Open && !next.tripped {
                        state.detector = 0.0;
                        state.dose = 0.0;
                    }
                }
            }
            SwitchgearAction::OverloadLatch {
                tripped,
                last_transition_time_seconds,
            } => {
                if let Some(state) = states.overloads.get_mut(id) {
                    states.backward_euler_next_step |= state.tripped != tripped;
                    state.tripped = tripped;
                    state.last_transition_time_seconds = last_transition_time_seconds;
                }
            }
        }
    }
    let (mut results, mut diagnostics, memory) =
        compute_circuit(schematic, geometry, open, SolveMode::InitialState(&states))?;
    let mut resolved = circuit_states_from_results(schematic, &results, time, &states);
    resolved.solver_memory = memory;
    resolved.ac_source_phases = states.ac_source_phases;
    resolved.ac_source_step_fraction = states.ac_source_step_fraction;
    resolved.backward_euler_next_step = states.backward_euler_next_step;
    settle_discrete_events(
        CircuitInput {
            schematic,
            geometry,
            open,
            netlist: None,
        },
        &mut resolved,
        &mut results,
        Vec::new(),
        time,
        Some((time / SIMULATION_TIMESTEP_SECONDS).round() as u64),
        &mut diagnostics,
    )?;
    resolved.measurements = states.measurements;
    measurements::update(
        schematic,
        &mut resolved.measurements,
        &mut results,
        time,
        true,
    )?;
    sort_diagnostics(&mut diagnostics);
    Ok((results, resolved, diagnostics))
}

fn initialize_circuit(
    schematic: &Schematic,
    geometry: &GeometryEnvelope,
    open: &HashSet<StableId>,
) -> InitializationOutcome {
    let capacitors = schematic
        .components
        .iter()
        .filter_map(|component| match component {
            ComponentSpec::Capacitor { id, parameters, .. } if !open.contains(id) => {
                Some((id.clone(), parameters.initial_voltage_volts))
            }
            _ => None,
        })
        .collect::<Vec<_>>();
    let inductors = schematic
        .components
        .iter()
        .filter_map(|component| match component {
            ComponentSpec::Inductor { id, parameters, .. } if !open.contains(id) => {
                Some((id.clone(), parameters.initial_current_amps))
            }
            _ => None,
        })
        .collect::<Vec<_>>();
    let motors = schematic
        .components
        .iter()
        .filter_map(|component| match component {
            ComponentSpec::PmdcMotor { id, parameters, .. } => Some((
                id.clone(),
                parameters
                    .initial_angular_velocity_radians_per_second
                    .unwrap_or(0.0),
                parameters
                    .initial_angular_velocity_radians_per_second
                    .is_some(),
                parameters.initial_armature_current_amps,
            )),
            _ => None,
        })
        .collect::<Vec<_>>();
    let has_explicit_initial_state = capacitors.iter().any(|(_, initial)| initial.is_some())
        || inductors.iter().any(|(_, initial)| initial.is_some())
        || motors.iter().any(|(_, _, initial_speed, initial_current)| {
            *initial_speed || initial_current.is_some()
        });
    let has_uninitialized_state = capacitors.iter().any(|(_, initial)| initial.is_none())
        || inductors.iter().any(|(_, initial)| initial.is_none())
        || motors
            .iter()
            .any(|(_, _, _, initial_current)| initial_current.is_none())
        || schematic.components.iter().any(|component| {
            matches!(
                component,
                ComponentSpec::ContactorThreePole { .. }
                    | ComponentSpec::TransformerThreePhase { .. }
                    | ComponentSpec::ThreePhaseLoadStar { .. }
                    | ComponentSpec::ThreePhaseLoadDelta { .. }
            )
        });
    let needs_operating_point = has_explicit_initial_state && has_uninitialized_state;
    let mut diagnostics = Vec::new();
    let mut states = CircuitStates::default();

    if needs_operating_point {
        let (operating_point, operating_diagnostics, memory) =
            compute_circuit(schematic, geometry, open, SolveMode::OperatingPoint)?;
        diagnostics.extend(operating_diagnostics);
        states = circuit_states_from_results(schematic, &operating_point, 0.0, &states);
        states.solver_memory = memory;
    }

    if has_explicit_initial_state {
        for (component_id, initial_voltage_volts) in &capacitors {
            if let Some(voltage_volts) = initial_voltage_volts {
                states.capacitors.insert(
                    component_id.clone(),
                    CapacitorState {
                        voltage_volts: *voltage_volts,
                        current_amps: 0.0,
                    },
                );
            }
        }
        for (component_id, initial_current_amps) in &inductors {
            if let Some(current_amps) = initial_current_amps {
                states.inductors.insert(
                    component_id.clone(),
                    InductorState {
                        current_amps: *current_amps,
                        voltage_volts: 0.0,
                    },
                );
            }
        }
        for (component_id, angular_velocity, initial_speed, initial_current) in &motors {
            if *initial_speed || initial_current.is_some() {
                let motor_state = states.motors.get(component_id).copied();
                states.motors.insert(
                    component_id.clone(),
                    MotorState {
                        armature_current_amps: initial_current
                            .or(motor_state.map(|state| state.armature_current_amps))
                            .unwrap_or(0.0),
                        angular_velocity_radians_per_second: *angular_velocity,
                        voltage_volts: motor_state.map_or(0.0, |state| state.voltage_volts),
                    },
                );
            }
        }
    }

    let winding_history = std::mem::take(&mut states.solver_memory.windings);
    states.solver_memory = crate::newton::SolverMemory::default();
    states.solver_memory.windings = winding_history;
    let (mut results, initial_diagnostics, memory) = if has_explicit_initial_state {
        compute_circuit(schematic, geometry, open, SolveMode::InitialState(&states))?
    } else {
        compute_circuit(schematic, geometry, open, SolveMode::OperatingPoint)?
    };
    diagnostics.extend(initial_diagnostics);
    states = circuit_states_from_results(schematic, &results, 0.0, &states);
    states.solver_memory = memory;
    settle_discrete_events(
        CircuitInput {
            schematic,
            geometry,
            open,
            netlist: None,
        },
        &mut states,
        &mut results,
        Vec::new(),
        0.0,
        Some(0),
        &mut diagnostics,
    )?;
    states.measurements = measurements::seed(schematic, &mut results, 0.0);
    sort_diagnostics(&mut diagnostics);
    Ok((results, states, diagnostics))
}

type CircuitSolve = Result<
    (
        Vec<DeviceResult>,
        Vec<Diagnostic>,
        crate::newton::SolverMemory,
    ),
    Vec<Diagnostic>,
>;

fn compute_circuit(
    schematic: &Schematic,
    geometry: &GeometryEnvelope,
    open: &HashSet<StableId>,
    mode: SolveMode<'_>,
) -> CircuitSolve {
    compute_circuit_with_sweep(schematic, geometry, open, mode, None)
}

fn compute_circuit_with_sweep(
    schematic: &Schematic,
    geometry: &GeometryEnvelope,
    open: &HashSet<StableId>,
    mode: SolveMode<'_>,
    sweep_seed: Option<&crate::newton::SolverMemory>,
) -> CircuitSolve {
    let netlist = std::sync::Arc::new(derive_netlist_with_open(schematic, geometry, open)?);
    compute_circuit_with_netlist(schematic, &netlist, open, mode, sweep_seed, true)
}

/// Solves with a netlist the caller has already derived. The netlist depends only on the
/// drawing, its geometry and the open parts, never on the solve mode or the states, so the
/// substeps of one public step share one (deriving it was 65 % of the time of a substep).
fn compute_circuit_with_netlist(
    schematic: &Schematic,
    netlist: &std::sync::Arc<Netlist>,
    open: &HashSet<StableId>,
    mode: SolveMode<'_>,
    sweep_seed: Option<&crate::newton::SolverMemory>,
    // False for the substeps before the last one of a public step, whose wire results and
    // warning order nobody reads. The averaged wire potentials still advance in the memory.
    report_wires: bool,
) -> CircuitSolve {
    let mut diagnostics = netlist.diagnostics.clone();
    let device_specs = match build_device_specs(schematic, netlist, mode) {
        Ok(specs) => specs,
        Err(mut errors) => {
            diagnostics.append(&mut errors);
            add_source_rail_references(&mut diagnostics, schematic, netlist);
            sort_diagnostics(&mut diagnostics);
            return Err(diagnostics);
        }
    };
    // An open component has no branch: it gets no device, and its result is made below.
    let device_specs = device_specs
        .into_iter()
        .filter(|spec| !open.contains(&spec.component_id))
        .collect::<Vec<_>>();

    let constraint_errors =
        check_ideal_voltage_constraints(&device_specs, netlist.nodes.len(), mode);
    if !constraint_errors.is_empty() {
        diagnostics.extend(constraint_errors);
        add_source_rail_references(&mut diagnostics, schematic, netlist);
        sort_diagnostics(&mut diagnostics);
        return Err(diagnostics);
    }
    if let SolveMode::InitialState(states) = mode {
        let state_errors = check_initial_state_constraints(
            &device_specs,
            states,
            netlist.nodes.len(),
            &netlist.islands,
        );
        if !state_errors.is_empty() {
            diagnostics.extend(state_errors);
            add_source_rail_references(&mut diagnostics, schematic, netlist);
            sort_diagnostics(&mut diagnostics);
            return Err(diagnostics);
        }
    }

    let mut memory = crate::newton::SolverMemory::default();
    let previous_memory = match mode {
        SolveMode::Transient { states, .. } => Some(&states.solver_memory),
        SolveMode::InitialState(states) => Some(&states.solver_memory),
        SolveMode::OperatingPoint => sweep_seed,
    };
    let mut results = Vec::with_capacity(device_specs.len() + open.len());
    // Node -> (island, voltage), for the voltage across an open part's pins.
    let mut solved_nodes = HashMap::<usize, (usize, f64)>::new();
    let mut wire_references = HashMap::new();
    // An AC source is solved as a DC source of its instantaneous voltage, so the model alone
    // does not tell a battery from it.
    let dc_sources = schematic
        .components
        .iter()
        .filter(|component| matches!(component, ComponentSpec::DcVoltageSource { .. }))
        .map(ComponentSpec::id)
        .collect::<HashSet<_>>();
    // Nodes that only the leak of an open contact feeds (issue 483).
    let mut unfed = HashSet::new();
    // The devices of each island, in the order of the specs: one pass over the specs instead of a
    // set of ids and a scan of the specs for every island.
    let mut specs_of_island = vec![Vec::new(); netlist.islands.len()];
    for spec in &device_specs {
        if let Some(islands) = netlist.component_islands.get(&spec.component_id) {
            for &island in islands {
                specs_of_island[island].push(spec);
            }
        }
    }
    for (island_index, island) in netlist.islands.iter().enumerate() {
        let island_specs = std::mem::take(&mut specs_of_island[island_index]);
        if island_specs.is_empty() {
            continue;
        }
        let Some(reference_node) = island.reference_node else {
            diagnostics.push(diagnostic_for_island(DiagnosticCode::FloatingNode, island));
            continue;
        };

        let (additional_reference_nodes, domains) = local_reference_nodes(
            &island_specs,
            island,
            mode,
            netlist.nodes.len(),
            reference_node,
        );
        if island
            .node_indices
            .iter()
            .any(|&node| !netlist.nodes[node].wire_ids.is_empty())
        {
            wire_references.extend(wire_reference_nodes(
                &island_specs,
                &dc_sources,
                island,
                mode,
                netlist.nodes.len(),
                reference_node,
                &domains,
            ));
        }
        memory.reference_domains.extend(domains);
        let leak_fed = leak_fed_nodes(&island_specs, mode, netlist.nodes.len());
        for node in &leak_fed {
            wire_references.remove(node);
        }
        unfed.extend(leak_fed);
        let variables = NodeVariables::for_island(
            netlist.nodes.len(),
            &island.node_indices,
            reference_node,
            &additional_reference_nodes,
        );
        let mut branch_variables = HashMap::new();
        let mut three_phase_ideal_branch_variables = HashMap::new();
        let mut motor_speed_variables = HashMap::new();
        let mut induction_variables = HashMap::new();
        let mut winding_variables = HashMap::new();
        let mut next_variable = variables.voltage_variable_count();
        for spec in &island_specs {
            let ideal_source = matches!(
                spec.model,
                DeviceModel::DcVoltageSource {
                    internal_resistance_ohms: 0.0,
                    ..
                }
            );
            let initial_capacitor = matches!(spec.model, DeviceModel::Capacitor { .. })
                && matches!(mode, SolveMode::InitialState(_));
            let operating_point_inductor = matches!(spec.model, DeviceModel::Inductor { .. })
                && matches!(mode, SolveMode::OperatingPoint);
            if ideal_source || initial_capacitor || operating_point_inductor {
                branch_variables.insert(spec.component_id.as_str().to_owned(), next_variable);
                next_variable += 1;
            }
            if matches!(
                spec.model,
                DeviceModel::ThreePhaseSource {
                    star: true,
                    internal_resistance_ohms: 0.0,
                    ..
                }
            ) {
                three_phase_ideal_branch_variables.insert(
                    spec.component_id.as_str().to_owned(),
                    [next_variable, next_variable + 1, next_variable + 2],
                );
                next_variable += 3;
            }
            if matches!(spec.model, DeviceModel::PmdcMotor { .. }) {
                if matches!(
                    mode,
                    SolveMode::OperatingPoint | SolveMode::Transient { .. }
                ) {
                    branch_variables.insert(spec.component_id.as_str().to_owned(), next_variable);
                    next_variable += 1;
                }
                if matches!(mode, SolveMode::Transient { .. }) {
                    motor_speed_variables
                        .insert(spec.component_id.as_str().to_owned(), next_variable);
                    next_variable += 1;
                }
            }
            if matches!(spec.model, DeviceModel::InductionMotor { .. })
                && matches!(mode, SolveMode::Transient { .. })
            {
                induction_variables.insert(
                    spec.component_id.clone(),
                    std::array::from_fn(|i| next_variable + i),
                );
                next_variable += 6;
            }
            if let DeviceModel::Windings(network) = spec.model
                && matches!(mode, SolveMode::Transient { .. })
            {
                let mut indices = [0; 6];
                for (index, winding) in network.windings().iter().enumerate() {
                    if winding.inductance > 0.0 {
                        indices[index] = next_variable;
                        next_variable += 1;
                    }
                }
                winding_variables.insert(spec.component_id.clone(), indices);
            }
        }

        if sweep_seed.is_some() && next_variable > analyses::MAX_ANALYSIS_UNKNOWNS {
            return Err(vec![diagnostic_for_island(
                DiagnosticCode::InvalidGeometry,
                island,
            )]);
        }

        let devices = island_specs
            .iter()
            .map(|spec| -> Box<dyn Device> {
                if let DeviceModel::Windings(network) = spec.model {
                    return Box::new(crate::devices::WindingDevice {
                        id: spec.component_id.clone(),
                        network,
                        mode: winding_mode(
                            mode,
                            &spec.component_id,
                            winding_variables.get(&spec.component_id).copied(),
                        ),
                    });
                }
                if let DeviceModel::InductionMotor {
                    windings,
                    parameters,
                    frame,
                } = spec.model
                {
                    let history = previous_memory
                        .and_then(|memory| memory.induction_motors.get(&spec.component_id))
                        .copied()
                        .unwrap_or_default();
                    let interval = match mode {
                        SolveMode::Transient {
                            step_seconds,
                            integration_method,
                            ..
                        } => Some(MotorInterval {
                            variables: induction_variables[&spec.component_id],
                            seconds: step_seconds,
                            method: integration_method,
                        }),
                        _ => None,
                    };
                    let motor = InductionMotorDevice::new(
                        spec.component_id.clone(),
                        windings,
                        parameters,
                        history,
                        interval,
                    );
                    return match frame {
                        Some(frame) => Box::new(crate::devices::FramedMotorDevice::new(
                            motor,
                            crate::devices::ExposedPartDevice::new(
                                spec.component_id.clone(),
                                spec.terminals,
                                EXPOSED_PART_RESISTANCE_OHMS,
                                frame.earth_joined,
                            ),
                        )),
                        None => Box::new(motor),
                    };
                }
                make_device(
                    spec,
                    branch_variables.get(spec.component_id.as_str()).copied(),
                    three_phase_ideal_branch_variables
                        .get(spec.component_id.as_str())
                        .copied(),
                    motor_speed_variables
                        .get(spec.component_id.as_str())
                        .copied(),
                    mode,
                )
            })
            .collect::<Vec<_>>();
        let mut system = MnaSystem::new(next_variable);
        for device in &devices {
            if let Err(diagnostic) = device.stamp(&mut system, &variables) {
                diagnostics.push(diagnostic);
            }
        }
        if has_errors(&diagnostics) {
            continue;
        }

        let nonlinear = devices
            .iter()
            .filter_map(|device| device.nonlinear())
            .collect::<Vec<_>>();
        let mut tolerances = vec![
            crate::newton::UnknownTolerance {
                update: crate::newton::NEWTON_BRANCH_ABSTOL,
                residual: crate::newton::NEWTON_VNTOL,
            };
            next_variable
        ];
        for t in &mut tolerances[..variables.voltage_variable_count()] {
            t.update = crate::newton::NEWTON_VNTOL;
            t.residual = crate::newton::NEWTON_ITOL;
        }
        for i in motor_speed_variables.values() {
            tolerances[*i].update = crate::newton::NEWTON_SPEED_ABSTOL;
            tolerances[*i].residual = crate::newton::NEWTON_TORQUE_ABSTOL;
        }
        let mut initial = vec![0.0; next_variable];
        if let Some(seed) = sweep_seed {
            for (id, &index) in &branch_variables {
                initial[index] = seed.sweep_branch_currents.get(id).copied().unwrap_or(0.0);
            }
        }
        for (id, indices) in &induction_variables {
            let history = previous_memory
                .and_then(|memory| memory.induction_motors.get(id))
                .copied()
                .unwrap_or_default();
            for (index, value) in indices.iter().zip(history.state) {
                initial[*index] = value;
                tolerances[*index].update = crate::newton::NEWTON_VNTOL;
            }
            tolerances[indices[5]].update = crate::newton::NEWTON_SPEED_ABSTOL;
            tolerances[indices[5]].residual = crate::newton::NEWTON_SPEED_ABSTOL;
        }
        for spec in &island_specs {
            if let DeviceModel::Windings(network) = spec.model
                && let Some(indices) = winding_variables.get(&spec.component_id)
                && let Some(history) =
                    previous_memory.and_then(|memory| memory.windings.get(&spec.component_id))
            {
                for (i, winding) in network.windings().iter().enumerate() {
                    if winding.inductance > 0.0 {
                        initial[indices[i]] = history.currents[i];
                    }
                }
            }
        }
        for node in &island.node_indices {
            if let Some(i) = variables.voltage_variable(*node) {
                initial[i] = previous_memory
                    .and_then(|m| m.nodes.get(node))
                    .copied()
                    .unwrap_or(0.0);
            }
        }
        let initial_junctions = nonlinear
            .iter()
            .map(|d| {
                previous_memory
                    .and_then(|m| m.junctions.get(d.id()))
                    .cloned()
                    .unwrap_or_else(|| vec![0.0; d.junctions().len()])
            })
            .collect();
        let (solution, junctions) = match crate::newton::solve(
            &system,
            &variables,
            &nonlinear,
            &tolerances,
            initial,
            initial_junctions,
        ) {
            Ok(solved) => solved,
            Err(failure) => {
                diagnostics.push(if failure.components.is_empty() {
                    diagnostic_for_island(failure.code, island)
                } else {
                    Diagnostic::error(
                        failure.code,
                        failure
                            .components
                            .into_iter()
                            .map(|component_id| DiagnosticReference::Component { component_id })
                            .collect(),
                    )
                });
                continue;
            }
        };
        for (device, junctions) in nonlinear.iter().zip(junctions) {
            memory.junctions.insert(device.id().clone(), junctions);
        }
        if sweep_seed.is_some() {
            memory.sweep_branch_currents.extend(
                branch_variables
                    .iter()
                    .map(|(id, &index)| (id.clone(), solution[index])),
            );
        }

        let mut node_voltages = vec![0.0; netlist.nodes.len()];
        for node in island.node_indices.iter().copied() {
            if let Some(variable) = variables.voltage_variable(node) {
                node_voltages[node] = solution[variable];
            }
        }
        for node in island.node_indices.iter().copied() {
            solved_nodes.insert(node, (island_index, node_voltages[node]));
            memory.nodes.insert(node, node_voltages[node]);
        }
        for spec in &island_specs {
            if let DeviceModel::Windings(network) = spec.model {
                let device = crate::devices::WindingDevice {
                    id: spec.component_id.clone(),
                    network,
                    mode: winding_mode(
                        mode,
                        &spec.component_id,
                        winding_variables.get(&spec.component_id).copied(),
                    ),
                };
                memory.windings.insert(
                    spec.component_id.clone(),
                    device.history(&node_voltages, &solution),
                );
            }
            if let DeviceModel::InductionMotor { windings, .. } = spec.model {
                let state = induction_variables
                    .get(&spec.component_id)
                    .map(|indices| indices.map(|index| solution[index]))
                    .or_else(|| {
                        previous_memory
                            .and_then(|memory| memory.induction_motors.get(&spec.component_id))
                            .map(|history| history.state)
                    })
                    .unwrap_or_default();
                memory.induction_motors.insert(
                    spec.component_id.clone(),
                    motor_history(state, windings, &node_voltages),
                );
            }
        }
        for device in devices {
            match device.result(&node_voltages, &solution) {
                Ok(result) => results.push(result),
                Err(diagnostic) => diagnostics.push(diagnostic),
            }
        }
    }

    add_source_rail_references(&mut diagnostics, schematic, netlist);
    // The run collects the warnings of its substeps and sorts them once at the end.
    if report_wires || has_errors(&diagnostics) {
        sort_diagnostics(&mut diagnostics);
    }
    if has_errors(&diagnostics) {
        return Err(diagnostics);
    }
    darken_unfed_leds(&mut results, &device_specs, &unfed);
    results.extend(open_results(netlist, open, &solved_nodes));
    results.extend(wire_potential_results(
        netlist,
        &solved_nodes,
        &wire_references,
        previous_memory,
        &mut memory,
        match mode {
            SolveMode::Transient { step_seconds, .. } => Some(step_seconds),
            SolveMode::OperatingPoint | SolveMode::InitialState(_) => None,
        },
        report_wires,
    ));
    memory.probe_netlist = Some(std::sync::Arc::clone(netlist));
    results.sort_by(|left, right| left.component_id.as_str().cmp(right.component_id.as_str()));
    Ok((results, diagnostics, memory))
}

/// Keep source diagnostics drawable after topology normalization. Rails are node
/// members, never synthetic components or result slots. Preserve all original references.
fn add_source_rail_references(
    diagnostics: &mut [Diagnostic],
    schematic: &Schematic,
    netlist: &Netlist,
) {
    if schematic.rails.is_empty() || diagnostics.is_empty() {
        return;
    }
    let source_ids = schematic
        .components
        .iter()
        .filter_map(|component| {
            matches!(
                component,
                ComponentSpec::DcVoltageSource { .. }
                    | ComponentSpec::AcVoltageSource { .. }
                    | ComponentSpec::ThreePhaseSourceStar { .. }
                    | ComponentSpec::ThreePhaseSourceDelta { .. }
            )
            .then_some(component.id())
        })
        .collect::<HashSet<_>>();
    for diagnostic in diagnostics {
        let affected = diagnostic
            .references
            .iter()
            .filter_map(|reference| match reference {
                DiagnosticReference::Component { component_id }
                | DiagnosticReference::Pin { component_id, .. }
                    if source_ids.contains(component_id) =>
                {
                    Some(component_id)
                }
                _ => None,
            })
            .collect::<HashSet<_>>();
        let rails = netlist
            .nodes
            .iter()
            .filter(|node| {
                node.pins
                    .iter()
                    .any(|pin| affected.contains(&pin.component_id))
            })
            .flat_map(|node| node.rail_ids.iter().cloned())
            .map(|rail_id| DiagnosticReference::Rail { rail_id })
            .collect::<Vec<_>>();
        diagnostic.references.extend(rails);
    }
}

/// Time constant of the smoothed mean square behind the wire potential. It is long enough that
/// the double-frequency ripple of a 50 Hz or 60 Hz sine stays within a few percent, and short
/// enough that a contact that opens clears the colour within about a tenth of a second
/// (docs/contracts/wire-energized.md section 4).
pub(crate) const WIRE_POTENTIAL_TIME_CONSTANT_SECONDS: f64 = 0.01;

/// One result per wire: the RMS potential of its net against the display reference, with the
/// exponentially weighted mean square kept in the solver memory. Wires of a node in an island
/// that was not solved (a wire-only island) report 0 V.
fn wire_potential_results(
    netlist: &Netlist,
    solved_nodes: &HashMap<usize, (usize, f64)>,
    references: &HashMap<usize, usize>,
    previous: Option<&crate::newton::SolverMemory>,
    memory: &mut crate::newton::SolverMemory,
    step_seconds: Option<f64>,
    report: bool,
) -> Vec<DeviceResult> {
    let weight =
        step_seconds.map(|step| 1.0 - (-step / WIRE_POTENTIAL_TIME_CONSTANT_SECONDS).exp());
    let mut results = Vec::new();
    for node in &netlist.nodes {
        if node.wire_ids.is_empty() {
            continue;
        }
        let reference = references.get(&node.index);
        let potential = reference
            .and_then(|reference| solved_nodes.get(reference))
            .zip(solved_nodes.get(&node.index))
            .map_or(0.0, |((_, baseline), (_, voltage))| voltage - baseline);
        let instant = potential * potential;
        let mean_square = match (
            weight,
            reference.zip(previous.and_then(|m| m.node_mean_squares.get(&node.index))),
        ) {
            (Some(weight), Some((reference, (before_reference, before))))
                if reference == before_reference =>
            {
                before + weight * (instant - before)
            }
            _ => instant,
        };
        if let Some(&reference) = reference {
            memory
                .node_mean_squares
                .insert(node.index, (reference, mean_square));
        }
        if !report {
            continue;
        }
        for wire_id in &node.wire_ids {
            results.push(DeviceResult {
                component_id: wire_id.clone(),
                voltage_volts: 0.0,
                current_amps: 0.0,
                extra_values: vec![(format!("{wire_id}/potential"), mean_square.sqrt())],
                state: None,
            });
        }
    }
    results
}

/// The results of the open components: no current, and the voltage between the nodes their
/// pins touch. When the two pins lie in different electrical islands, or one of them touches
/// nothing else, the Stage 1 local references cannot be compared and the voltage is 0
/// (docs/contracts/stage-5-assignments.md section 5.2). Inside one island the two nodes are
/// compared as they are solved; an island whose matrix has separate blocks with their own gauge
/// references (relay ports) would give a gauge-dependent difference, as it already does for any
/// quantity read across such blocks.
fn open_results(
    netlist: &Netlist,
    open: &HashSet<StableId>,
    solved_nodes: &HashMap<usize, (usize, f64)>,
) -> Vec<DeviceResult> {
    let mut pin_nodes = HashMap::<(StableId, PinId), usize>::new();
    for node in &netlist.nodes {
        for pin in &node.pins {
            if open.contains(&pin.component_id) {
                pin_nodes.insert((pin.component_id.clone(), pin.pin_id), node.index);
            }
        }
    }
    let mut ids = open.iter().cloned().collect::<Vec<_>>();
    ids.sort_by(|left, right| left.as_str().cmp(right.as_str()));
    ids.into_iter()
        .map(|component_id| {
            let at = |pin_id| {
                pin_nodes
                    .get(&(component_id.clone(), pin_id))
                    .and_then(|node| solved_nodes.get(node))
            };
            let voltage_volts = match (at(PinId::Pin1), at(PinId::Pin2)) {
                (Some((first, left)), Some((second, right))) if first == second => left - right,
                _ => 0.0,
            };
            DeviceResult {
                component_id,
                voltage_volts,
                current_amps: 0.0,
                extra_values: Vec::new(),
                state: None,
            }
        })
        .collect()
}

/// Build the device paths used by the numerical solver and the wire display.
/// A netlist island can contain electrically independent ports of a multi-port
/// device (the relay coil and contacts are galvanically isolated). Give each
/// disconnected matrix block its own gauge reference so one port cannot make
/// another port singular or accidentally tie their potentials together.
fn device_adjacency(
    specs: &[&DeviceSpec],
    mode: SolveMode<'_>,
    node_count: usize,
    include_leakage: bool,
    coils_conduct: bool,
) -> Vec<Vec<usize>> {
    let mut adjacency = vec![Vec::new(); node_count];
    let mut connect = |left: usize, right: usize| {
        adjacency[left].push(right);
        adjacency[right].push(left);
    };
    for spec in specs {
        match spec.model {
            DeviceModel::Bjt { collector_node, .. } => {
                connect(spec.terminals.pin1, spec.terminals.pin2);
                connect(spec.terminals.pin1, collector_node);
            }
            DeviceModel::Diode { .. }
            | DeviceModel::Resistor { .. }
            | DeviceModel::Indicator { .. }
            | DeviceModel::DcVoltageSource { .. } => {
                connect(spec.terminals.pin1, spec.terminals.pin2);
            }
            DeviceModel::ExposedPart { .. } => {
                if include_leakage {
                    connect(spec.terminals.pin1, spec.terminals.pin2);
                }
            }
            DeviceModel::Wattmeter {
                current_terminals, ..
            } => {
                connect(spec.terminals.pin1, spec.terminals.pin2);
                connect(current_terminals.pin1, current_terminals.pin2);
            }
            DeviceModel::ThreePhaseSource { windings, .. } => {
                for winding in windings {
                    connect(winding.pin1, winding.pin2);
                }
            }
            DeviceModel::Led { .. } | DeviceModel::Zener { .. } => {
                connect(spec.terminals.pin1, spec.terminals.pin2);
            }
            DeviceModel::Mosfet { gate_node, .. } => {
                connect(spec.terminals.pin1, spec.terminals.pin2);
                connect(gate_node, spec.terminals.pin2);
            }
            DeviceModel::OpAmp {
                plus_node,
                minus_node,
                ..
            } => {
                connect(spec.terminals.pin1, spec.terminals.pin2);
                connect(plus_node, minus_node);
                connect(minus_node, spec.terminals.pin2);
            }
            DeviceModel::FrequencyConverter {
                outputs, enabled, ..
            } => {
                connect(spec.terminals.pin1, spec.terminals.pin2);
                if enabled {
                    for output in outputs {
                        connect(output.pin1, output.pin2);
                    }
                }
            }
            DeviceModel::Fuse { .. } => {
                let fuse_state = match mode {
                    SolveMode::OperatingPoint => FuseState::Intact,
                    SolveMode::InitialState(states) | SolveMode::Transient { states, .. } => states
                        .fuses
                        .get(&spec.component_id)
                        .map_or(FuseState::Intact, |state| state.state),
                };
                if fuse_state == FuseState::Intact {
                    connect(spec.terminals.pin1, spec.terminals.pin2);
                }
            }
            DeviceModel::PmdcMotor { .. } => {
                if !matches!(mode, SolveMode::InitialState(_)) {
                    connect(spec.terminals.pin1, spec.terminals.pin2);
                }
            }
            DeviceModel::Capacitor { .. } if !matches!(mode, SolveMode::OperatingPoint) => {
                connect(spec.terminals.pin1, spec.terminals.pin2);
            }
            DeviceModel::Inductor { .. }
                if matches!(
                    mode,
                    SolveMode::OperatingPoint | SolveMode::Transient { .. }
                ) =>
            {
                connect(spec.terminals.pin1, spec.terminals.pin2);
            }
            DeviceModel::RelaySpdt {
                coil_resistance_ohms: _,
                common_node,
                normally_open_node,
                normally_closed_node,
                ..
            } => {
                let coil_has_conductance = match mode {
                    SolveMode::OperatingPoint => true,
                    SolveMode::InitialState(states) => {
                        !states.relays.contains_key(&spec.component_id)
                    }
                    SolveMode::Transient { .. } => true,
                };
                if coil_has_conductance && coils_conduct {
                    connect(spec.terminals.pin1, spec.terminals.pin2);
                }
                let contact_state = match mode {
                    SolveMode::OperatingPoint => RelayContactState::Released,
                    SolveMode::InitialState(states) | SolveMode::Transient { states, .. } => states
                        .relays
                        .get(&spec.component_id)
                        .map_or(RelayContactState::Released, |state| state.state),
                };
                let active = match contact_state {
                    RelayContactState::Released => normally_closed_node,
                    RelayContactState::Picked => normally_open_node,
                };
                connect(common_node, active);
            }
            DeviceModel::ControlCoil { .. } => {
                if coils_conduct
                    && !matches!(mode, SolveMode::InitialState(states) if states.relays.contains_key(&spec.component_id))
                {
                    connect(spec.terminals.pin1, spec.terminals.pin2);
                }
            }
            DeviceModel::DrivenContact { poles, .. } => {
                let picked = control_state(spec, mode).0 == RelayContactState::Picked;
                for pole in poles.iter().flatten().filter(|pole| {
                    pole.closed_when_active == picked
                        || (include_leakage && pole.open_resistance.is_some())
                }) {
                    connect(pole.terminals.pin1, pole.terminals.pin2);
                }
            }
            DeviceModel::Selector {
                throws, selected, ..
            } => {
                if let Some(index) = selected {
                    let pins = throws[index];
                    connect(pins.pin1, pins.pin2);
                }
            }
            DeviceModel::TimeRelay {
                poles,
                independent,
                control,
                ..
            } => {
                if coils_conduct {
                    connect(spec.terminals.pin1, spec.terminals.pin2);
                    if let Some((terminals, _)) = control {
                        connect(terminals.pin1, terminals.pin2);
                    }
                }
                let (poles, active) = time_relay_contacts(spec, mode, poles, independent);
                for terminals in (LinkedContacts {
                    poles: poles.as_slice(),
                    active,
                })
                .conducting()
                {
                    connect(terminals.pin1, terminals.pin2);
                }
            }
            DeviceModel::Contactor { poles, .. } => {
                let coil_has_conductance = match mode {
                    SolveMode::OperatingPoint | SolveMode::Transient { .. } => true,
                    SolveMode::InitialState(states) => {
                        !states.relays.contains_key(&spec.component_id)
                    }
                };
                if coil_has_conductance && coils_conduct {
                    connect(spec.terminals.pin1, spec.terminals.pin2);
                }
                let contact_state = match mode {
                    SolveMode::OperatingPoint => RelayContactState::Released,
                    SolveMode::InitialState(states) | SolveMode::Transient { states, .. } => states
                        .relays
                        .get(&spec.component_id)
                        .map_or(RelayContactState::Released, |state| state.state),
                };
                let contacts = LinkedContacts {
                    poles: poles.as_slice(),
                    active: contact_state == RelayContactState::Picked,
                };
                for terminals in contacts.conducting() {
                    connect(terminals.pin1, terminals.pin2);
                }
            }
            DeviceModel::Breaker {
                poles,
                initially_closed,
                ..
            } => {
                let state = breaker_state(mode, &spec.component_id, initially_closed);
                let contacts = LinkedContacts {
                    poles: &poles,
                    active: state.conducting(),
                };
                for terminals in contacts.conducting() {
                    connect(terminals.pin1, terminals.pin2);
                }
            }
            DeviceModel::Rcd {
                poles,
                pole_count,
                initially_closed,
                ..
            } => {
                let state = rcd_state(mode, &spec.component_id, initially_closed);
                let contacts = LinkedContacts {
                    poles: &poles[..pole_count],
                    active: state.conducting(),
                };
                for terminals in contacts.conducting() {
                    connect(terminals.pin1, terminals.pin2);
                }
            }
            DeviceModel::Overload {
                poles, auxiliaries, ..
            } => {
                let tripped = overload_state(mode, &spec.component_id).tripped;
                for pole in poles.iter().chain(
                    auxiliaries
                        .iter()
                        .filter(|pole| pole.closed_when_active == tripped),
                ) {
                    connect(pole.terminals.pin1, pole.terminals.pin2);
                }
            }
            DeviceModel::InductionMotor {
                windings, frame, ..
            } => {
                if matches!(mode, SolveMode::Transient { .. }) {
                    for winding in windings {
                        connect(winding.pin1, winding.pin2);
                    }
                }
                // The frame's resistor to the island reference holds in every mode.
                if include_leakage && frame.is_some() {
                    connect(spec.terminals.pin1, spec.terminals.pin2);
                }
            }
            DeviceModel::Windings(network) => {
                let fixed = matches!(mode, SolveMode::InitialState(states) if states.solver_memory.windings.contains_key(&spec.component_id));
                for winding in network.windings() {
                    if !fixed || winding.inductance == 0.0 {
                        connect(winding.terminals.pin1, winding.terminals.pin2);
                    }
                }
            }
            DeviceModel::Capacitor { .. } | DeviceModel::Inductor { .. } => {}
        }
    }

    adjacency
}

fn local_reference_nodes(
    specs: &[&DeviceSpec],
    island: &ElectricalIsland,
    mode: SolveMode<'_>,
    node_count: usize,
    primary_reference: usize,
) -> (HashSet<usize>, HashMap<usize, usize>) {
    let adjacency = device_adjacency(specs, mode, node_count, true, true);
    let mut extra_references = HashSet::new();
    let mut domains = HashMap::new();
    let mut visited = vec![false; node_count];
    for start in island.node_indices.iter().copied() {
        if visited[start] {
            continue;
        }
        let mut stack = vec![start];
        let mut component = Vec::new();
        visited[start] = true;
        while let Some(node) = stack.pop() {
            component.push(node);
            for adjacent in adjacency[node].iter().copied() {
                if !visited[adjacent] {
                    visited[adjacent] = true;
                    stack.push(adjacent);
                }
            }
        }
        let domain = if component.contains(&primary_reference) {
            primary_reference
        } else {
            let reference = *component.iter().min().expect("component is nonempty");
            extra_references.insert(reference);
            reference
        };
        domains.extend(component.into_iter().map(|node| (node, domain)));
    }
    (extra_references, domains)
}

/// An LED on a node that only the leak of an open contact feeds is not lit (issue 483). Its current
/// stays as solved.
fn darken_unfed_leds(results: &mut [DeviceResult], specs: &[DeviceSpec], unfed: &HashSet<usize>) {
    if unfed.is_empty() {
        return;
    }
    let dark: HashSet<&StableId> = specs
        .iter()
        .filter(|spec| unfed.contains(&spec.terminals.pin1) || unfed.contains(&spec.terminals.pin2))
        .map(|spec| &spec.component_id)
        .collect();
    for result in results {
        if let Some(DeviceState::Led { lit, .. }) = &mut result.state
            && dark.contains(&result.component_id)
        {
            *lit = false;
        }
    }
}

/// Choose a display baseline only for conductive groups supplied by a source.
fn wire_reference_nodes(
    specs: &[&DeviceSpec],
    dc_sources: &HashSet<&StableId>,
    island: &ElectricalIsland,
    mode: SolveMode<'_>,
    node_count: usize,
    island_reference: usize,
    solver_domains: &HashMap<usize, usize>,
) -> HashMap<usize, usize> {
    // A coil is no path of supply for the display (the control coil, the coils of the relay,
    // the contactor and the time relays): the wires beyond a coil have no source of their own,
    // and when a button opens the circuit of a coil that still carries current its flyback
    // voltage through the leakage of the open contacts (4 kV for a few microseconds, a mean
    // square the 10 ms detector keeps for about 150 ms) lit the wires of the coil as if they
    // were supplied (issues 445 and 447).
    let adjacency = device_adjacency(specs, mode, node_count, false, false);
    let mut sources = HashSet::new();
    let mut neutrals = HashSet::new();
    // The minus terminals of the DC sources.
    let mut negatives = HashSet::new();
    for spec in specs {
        match spec.model {
            DeviceModel::DcVoltageSource { .. } => {
                sources.insert(spec.terminals.pin1);
                if dc_sources.contains(&spec.component_id) {
                    negatives.insert(spec.terminals.pin2);
                }
            }
            DeviceModel::ThreePhaseSource { windings, star, .. } => {
                sources.insert(windings[0].pin1);
                if star {
                    neutrals.insert(windings[0].pin2);
                }
            }
            DeviceModel::FrequencyConverter {
                outputs,
                enabled: true,
                ..
            } => {
                sources.extend(outputs.map(|output| output.pin1));
            }
            _ => {}
        }
    }

    let mut references = HashMap::new();
    let mut visited = HashSet::new();
    for start in island.node_indices.iter().copied() {
        if !sources.contains(&start) || !visited.insert(start) {
            continue;
        }
        let mut group = vec![start];
        let mut index = 0;
        while let Some(&node) = group.get(index) {
            group.extend(
                adjacency[node]
                    .iter()
                    .copied()
                    .filter(|node| visited.insert(*node)),
            );
            index += 1;
        }
        let domain = solver_domains[&start];
        let mut group_neutrals = group.iter().copied().filter(|node| neutrals.contains(node));
        let only_neutral = group_neutrals
            .next()
            .filter(|_| group_neutrals.next().is_none());
        let reference = if island.reference_kind
            == Some(crate::netlist::ReferenceKind::ExplicitMarker)
            && solver_domains.get(&island_reference) == Some(&domain)
        {
            island_reference
        } else {
            // Without a marker or a neutral, zero volts is the minus of a DC supply: of sources
            // in series, the minus that is not another source's plus (issue 515).
            let minus = group
                .iter()
                .copied()
                .filter(|node| negatives.contains(node) && solver_domains[node] == domain)
                .min_by_key(|node| (sources.contains(node), *node));
            only_neutral.or(minus).unwrap_or(domain)
        };
        references.extend(group.into_iter().map(|node| (node, reference)));
    }
    references
}

/// The nodes that only the open resistance of a contact connects to a live terminal (issue 483).
/// The solver puts a voltage on them (a diode behind an open contact passes one half wave of the
/// leak and the node floats on the other), but nothing supplies them, so their wires report 0 V.
/// Neutral and minus terminals keep their reading, and so does anything that holds charge.
fn leak_fed_nodes(specs: &[&DeviceSpec], mode: SolveMode<'_>, node_count: usize) -> Vec<usize> {
    let mut live = Vec::new();
    // Return terminals end the walk; held nodes (capacitors) keep their reading but pass it on.
    let mut returns = HashSet::new();
    let mut held = HashSet::new();
    let mut parts = Vec::new();
    let mut closed = Vec::new();
    let mut leaks = Vec::new();
    for &spec in specs {
        match spec.model {
            DeviceModel::DcVoltageSource { .. } => {
                live.push(spec.terminals.pin1);
                returns.insert(spec.terminals.pin2);
                continue;
            }
            DeviceModel::ThreePhaseSource { windings, star, .. } => {
                live.extend(windings.map(|winding| winding.pin1));
                if star {
                    returns.insert(windings[0].pin2);
                }
                continue;
            }
            DeviceModel::FrequencyConverter {
                outputs, enabled, ..
            } => {
                if enabled {
                    live.extend(outputs.map(|output| output.pin1));
                }
            }
            // The secondaries of a transformer supply what is wired to them.
            DeviceModel::Windings(crate::devices::WindingNetwork::Transformer {
                windings, ..
            }) => {
                live.extend(windings[3..].iter().map(|winding| winding.terminals.pin1));
                continue;
            }
            DeviceModel::Capacitor { .. } => {
                held.extend([spec.terminals.pin1, spec.terminals.pin2]);
            }
            // The poles of a linked contact and of a contactor are taken by their state: the
            // device paths of the solver list an open pole that leaks as a path too.
            DeviceModel::DrivenContact { poles, .. } => {
                let picked = control_state(spec, mode).0 == RelayContactState::Picked;
                for pole in poles.iter().flatten() {
                    if pole.closed_when_active == picked {
                        closed.push(pole.terminals);
                    } else if pole.open_resistance.is_some() {
                        leaks.push(pole.terminals);
                    }
                }
                continue;
            }
            DeviceModel::Contactor { poles, .. } => {
                let picked = mode
                    .states()
                    .and_then(|states| states.relays.get(&spec.component_id))
                    .is_some_and(|relay| relay.state == RelayContactState::Picked);
                for pole in poles.as_slice() {
                    if pole.closed_when_active == picked {
                        closed.push(pole.terminals);
                    } else if pole.open_resistance.is_some() {
                        leaks.push(pole.terminals);
                    }
                }
                continue;
            }
            _ => {}
        }
        parts.push(spec);
    }
    if leaks.is_empty() {
        return Vec::new();
    }
    let mut adjacency = device_adjacency(&parts, mode, node_count, false, false);
    for terminals in closed {
        adjacency[terminals.pin1].push(terminals.pin2);
        adjacency[terminals.pin2].push(terminals.pin1);
    }
    let reached = |adjacency: &[Vec<usize>]| {
        let mut visited: HashSet<usize> = live.iter().copied().collect();
        let mut stack = live.clone();
        while let Some(node) = stack.pop() {
            // A neutral or minus terminal is a return, not a supply: the walk ends there, or
            // every lamp on it would lead back into the branches behind the open contacts.
            // (The minus of one battery may be the plus of the next: a supply goes on.)
            if returns.contains(&node) && !live.contains(&node) {
                continue;
            }
            for &next in &adjacency[node] {
                if visited.insert(next) {
                    stack.push(next);
                }
            }
        }
        visited
    };
    let supplied = reached(&adjacency);
    for terminals in leaks {
        adjacency[terminals.pin1].push(terminals.pin2);
        adjacency[terminals.pin2].push(terminals.pin1);
    }
    reached(&adjacency)
        .into_iter()
        .filter(|node| !supplied.contains(node) && !returns.contains(node) && !held.contains(node))
        .collect()
}

fn build_device_specs(
    schematic: &Schematic,
    netlist: &Netlist,
    mode: SolveMode<'_>,
) -> Result<Vec<DeviceSpec>, Vec<Diagnostic>> {
    let pin_to_node = &netlist.pin_nodes;

    let mut components = schematic.components.iter().collect::<Vec<_>>();
    components.sort_by(|left, right| left.id().as_str().cmp(right.id().as_str()));
    let mut specs = Vec::with_capacity(components.len());
    let mut diagnostics = Vec::new();
    for component in components {
        let node_for_pin = |pin_id| {
            pin_to_node
                .get(&PinRef {
                    component_id: component.id().clone(),
                    pin_id,
                })
                .copied()
        };
        let (primary_pin1, primary_pin2) = if matches!(
            component,
            ComponentSpec::BjtNpn { .. } | ComponentSpec::BjtPnp { .. }
        ) {
            (PinId::Base, PinId::Emitter)
        } else if matches!(component, ComponentSpec::Diode { .. }) {
            (PinId::Anode, PinId::Cathode)
        } else if matches!(component, ComponentSpec::ThreePhaseSourceStar { .. }) {
            (PinId::L1, PinId::N)
        } else if matches!(component, ComponentSpec::ThreePhaseSourceDelta { .. }) {
            (PinId::L1, PinId::L2)
        } else if matches!(component, ComponentSpec::Wattmeter { .. }) {
            (PinId::V1, PinId::V2)
        } else if matches!(component, ComponentSpec::RelaySpdt { .. }) {
            (PinId::CoilPositive, PinId::CoilNegative)
        } else if matches!(
            component,
            ComponentSpec::ControlCoil { .. }
                | ComponentSpec::TimeRelayCoil { .. }
                | ComponentSpec::Contactor { .. }
                | ComponentSpec::ContactorThreePole { .. }
                | ComponentSpec::RelayOnDelay { .. }
                | ComponentSpec::RelayOffDelay { .. }
                | ComponentSpec::RelayPulseOn { .. }
                | ComponentSpec::RelayPulseOff { .. }
                | ComponentSpec::RelayOnOffDelay { .. }
                | ComponentSpec::RelayFlasher { .. }
                | ComponentSpec::RelayStarDelta { .. }
                | ComponentSpec::RelayControlOffDelay { .. }
                | ComponentSpec::RelayControlPulse { .. }
        ) {
            (PinId::A1, PinId::A2)
        } else if component.is_driven_contact() {
            let other = if matches!(component, ComponentSpec::DrivenContactNc { .. }) {
                PinId::NormallyClosed
            } else {
                PinId::NormallyOpen
            };
            (PinId::Common, other)
        } else if matches!(
            component,
            ComponentSpec::BreakerThreePole { .. }
                | ComponentSpec::ThermalOverloadThreePole { .. }
                | ComponentSpec::RcdTwoPole { .. }
                | ComponentSpec::RcdFourPole { .. }
        ) {
            (PinId::L1, PinId::T1)
        } else if matches!(component, ComponentSpec::InductionMotorThreePhase { .. }) {
            (PinId::U1, PinId::U2)
        } else if matches!(component, ComponentSpec::TransformerThreePhase { .. }) {
            (PinId::P1a, PinId::P1b)
        } else if matches!(component, ComponentSpec::ThreePhaseLoadStar { .. }) {
            (PinId::L1, PinId::N)
        } else if matches!(component, ComponentSpec::ThreePhaseLoadDelta { .. }) {
            (PinId::L1, PinId::L2)
        } else if matches!(
            component,
            ComponentSpec::LimitSwitch { .. }
                | ComponentSpec::EmergencyStop { .. }
                | ComponentSpec::KeySwitch { .. }
                | ComponentSpec::Lamp { .. }
                | ComponentSpec::Indicator { .. }
                | ComponentSpec::Solenoid { .. }
                | ComponentSpec::Valve { .. }
                | ComponentSpec::Buzzer { .. }
        ) {
            (PinId::P, PinId::N)
        } else if matches!(
            component,
            ComponentSpec::SelectorSwitch { .. }
                | ComponentSpec::SwitchChangeover { .. }
                | ComponentSpec::PushButtonChangeover { .. }
        ) {
            (PinId::Com, PinId::Throw1)
        } else if matches!(component, ComponentSpec::FrequencyConverter { .. }) {
            (PinId::InP, PinId::InN)
        } else if matches!(
            component,
            ComponentSpec::Led { .. } | ComponentSpec::ZenerDiode { .. }
        ) {
            (PinId::P, PinId::N)
        } else if matches!(component, ComponentSpec::MosfetN { .. }) {
            (PinId::D, PinId::S)
        } else if matches!(component, ComponentSpec::OperationalAmplifier { .. }) {
            (PinId::Out, PinId::Ref)
        } else if matches!(component, ComponentSpec::EarthElectrode { .. }) {
            (PinId::Pe, PinId::Pe)
        } else if matches!(component, ComponentSpec::ExposedPart { .. }) {
            (PinId::Ep, PinId::Ep)
        } else if matches!(component, ComponentSpec::InductionMotorThreeTerminal { .. }) {
            (PinId::Pe, PinId::Pe)
        } else {
            (PinId::Pin1, PinId::Pin2)
        };
        let (Some(pin1), Some(pin2)) = (node_for_pin(primary_pin1), node_for_pin(primary_pin2))
        else {
            diagnostics.push(component_diagnostic(
                DiagnosticCode::InvalidGeometry,
                component.id(),
            ));
            continue;
        };
        // The earth devices have one pin and a second terminal that is not a pin: the electrode
        // reaches the earth node, the exposed part the reference of its island.
        let pin2 = match component {
            ComponentSpec::EarthElectrode { .. } => netlist.earth_node.unwrap_or(pin1),
            ComponentSpec::ExposedPart { .. }
            | ComponentSpec::InductionMotorThreeTerminal { .. } => netlist
                .islands
                .iter()
                .find(|island| island.node_indices.contains(&pin1))
                .and_then(|island| island.reference_node)
                .unwrap_or(pin1),
            _ => pin2,
        };
        let terminals = Terminals { pin1, pin2 };

        let model = match component {
            ComponentSpec::BjtNpn { parameters, .. } | ComponentSpec::BjtPnp { parameters, .. } => {
                let Some(collector_node) = node_for_pin(PinId::Collector) else {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidGeometry,
                        component.id(),
                    ));
                    continue;
                };
                DeviceModel::Bjt {
                    collector_node,
                    pnp: matches!(component, ComponentSpec::BjtPnp { .. }),
                    saturation_current_amps: parameters.saturation_current_amps,
                    forward_beta: parameters.forward_beta,
                    reverse_beta: parameters.reverse_beta,
                }
            }
            ComponentSpec::Diode { parameters, .. } => DeviceModel::Diode {
                saturation_current_amps: parameters.saturation_current_amps,
                emission_coefficient: parameters.emission_coefficient,
            },
            ComponentSpec::Resistor { parameters, .. } => DeviceModel::Resistor {
                resistance_ohms: parameters.resistance_ohms,
            },
            ComponentSpec::EarthElectrode { parameters, .. } => DeviceModel::Resistor {
                resistance_ohms: parameters.earth_resistance_ohms,
            },
            // A fixed 1 gigaohm to the reference of its island keeps an unbonded frame from
            // being a floating net (docs/contracts/stage-13-protection-and-safety.md 7.1).
            ComponentSpec::ExposedPart { .. } => DeviceModel::ExposedPart {
                earth_joined: netlist
                    .islands
                    .iter()
                    .find(|island| island.node_indices.contains(&pin1))
                    .is_some_and(|island| {
                        island.reference_kind == Some(crate::netlist::ReferenceKind::ExplicitMarker)
                    }),
            },
            ComponentSpec::Voltmeter { parameters, .. } => DeviceModel::Resistor {
                resistance_ohms: parameters.input_resistance_ohms,
            },
            ComponentSpec::Ammeter { parameters, .. } => DeviceModel::Resistor {
                resistance_ohms: parameters.burden_resistance_ohms,
            },
            ComponentSpec::AcVoltmeter { parameters, .. } => DeviceModel::Resistor {
                resistance_ohms: parameters.input_resistance_ohms,
            },
            ComponentSpec::AcAmmeter { parameters, .. } => DeviceModel::Resistor {
                resistance_ohms: parameters.burden_resistance_ohms,
            },
            ComponentSpec::Wattmeter { parameters, .. } => {
                let (Some(i1), Some(i2)) = (node_for_pin(PinId::I1), node_for_pin(PinId::I2))
                else {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidGeometry,
                        component.id(),
                    ));
                    continue;
                };
                DeviceModel::Wattmeter {
                    current_terminals: Terminals { pin1: i1, pin2: i2 },
                    input_resistance_ohms: parameters.input_resistance_ohms,
                    burden_resistance_ohms: parameters.burden_resistance_ohms,
                }
            }
            ComponentSpec::DcVoltageSource { parameters, .. } => {
                if parameters.internal_resistance_ohms == 0.0 && pin1 == pin2 {
                    diagnostics.push(Diagnostic::error(
                        DiagnosticCode::ShortCircuit,
                        vec![
                            DiagnosticReference::Component {
                                component_id: component.id().clone(),
                            },
                            DiagnosticReference::pin(component.id().clone(), PinId::Pin1),
                            DiagnosticReference::pin(component.id().clone(), PinId::Pin2),
                        ],
                    ));
                }
                DeviceModel::DcVoltageSource {
                    voltage_volts: parameters.voltage_volts,
                    internal_resistance_ohms: parameters.internal_resistance_ohms,
                }
            }
            ComponentSpec::AcVoltageSource { id, parameters, .. } => {
                if parameters.internal_resistance_ohms == 0.0 && pin1 == pin2 {
                    diagnostics.push(Diagnostic::error(
                        DiagnosticCode::ShortCircuit,
                        vec![
                            DiagnosticReference::Component {
                                component_id: component.id().clone(),
                            },
                            DiagnosticReference::pin(component.id().clone(), PinId::Pin1),
                            DiagnosticReference::pin(component.id().clone(), PinId::Pin2),
                        ],
                    ));
                }
                let (phase, phase_step_fraction) = match mode {
                    SolveMode::OperatingPoint => (AccumulatedPhase::default(), 0.0),
                    SolveMode::InitialState(states) => (
                        states.ac_source_phases.get(id).copied().unwrap_or_default(),
                        states.ac_source_step_fraction,
                    ),
                    SolveMode::Transient {
                        states,
                        phase_advance_fraction,
                        ..
                    } => (
                        states.ac_source_phases.get(id).copied().unwrap_or_default(),
                        phase_advance_fraction,
                    ),
                };
                let Some(voltage_volts) = phase.instantaneous_voltage(
                    parameters.voltage_rms_volts,
                    parameters.frequency_hz,
                    parameters.phase_offset_degrees,
                    phase_step_fraction,
                ) else {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidParameter,
                        component.id(),
                    ));
                    continue;
                };
                DeviceModel::DcVoltageSource {
                    voltage_volts,
                    internal_resistance_ohms: parameters.internal_resistance_ohms,
                }
            }
            ComponentSpec::ThreePhaseSourceStar { id, .. }
            | ComponentSpec::ThreePhaseSourceDelta { id, .. } => {
                let star = matches!(component, ComponentSpec::ThreePhaseSourceStar { .. });
                let (phase_rms, frequency_hz, phase_offset_degrees, reversed_sequence, resistance) =
                    match component {
                        ComponentSpec::ThreePhaseSourceStar { parameters, .. } => (
                            parameters.phase_voltage_rms_volts,
                            parameters.frequency_hz,
                            parameters.phase_offset_degrees,
                            parameters.reversed_sequence,
                            parameters.internal_resistance_ohms,
                        ),
                        ComponentSpec::ThreePhaseSourceDelta { parameters, .. } => (
                            parameters.line_voltage_rms_volts,
                            parameters.frequency_hz,
                            parameters.phase_offset_degrees,
                            parameters.reversed_sequence,
                            parameters.internal_resistance_ohms,
                        ),
                        _ => unreachable!(),
                    };
                let (phase, phase_step_fraction) = match mode {
                    SolveMode::OperatingPoint => (AccumulatedPhase::default(), 0.0),
                    SolveMode::InitialState(states) => (
                        states.ac_source_phases.get(id).copied().unwrap_or_default(),
                        states.ac_source_step_fraction,
                    ),
                    SolveMode::Transient {
                        states,
                        phase_advance_fraction,
                        ..
                    } => (
                        states.ac_source_phases.get(id).copied().unwrap_or_default(),
                        phase_advance_fraction,
                    ),
                };
                let phase_offsets = if reversed_sequence == 0.0 {
                    [0.0, -120.0, 120.0]
                } else {
                    [0.0, 120.0, -120.0]
                };
                let mut winding_voltages = [0.0; 3];
                let mut phase_is_valid = true;
                for (index, phase_offset) in phase_offsets.into_iter().enumerate() {
                    match phase.instantaneous_voltage(
                        phase_rms,
                        frequency_hz,
                        phase_offset_degrees + phase_offset,
                        phase_step_fraction,
                    ) {
                        Some(voltage) => winding_voltages[index] = voltage,
                        None => phase_is_valid = false,
                    }
                }
                let (winding_pins, star) = if star {
                    (
                        [
                            (PinId::L1, PinId::N),
                            (PinId::L2, PinId::N),
                            (PinId::L3, PinId::N),
                        ],
                        true,
                    )
                } else {
                    (
                        [
                            (PinId::L1, PinId::L2),
                            (PinId::L2, PinId::L3),
                            (PinId::L3, PinId::L1),
                        ],
                        false,
                    )
                };
                let windings = winding_pins.map(|(first, second)| {
                    match (node_for_pin(first), node_for_pin(second)) {
                        (Some(pin1), Some(pin2)) => Some(Terminals { pin1, pin2 }),
                        _ => None,
                    }
                });
                let [Some(winding1), Some(winding2), Some(winding3)] = windings else {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidGeometry,
                        component.id(),
                    ));
                    continue;
                };
                if !phase_is_valid {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidParameter,
                        component.id(),
                    ));
                    continue;
                }
                let windings = [winding1, winding2, winding3];
                if resistance == 0.0 {
                    let source_pins = if star {
                        &[PinId::L1, PinId::L2, PinId::L3, PinId::N][..]
                    } else {
                        &[PinId::L1, PinId::L2, PinId::L3][..]
                    };
                    let mut references = Vec::new();
                    let mut shorted_nodes = BTreeSet::new();
                    for pin in source_pins {
                        let node = node_for_pin(*pin).expect("source winding pin has a node");
                        if source_pins
                            .iter()
                            .any(|other| other != pin && node_for_pin(*other) == Some(node))
                        {
                            references.push(DiagnosticReference::pin(id.clone(), *pin));
                            shorted_nodes.insert(node);
                        }
                    }
                    if !shorted_nodes.is_empty() {
                        references.push(DiagnosticReference::Component {
                            component_id: id.clone(),
                        });
                        for node in shorted_nodes {
                            references.extend(
                                netlist.nodes[node]
                                    .wire_ids
                                    .iter()
                                    .cloned()
                                    .map(|wire_id| DiagnosticReference::Wire { wire_id }),
                            );
                        }
                        diagnostics
                            .push(Diagnostic::error(DiagnosticCode::ShortCircuit, references));
                    }
                }
                DeviceModel::ThreePhaseSource {
                    windings,
                    winding_voltages,
                    internal_resistance_ohms: resistance,
                    star,
                }
            }
            ComponentSpec::Led { parameters, .. } => DeviceModel::Led {
                saturation_current_amps: parameters.saturation_current_amps,
                ideality_factor: parameters.ideality_factor,
                lit_current_amps: parameters.lit_current_amps,
            },
            ComponentSpec::ZenerDiode { parameters, .. } => DeviceModel::Zener {
                saturation_current_amps: parameters.saturation_current_amps,
                ideality_factor: parameters.ideality_factor,
                breakdown_volts: parameters.breakdown_volts,
                breakdown_resistance_ohms: parameters.breakdown_resistance_ohms,
            },
            ComponentSpec::MosfetN { parameters, .. } => {
                let Some(gate_node) = node_for_pin(PinId::G) else {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidGeometry,
                        component.id(),
                    ));
                    continue;
                };
                DeviceModel::Mosfet {
                    gate_node,
                    threshold_volts: parameters.threshold_volts,
                    gain: parameters.gain_amps_per_volt_squared,
                }
            }
            ComponentSpec::OperationalAmplifier { parameters, .. } => {
                let (Some(plus_node), Some(minus_node)) =
                    (node_for_pin(PinId::Plus), node_for_pin(PinId::Minus))
                else {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidGeometry,
                        component.id(),
                    ));
                    continue;
                };
                DeviceModel::OpAmp {
                    plus_node,
                    minus_node,
                    open_loop_gain: parameters.open_loop_gain,
                    limit_volts: parameters.limit_volts,
                    output_resistance_ohms: parameters.output_resistance_ohms,
                }
            }
            ComponentSpec::FrequencyConverter { id, parameters, .. } => {
                let (phase, phase_step_fraction) = match mode {
                    SolveMode::OperatingPoint => (AccumulatedPhase::default(), 0.0),
                    SolveMode::InitialState(states) => (
                        states.ac_source_phases.get(id).copied().unwrap_or_default(),
                        states.ac_source_step_fraction,
                    ),
                    SolveMode::Transient {
                        states,
                        phase_advance_fraction,
                        ..
                    } => (
                        states.ac_source_phases.get(id).copied().unwrap_or_default(),
                        phase_advance_fraction,
                    ),
                };
                // The three outputs share one phase, accumulated from step zero, at 0, -120 and
                // +120 degrees.
                let voltages: Option<Vec<f64>> = [0.0, -120.0, 120.0]
                    .into_iter()
                    .map(|offset| {
                        phase.instantaneous_voltage(
                            parameters.output_rms_volts,
                            parameters.frequency_hz,
                            offset,
                            phase_step_fraction,
                        )
                    })
                    .collect();
                let Some(winding_voltages) =
                    voltages.and_then(|voltages| <[f64; 3]>::try_from(voltages).ok())
                else {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidParameter,
                        component.id(),
                    ));
                    continue;
                };
                let output_nodes = [PinId::U, PinId::V, PinId::W]
                    .map(|pin| node_for_pin(pin).zip(node_for_pin(PinId::Neutral)));
                let [Some((u, neutral)), Some((v, _)), Some((w, _))] = output_nodes else {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidGeometry,
                        component.id(),
                    ));
                    continue;
                };
                DeviceModel::FrequencyConverter {
                    input_resistance: parameters.input_resistance_ohms,
                    outputs: [
                        Terminals {
                            pin1: u,
                            pin2: neutral,
                        },
                        Terminals {
                            pin1: v,
                            pin2: neutral,
                        },
                        Terminals {
                            pin1: w,
                            pin2: neutral,
                        },
                    ],
                    winding_voltages,
                    output_resistance: parameters.output_resistance_ohms,
                    enabled: mode
                        .states()
                        .and_then(|states| states.converters.get(id))
                        .copied()
                        .unwrap_or(false),
                }
            }
            ComponentSpec::Capacitor { parameters, .. } => DeviceModel::Capacitor {
                capacitance_farads: parameters.capacitance_farads,
                initial_voltage_volts: parameters.initial_voltage_volts,
            },
            ComponentSpec::Inductor { parameters, .. } => DeviceModel::Inductor {
                inductance_henries: parameters.inductance_henries,
                initial_current_amps: parameters.initial_current_amps,
            },
            ComponentSpec::RelaySpdt { parameters, .. } => {
                let (Some(common_node), Some(normally_open_node), Some(normally_closed_node)) = (
                    node_for_pin(PinId::Common),
                    node_for_pin(PinId::NormallyOpen),
                    node_for_pin(PinId::NormallyClosed),
                ) else {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidGeometry,
                        component.id(),
                    ));
                    continue;
                };
                DeviceModel::RelaySpdt {
                    coil_resistance_ohms: parameters.coil_resistance_ohms,
                    coil_inductance_henries: parameters.coil_inductance_henries,
                    closed_contact_resistance_ohms: parameters.closed_contact_resistance_ohms,
                    common_node,
                    normally_open_node,
                    normally_closed_node,
                }
            }
            ComponentSpec::ControlCoil { parameters, .. } => DeviceModel::ControlCoil {
                coil_resistance_ohms: parameters.coil_resistance_ohms,
                coil_inductance_henries: parameters.coil_inductance_henries,
            },
            ComponentSpec::DrivenContactNo { parameters, .. }
            | ComponentSpec::DrivenContactNc { parameters, .. }
            | ComponentSpec::DrivenContactChangeover { parameters, .. } => {
                let poles = [
                    ("normally_open", PinId::NormallyOpen, true),
                    ("normally_closed", PinId::NormallyClosed, false),
                ]
                .map(|(id, other, closed_when_active)| {
                    let group = PinGroup {
                        id,
                        pins: [PinId::Common, other],
                    };
                    group.resolve(node_for_pin).map(|terminals| LinkedPole {
                        group,
                        terminals,
                        closed_when_active,
                        open_resistance: component
                            .driver_coil_id()
                            .is_some()
                            .then_some(POWER_CONTACT_OPEN_RESISTANCE_OHMS),
                    })
                });
                DeviceModel::DrivenContact {
                    resistance: parameters.closed_contact_resistance_ohms,
                    poles,
                }
            }
            ComponentSpec::BreakerThreePole { parameters, .. } => {
                let Some(poles) = resolve_power_poles(node_for_pin) else {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidGeometry,
                        component.id(),
                    ));
                    continue;
                };
                DeviceModel::Breaker {
                    resistance: parameters.closed_contact_resistance_ohms,
                    poles,
                    initially_closed: parameters.initial_closed == Some(1.0),
                    reports_dose: parameters.thermal_magnetic(),
                }
            }
            ComponentSpec::RcdTwoPole { parameters, .. }
            | ComponentSpec::RcdFourPole { parameters, .. } => {
                let groups: &[crate::pin_groups::PinGroup] =
                    if matches!(component, ComponentSpec::RcdTwoPole { .. }) {
                        &crate::pin_groups::RCD_TWO_POLES
                    } else {
                        &crate::pin_groups::RCD_FOUR_POLES
                    };
                let resolved = groups
                    .iter()
                    .map(|group| {
                        group.resolve(node_for_pin).map(|terminals| LinkedPole {
                            group: *group,
                            terminals,
                            closed_when_active: true,
                            open_resistance: None,
                        })
                    })
                    .collect::<Option<Vec<_>>>();
                let Some(resolved) = resolved else {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidGeometry,
                        component.id(),
                    ));
                    continue;
                };
                // The unused poles of a two-pole device repeat the first and are never read.
                let poles = std::array::from_fn(|index| resolved[index.min(resolved.len() - 1)]);
                DeviceModel::Rcd {
                    resistance: parameters.closed_contact_resistance_ohms,
                    poles,
                    pole_count: resolved.len(),
                    initially_closed: parameters.initial_closed == Some(1.0),
                }
            }
            ComponentSpec::ThermalOverloadThreePole { parameters, .. } => {
                let (Some(poles), Some(auxiliaries)) = (
                    resolve_power_poles(node_for_pin),
                    resolve_auxiliaries(node_for_pin),
                ) else {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidGeometry,
                        component.id(),
                    ));
                    continue;
                };
                DeviceModel::Overload {
                    poles,
                    auxiliaries,
                    sense_resistance: parameters.sense_resistance_ohms,
                    contact_resistance: parameters.closed_contact_resistance_ohms,
                }
            }
            // A time relay coil has no contacts of its own.
            ComponentSpec::TimeRelayCoil { parameters, .. } => DeviceModel::TimeRelay {
                coil_resistance: parameters.coil_resistance_ohms,
                contact_resistance: 1.0,
                poles: None,
                independent: false,
                control: None,
            },
            ComponentSpec::RelayOnDelay { .. }
            | ComponentSpec::RelayOffDelay { .. }
            | ComponentSpec::RelayPulseOn { .. }
            | ComponentSpec::RelayPulseOff { .. }
            | ComponentSpec::RelayOnOffDelay { .. }
            | ComponentSpec::RelayFlasher { .. }
            | ComponentSpec::RelayStarDelta { .. }
            | ComponentSpec::RelayControlOffDelay { .. }
            | ComponentSpec::RelayControlPulse { .. } => {
                let (coil_resistance, contact_resistance) = match component {
                    ComponentSpec::RelayOnDelay { parameters, .. }
                    | ComponentSpec::RelayOffDelay { parameters, .. } => (
                        parameters.coil_resistance_ohms,
                        parameters.closed_resistance_ohms,
                    ),
                    ComponentSpec::RelayPulseOn { parameters, .. }
                    | ComponentSpec::RelayPulseOff { parameters, .. } => (
                        parameters.coil_resistance_ohms,
                        parameters.closed_resistance_ohms,
                    ),
                    ComponentSpec::RelayControlOffDelay { parameters, .. } => (
                        parameters.coil_resistance_ohms,
                        parameters.closed_resistance_ohms,
                    ),
                    ComponentSpec::RelayControlPulse { parameters, .. } => (
                        parameters.coil_resistance_ohms,
                        parameters.closed_resistance_ohms,
                    ),
                    ComponentSpec::RelayStarDelta { parameters, .. } => (
                        parameters.coil_resistance_ohms,
                        parameters.closed_resistance_ohms,
                    ),
                    ComponentSpec::RelayFlasher { parameters, .. } => (
                        parameters.coil_resistance_ohms,
                        parameters.closed_resistance_ohms,
                    ),
                    ComponentSpec::RelayOnOffDelay { parameters, .. } => (
                        parameters.coil_resistance_ohms,
                        parameters.closed_resistance_ohms,
                    ),
                    _ => unreachable!(),
                };
                let independent = matches!(component, ComponentSpec::RelayStarDelta { .. });
                let groups = if independent {
                    [
                        PinGroup {
                            id: "star",
                            pins: [PinId::Star1, PinId::Star2],
                        },
                        PinGroup {
                            id: "delta",
                            pins: [PinId::Delta1, PinId::Delta2],
                        },
                    ]
                } else {
                    [
                        PinGroup {
                            id: "no",
                            pins: [PinId::TimerNo1, PinId::TimerNo2],
                        },
                        PinGroup {
                            id: "nc",
                            pins: [PinId::TimerNc1, PinId::TimerNc2],
                        },
                    ]
                };
                let Some(poles) = resolve_linked_auxiliaries(groups, node_for_pin) else {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidGeometry,
                        component.id(),
                    ));
                    continue;
                };
                let control_resistance = match component {
                    ComponentSpec::RelayControlOffDelay { parameters, .. } => {
                        Some(parameters.control_resistance_ohms)
                    }
                    ComponentSpec::RelayControlPulse { parameters, .. } => {
                        Some(parameters.control_resistance_ohms)
                    }
                    _ => None,
                };
                let control = match control_resistance {
                    None => None,
                    Some(resistance) => {
                        let group = PinGroup {
                            id: "control",
                            pins: [PinId::B1, PinId::A2],
                        };
                        let Some(terminals) = group.resolve(node_for_pin) else {
                            diagnostics.push(component_diagnostic(
                                DiagnosticCode::InvalidGeometry,
                                component.id(),
                            ));
                            continue;
                        };
                        Some((terminals, resistance))
                    }
                };
                DeviceModel::TimeRelay {
                    coil_resistance,
                    contact_resistance,
                    poles: Some(poles),
                    independent,
                    control,
                }
            }
            ComponentSpec::Contactor { .. } | ComponentSpec::ContactorThreePole { .. } => {
                let (coil_resistance, coil_inductance, closed_resistance) = match component {
                    ComponentSpec::Contactor { parameters, .. } => (
                        parameters.coil_resistance_ohms,
                        parameters.coil_inductance_henries,
                        parameters.closed_contact_resistance_ohms,
                    ),
                    ComponentSpec::ContactorThreePole { parameters, .. } => (
                        parameters.coil_resistance_ohms,
                        parameters.coil_inductance_henries,
                        parameters.closed_contact_resistance_ohms,
                    ),
                    _ => unreachable!(),
                };
                let Some(auxiliary_poles) = resolve_auxiliaries(node_for_pin) else {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidGeometry,
                        component.id(),
                    ));
                    continue;
                };
                let poles = if matches!(component, ComponentSpec::ContactorThreePole { .. }) {
                    let Some(mut power_poles) = resolve_power_poles(node_for_pin) else {
                        diagnostics.push(component_diagnostic(
                            DiagnosticCode::InvalidGeometry,
                            component.id(),
                        ));
                        continue;
                    };
                    for pole in &mut power_poles {
                        pole.open_resistance = Some(POWER_CONTACT_OPEN_RESISTANCE_OHMS);
                    }
                    let [p1, p2, p3] = power_poles;
                    ContactorPoles::PowerAndAuxiliaries([
                        p1,
                        p2,
                        p3,
                        auxiliary_poles[0],
                        auxiliary_poles[1],
                    ])
                } else {
                    ContactorPoles::Auxiliaries(auxiliary_poles)
                };
                DeviceModel::Contactor {
                    coil_resistance_ohms: coil_resistance,
                    coil_inductance_henries: coil_inductance,
                    closed_contact_resistance_ohms: closed_resistance,
                    poles,
                }
            }
            ComponentSpec::SelectorSwitch { parameters, .. }
            | ComponentSpec::SwitchChangeover { parameters, .. }
            | ComponentSpec::PushButtonChangeover { parameters, .. } => {
                let Some(pin) = node_for_pin(PinId::Throw2) else {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidGeometry,
                        component.id(),
                    ));
                    continue;
                };
                let selected = match component {
                    // Left, centre (none) or right.
                    ComponentSpec::SelectorSwitch { .. } => match parameters.initial_position {
                        Some(0.0) => Some(0),
                        Some(2.0) => Some(1),
                        _ => None,
                    },
                    // The change-over switch is on throw 1 (left, 0) or throw 2 (right, 1).
                    ComponentSpec::SwitchChangeover { .. } => {
                        Some(usize::from(parameters.initial_position == Some(1.0)))
                    }
                    // The change-over push button joins throw 1 (normally open) while pressed
                    // and throw 2 (normally closed) while released, never both.
                    _ => Some(usize::from(parameters.initial_position != Some(1.0))),
                };
                DeviceModel::Selector {
                    throws: [terminals, Terminals { pin1, pin2: pin }],
                    selected,
                    resistance: parameters.closed_resistance_ohms,
                }
            }
            ComponentSpec::Lamp { parameters, .. } => DeviceModel::Indicator {
                resistance_ohms: parameters.resistance_ohms,
                rule: IndicatorRule::LampPower,
            },
            ComponentSpec::Indicator { parameters, .. } => DeviceModel::Indicator {
                resistance_ohms: parameters.resistance_ohms,
                rule: IndicatorRule::IndicatorVoltage(parameters.threshold_volts),
            },
            ComponentSpec::Buzzer { parameters, .. } => DeviceModel::Indicator {
                resistance_ohms: parameters.resistance_ohms,
                rule: IndicatorRule::BuzzerVoltage(parameters.threshold_volts),
            },
            // A series R and L with a pull-in detector: the coil of a contactor without contacts.
            ComponentSpec::Solenoid { parameters, .. }
            | ComponentSpec::Valve { parameters, .. } => DeviceModel::Contactor {
                coil_resistance_ohms: parameters.resistance_ohms,
                coil_inductance_henries: parameters.inductance_henries,
                closed_contact_resistance_ohms: 1.0,
                poles: ContactorPoles::None,
            },
            ComponentSpec::LimitSwitch { parameters, .. }
            | ComponentSpec::EmergencyStop { parameters, .. } => DeviceModel::Resistor {
                resistance_ohms: parameters.closed_resistance_ohms,
            },
            ComponentSpec::KeySwitch { parameters, .. } => DeviceModel::Resistor {
                resistance_ohms: parameters.closed_resistance_ohms,
            },
            ComponentSpec::SwitchSpst { parameters, .. } => DeviceModel::Resistor {
                resistance_ohms: parameters.closed_resistance_ohms,
            },
            ComponentSpec::PushButtonNo { parameters, .. }
            | ComponentSpec::PushButtonNc { parameters, .. } => DeviceModel::Resistor {
                resistance_ohms: parameters.closed_resistance_ohms,
            },
            ComponentSpec::Fuse { parameters, .. } => DeviceModel::Fuse {
                intact_resistance_ohms: parameters.intact_resistance_ohms,
            },
            ComponentSpec::PmdcMotor { parameters, .. } => DeviceModel::PmdcMotor {
                armature_resistance_ohms: parameters.armature_resistance_ohms,
                armature_inductance_henries: parameters.armature_inductance_henries,
                motor_constant_newton_meters_per_amp: parameters
                    .motor_constant_newton_meters_per_amp,
                rotor_inertia_kilogram_meters_squared: parameters
                    .rotor_inertia_kilogram_meters_squared,
                viscous_friction_newton_meter_seconds_per_radian: parameters
                    .viscous_friction_newton_meter_seconds_per_radian,
                load_torque_newton_meters: parameters.load_torque_newton_meters,
                initial_angular_velocity_radians_per_second: parameters
                    .initial_angular_velocity_radians_per_second
                    .unwrap_or(0.0),
                initial_armature_current_amps: parameters.initial_armature_current_amps,
            },
            ComponentSpec::InductionMotorThreePhase { parameters, .. } => {
                let [u, v, w] = INDUCTION_WINDINGS.map(|group| group.resolve(node_for_pin));
                let (Some(u), Some(v), Some(w)) = (u, v, w) else {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidGeometry,
                        component.id(),
                    ));
                    continue;
                };
                DeviceModel::InductionMotor {
                    windings: [u, v, w],
                    parameters: MotorParameters {
                        stator_resistance: parameters.stator_resistance_ohms,
                        rotor_resistance: parameters.rotor_resistance_ohms,
                        stator_leakage: parameters.stator_leakage_henries,
                        rotor_leakage: parameters.rotor_leakage_henries,
                        magnetizing_inductance: parameters.magnetizing_henries,
                        pole_pairs: parameters.pole_pairs,
                        inertia: parameters.rotor_inertia_kilogram_meters_squared,
                        friction: parameters.viscous_friction_newton_meter_seconds_per_radian,
                        load_torque: parameters.load_torque_newton_meters,
                    },
                    frame: None,
                }
            }
            // The connection is made inside: star on an internal node, or delta between the
            // lines (docs/contracts/three-terminal-induction-motor.md section 2).
            ComponentSpec::InductionMotorThreeTerminal { parameters, .. } => {
                let lines = [PinId::T1, PinId::T2, PinId::T3].map(node_for_pin);
                let star = node_for_pin(PinId::StarPoint);
                let delta = parameters.winding_connection == 1.0;
                let windings = match (lines, star) {
                    ([Some(t1), Some(t2), Some(t3)], _) if delta => Some([
                        Terminals { pin1: t1, pin2: t2 },
                        Terminals { pin1: t2, pin2: t3 },
                        Terminals { pin1: t3, pin2: t1 },
                    ]),
                    ([Some(t1), Some(t2), Some(t3)], Some(star)) if !delta => Some([
                        Terminals {
                            pin1: t1,
                            pin2: star,
                        },
                        Terminals {
                            pin1: t2,
                            pin2: star,
                        },
                        Terminals {
                            pin1: t3,
                            pin2: star,
                        },
                    ]),
                    _ => None,
                };
                let Some(windings) = windings else {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidGeometry,
                        component.id(),
                    ));
                    continue;
                };
                DeviceModel::InductionMotor {
                    windings,
                    parameters: MotorParameters {
                        stator_resistance: parameters.stator_resistance_ohms,
                        rotor_resistance: parameters.rotor_resistance_ohms,
                        stator_leakage: parameters.stator_leakage_henries,
                        rotor_leakage: parameters.rotor_leakage_henries,
                        magnetizing_inductance: parameters.magnetizing_henries,
                        pole_pairs: parameters.pole_pairs,
                        inertia: parameters.rotor_inertia_kilogram_meters_squared,
                        friction: parameters.viscous_friction_newton_meter_seconds_per_radian,
                        load_torque: parameters.load_torque_newton_meters,
                    },
                    frame: Some(MotorFrame {
                        earth_joined: netlist
                            .islands
                            .iter()
                            .find(|island| island.node_indices.contains(&pin1))
                            .is_some_and(|island| {
                                island.reference_kind
                                    == Some(crate::netlist::ReferenceKind::ExplicitMarker)
                            }),
                    }),
                }
            }
            ComponentSpec::TransformerThreePhase { parameters, .. } => {
                let ratio = parameters.turns_ratio;
                let lm = parameters.magnetizing_henries;
                let Some(windings) = resolve_windings(
                    TRANSFORMER_WINDINGS,
                    node_for_pin,
                    std::array::from_fn(|i| {
                        if i < 3 {
                            parameters.primary_resistance_ohms
                        } else {
                            parameters.secondary_resistance_ohms
                        }
                    }),
                    std::array::from_fn(|i| {
                        if i < 3 {
                            parameters.primary_leakage_henries + lm
                        } else {
                            parameters.secondary_leakage_henries + lm / ratio.powi(2)
                        }
                    }),
                ) else {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidGeometry,
                        component.id(),
                    ));
                    continue;
                };
                DeviceModel::Windings(crate::devices::WindingNetwork::Transformer {
                    windings,
                    mutual_inductance: lm / ratio,
                })
            }
            ComponentSpec::ThreePhaseLoadStar { parameters, .. }
            | ComponentSpec::ThreePhaseLoadDelta { parameters, .. } => {
                let delta = matches!(component, ComponentSpec::ThreePhaseLoadDelta { .. });
                let groups = if delta {
                    DELTA_LOAD_WINDINGS
                } else {
                    STAR_LOAD_WINDINGS
                };
                let Some(windings) = resolve_windings(
                    groups,
                    node_for_pin,
                    [
                        parameters.phase1_resistance_ohms,
                        parameters.phase2_resistance_ohms,
                        parameters.phase3_resistance_ohms,
                    ],
                    [
                        parameters.phase1_inductance_henries,
                        parameters.phase2_inductance_henries,
                        parameters.phase3_inductance_henries,
                    ],
                ) else {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidGeometry,
                        component.id(),
                    ));
                    continue;
                };
                DeviceModel::Windings(crate::devices::WindingNetwork::Load { windings, delta })
            }
        };
        specs.push(DeviceSpec {
            component_id: component.id().clone(),
            driver_coil_id: component.driver_coil_id().cloned(),
            follows_delta: component.follows_delta(),
            terminals,
            model,
        });
    }
    if has_errors(&diagnostics) {
        Err(diagnostics)
    } else {
        Ok(specs)
    }
}

/// The contacts of a time relay for one solve and the state they are read against.
fn time_relay_contacts(
    spec: &DeviceSpec,
    mode: SolveMode<'_>,
    poles: Option<[LinkedPole; 2]>,
    independent: bool,
) -> (ContactorPoles, bool) {
    let (output_on, delta_on) = mode
        .states()
        .and_then(|states| states.timers.get(&spec.component_id))
        .map_or((false, false), |(_, timer)| {
            (timer.output_on, timer.delta_on)
        });
    let Some(mut poles) = poles else {
        return (ContactorPoles::None, output_on);
    };
    if !independent {
        return (ContactorPoles::Auxiliaries(poles), output_on);
    }
    poles[0].closed_when_active = output_on;
    poles[1].closed_when_active = delta_on;
    (ContactorPoles::Auxiliaries(poles), true)
}

fn control_state(spec: &DeviceSpec, mode: SolveMode<'_>) -> (RelayContactState, Option<f64>) {
    let id = spec.driver_coil_id.as_ref().unwrap_or(&spec.component_id);
    let released = (RelayContactState::Released, None);
    let Some(states) = mode.states() else {
        return released;
    };
    if let Some(relay) = states.relays.get(id) {
        return (relay.state, relay.last_transition_time_seconds);
    }
    // A time relay drives its separately drawn contacts with its output.
    states.timers.get(id).map_or(released, |(mode, timer)| {
        // Only a star-delta relay has a second output.
        let output_on = if spec.follows_delta && *mode == DelayMode::StarDelta {
            timer.delta_on
        } else {
            timer.output_on
        };
        let state = if output_on {
            RelayContactState::Picked
        } else {
            RelayContactState::Released
        };
        let time = timer
            .transition_step
            .map(|step| step as f64 * SIMULATION_TIMESTEP_SECONDS);
        (state, time)
    })
}

fn resolve_power_poles(node_for_pin: impl Fn(PinId) -> Option<usize>) -> Option<[LinkedPole; 3]> {
    let [p1, p2, p3] = POWER_POLES.map(|group| {
        group.resolve(&node_for_pin).map(|terminals| LinkedPole {
            group,
            terminals,
            closed_when_active: true,
            open_resistance: None,
        })
    });
    Some([p1?, p2?, p3?])
}

fn resolve_windings<const N: usize>(
    groups: [PinGroup; N],
    node_for_pin: impl Fn(PinId) -> Option<usize>,
    resistances: [f64; N],
    inductances: [f64; N],
) -> Option<[crate::devices::Winding; N]> {
    let windings = groups
        .into_iter()
        .zip(resistances)
        .zip(inductances)
        .map(|((group, resistance), inductance)| {
            Some(crate::devices::Winding {
                terminals: group.resolve(&node_for_pin)?,
                resistance,
                inductance,
            })
        })
        .collect::<Option<Vec<_>>>()?;
    windings.try_into().ok()
}

fn winding_mode(
    mode: SolveMode<'_>,
    id: &StableId,
    variables: Option<[usize; 6]>,
) -> crate::devices::WindingMode {
    use crate::devices::WindingMode;
    match mode {
        SolveMode::OperatingPoint => WindingMode::OperatingPoint,
        SolveMode::InitialState(states) => states
            .solver_memory
            .windings
            .get(id)
            .copied()
            .map_or(WindingMode::OperatingPoint, WindingMode::Initial),
        SolveMode::Transient {
            states,
            step_seconds,
            integration_method,
            ..
        } => WindingMode::Transient {
            history: states
                .solver_memory
                .windings
                .get(id)
                .copied()
                .unwrap_or_default(),
            step_seconds,
            integration: integration_method,
            variables: variables.expect("transient winding variables"),
        },
    }
}

fn resolve_auxiliaries(node_for_pin: impl Fn(PinId) -> Option<usize>) -> Option<[LinkedPole; 2]> {
    resolve_linked_auxiliaries(CONTACTOR_AUXILIARIES, node_for_pin)
}

fn resolve_linked_auxiliaries(
    [no, nc]: [PinGroup; 2],
    node_for_pin: impl Fn(PinId) -> Option<usize>,
) -> Option<[LinkedPole; 2]> {
    Some([
        LinkedPole {
            group: no,
            terminals: no.resolve(&node_for_pin)?,
            closed_when_active: true,
            open_resistance: None,
        },
        LinkedPole {
            group: nc,
            terminals: nc.resolve(&node_for_pin)?,
            closed_when_active: false,
            open_resistance: None,
        },
    ])
}

fn rcd_state(mode: SolveMode<'_>, id: &StableId, initially_closed: bool) -> RcdState {
    let previous = match mode {
        SolveMode::OperatingPoint => None,
        SolveMode::Transient { states, .. } | SolveMode::InitialState(states) => {
            states.rcds.get(id).copied()
        }
    };
    previous.unwrap_or(RcdState::new(initially_closed))
}

fn overload_state(mode: SolveMode<'_>, id: &StableId) -> OverloadState {
    match mode {
        SolveMode::OperatingPoint => OverloadState::default(),
        SolveMode::InitialState(states) | SolveMode::Transient { states, .. } => {
            states.overloads.get(id).copied().unwrap_or_default()
        }
    }
}

fn breaker_state(mode: SolveMode<'_>, id: &StableId, initially_closed: bool) -> BreakerState {
    let previous = match mode {
        SolveMode::OperatingPoint => None,
        SolveMode::Transient { states, .. } | SolveMode::InitialState(states) => {
            states.breakers.get(id).copied()
        }
    };
    previous.unwrap_or(BreakerState {
        position: if initially_closed {
            crate::SwitchPosition::Closed
        } else {
            crate::SwitchPosition::Open
        },
        tripped: false,
        last_transition_time_seconds: None,
        detector: 0.0,
        dose: 0.0,
        peak_amps: 0.0,
    })
}

fn make_device(
    spec: &DeviceSpec,
    branch_variable: Option<usize>,
    three_phase_ideal_branch_variables: Option<[usize; 3]>,
    motor_speed_variable: Option<usize>,
    mode: SolveMode<'_>,
) -> Box<dyn Device> {
    #[cfg(test)]
    if let Some(device) = nonlinear_tests::make_test_device(spec, mode) {
        return device;
    }
    match spec.model {
        DeviceModel::Bjt {
            collector_node,
            pnp,
            saturation_current_amps,
            forward_beta,
            reverse_beta,
        } => Box::new(crate::devices::BjtDevice::new(
            spec.component_id.clone(),
            [collector_node, spec.terminals.pin1, spec.terminals.pin2],
            pnp,
            saturation_current_amps,
            forward_beta,
            reverse_beta,
        )),
        DeviceModel::Diode {
            saturation_current_amps,
            emission_coefficient,
        } => Box::new(crate::devices::DiodeDevice::new(
            spec.component_id.clone(),
            spec.terminals,
            saturation_current_amps,
            emission_coefficient,
        )),
        DeviceModel::Resistor { resistance_ohms } => Box::new(ResistorDevice::new(
            spec.component_id.clone(),
            spec.terminals,
            resistance_ohms,
        )),
        DeviceModel::Indicator {
            resistance_ohms,
            rule,
        } => Box::new(IndicatorDevice::new(
            spec.component_id.clone(),
            spec.terminals,
            resistance_ohms,
            rule,
        )),
        DeviceModel::ExposedPart { earth_joined } => {
            Box::new(crate::devices::ExposedPartDevice::new(
                spec.component_id.clone(),
                spec.terminals,
                EXPOSED_PART_RESISTANCE_OHMS,
                earth_joined,
            ))
        }
        DeviceModel::DcVoltageSource {
            voltage_volts,
            internal_resistance_ohms,
        } => Box::new(DcVoltageSourceDevice::new(
            spec.component_id.clone(),
            spec.terminals,
            voltage_volts,
            internal_resistance_ohms,
            branch_variable,
        )),
        DeviceModel::ThreePhaseSource {
            windings,
            winding_voltages,
            internal_resistance_ohms,
            star,
            ..
        } => Box::new(ThreePhaseSourceDevice::new(
            spec.component_id.clone(),
            windings,
            winding_voltages,
            internal_resistance_ohms,
            star,
            three_phase_ideal_branch_variables,
        )),
        DeviceModel::Led {
            saturation_current_amps,
            ideality_factor,
            lit_current_amps,
        } => Box::new(LedDevice::new(
            spec.component_id.clone(),
            spec.terminals,
            saturation_current_amps,
            ideality_factor,
            lit_current_amps,
        )),
        DeviceModel::Zener {
            saturation_current_amps,
            ideality_factor,
            breakdown_volts,
            breakdown_resistance_ohms,
        } => Box::new(ZenerDevice::new(
            spec.component_id.clone(),
            spec.terminals,
            saturation_current_amps,
            ideality_factor,
            breakdown_volts,
            breakdown_resistance_ohms,
        )),
        DeviceModel::Mosfet {
            gate_node,
            threshold_volts,
            gain,
        } => Box::new(MosfetDevice::new(
            spec.component_id.clone(),
            [gate_node, spec.terminals.pin1, spec.terminals.pin2],
            threshold_volts,
            gain,
        )),
        DeviceModel::OpAmp {
            plus_node,
            minus_node,
            open_loop_gain,
            limit_volts,
            output_resistance_ohms,
        } => Box::new(OpAmpDevice::new(
            spec.component_id.clone(),
            [
                plus_node,
                minus_node,
                spec.terminals.pin1,
                spec.terminals.pin2,
            ],
            open_loop_gain,
            limit_volts,
            output_resistance_ohms,
        )),
        DeviceModel::FrequencyConverter {
            input_resistance,
            outputs,
            winding_voltages,
            output_resistance,
            enabled,
        } => Box::new(FrequencyConverterDevice::new(
            spec.component_id.clone(),
            spec.terminals,
            input_resistance,
            outputs,
            winding_voltages,
            output_resistance,
            enabled,
        )),
        DeviceModel::Wattmeter {
            current_terminals,
            input_resistance_ohms,
            burden_resistance_ohms,
        } => Box::new(WattmeterDevice::new(
            spec.component_id.clone(),
            spec.terminals,
            current_terminals,
            input_resistance_ohms,
            burden_resistance_ohms,
        )),
        DeviceModel::Capacitor {
            capacitance_farads, ..
        } => {
            let capacitor_mode = match mode {
                SolveMode::OperatingPoint => CapacitorMode::Open,
                SolveMode::InitialState(states) => {
                    let state = states
                        .capacitors
                        .get(&spec.component_id)
                        .expect("every capacitor has an initialized state");
                    CapacitorMode::Initial {
                        voltage_volts: state.voltage_volts,
                        branch_variable: branch_variable
                            .expect("initial-state capacitors have branch variables"),
                    }
                }
                SolveMode::Transient {
                    step_seconds,
                    states,
                    integration_method,
                    ..
                } => {
                    let state = states
                        .capacitors
                        .get(&spec.component_id)
                        .expect("every transient capacitor has a state");
                    CapacitorMode::Transient {
                        step_seconds,
                        start_voltage_volts: state.voltage_volts,
                        start_current_amps: state.current_amps,
                        integration_method,
                    }
                }
            };
            Box::new(CapacitorDevice::new(
                spec.component_id.clone(),
                spec.terminals,
                capacitance_farads,
                capacitor_mode,
            ))
        }
        DeviceModel::Inductor {
            inductance_henries, ..
        } => {
            let inductor_mode = match mode {
                SolveMode::OperatingPoint => InductorMode::Short {
                    branch_variable: branch_variable
                        .expect("operating-point inductors have branch variables"),
                },
                SolveMode::InitialState(states) => InductorMode::Initial {
                    current_amps: states
                        .inductors
                        .get(&spec.component_id)
                        .expect("every inductor has an initialized state")
                        .current_amps,
                },
                SolveMode::Transient {
                    step_seconds,
                    states,
                    integration_method,
                    ..
                } => {
                    let state = states
                        .inductors
                        .get(&spec.component_id)
                        .expect("every transient inductor has a state");
                    InductorMode::Transient {
                        step_seconds,
                        start_current_amps: state.current_amps,
                        start_voltage_volts: state.voltage_volts,
                        integration_method,
                    }
                }
            };
            Box::new(InductorDevice::new(
                spec.component_id.clone(),
                spec.terminals,
                inductance_henries,
                inductor_mode,
            ))
        }
        DeviceModel::ControlCoil {
            coil_resistance_ohms,
            coil_inductance_henries,
        } => {
            let (state, last_transition_time_seconds) = control_state(spec, mode);
            let prior = mode
                .states()
                .and_then(|states| states.relays.get(&spec.component_id));
            let coil_mode = match mode {
                SolveMode::OperatingPoint => RelayCoilMode::OperatingPoint,
                SolveMode::InitialState(_) => {
                    prior.map_or(RelayCoilMode::OperatingPoint, |history| {
                        RelayCoilMode::Initial {
                            current_amps: history.current_amps,
                        }
                    })
                }
                SolveMode::Transient {
                    step_seconds,
                    integration_method,
                    ..
                } => RelayCoilMode::Transient {
                    step_seconds,
                    integration_method,
                    start_current_amps: prior.map_or(0.0, |history| history.current_amps),
                    start_voltage_volts: prior.map_or(0.0, |history| history.voltage_volts),
                },
            };
            Box::new(ControlCoilDevice {
                component_id: spec.component_id.clone(),
                terminals: spec.terminals,
                resistance: coil_resistance_ohms,
                inductance: coil_inductance_henries,
                state,
                last_transition_time_seconds,
                mode: coil_mode,
            })
        }
        DeviceModel::DrivenContact { resistance, poles } => {
            let (state, last_transition_time_seconds) = control_state(spec, mode);
            Box::new(DrivenContactDevice {
                component_id: spec.component_id.clone(),
                poles: poles.into_iter().flatten().collect(),
                resistance,
                state,
                last_transition_time_seconds,
            })
        }
        DeviceModel::RelaySpdt {
            coil_resistance_ohms,
            coil_inductance_henries,
            closed_contact_resistance_ohms,
            common_node,
            normally_open_node,
            normally_closed_node,
            ..
        } => {
            let (contact_state, last_transition_time_seconds) = match mode {
                SolveMode::OperatingPoint => (RelayContactState::Released, None),
                SolveMode::InitialState(states) | SolveMode::Transient { states, .. } => states
                    .relays
                    .get(&spec.component_id)
                    .map(|state| (state.state, state.last_transition_time_seconds))
                    .unwrap_or((RelayContactState::Released, None)),
            };
            let coil_mode = match mode {
                SolveMode::OperatingPoint => RelayCoilMode::OperatingPoint,
                SolveMode::InitialState(states) => states
                    .relays
                    .get(&spec.component_id)
                    .map(|state| RelayCoilMode::Initial {
                        current_amps: state.current_amps,
                    })
                    .unwrap_or(RelayCoilMode::OperatingPoint),
                SolveMode::Transient {
                    step_seconds,
                    states,
                    integration_method,
                    ..
                } => {
                    let state = states.relays.get(&spec.component_id);
                    RelayCoilMode::Transient {
                        step_seconds,
                        start_current_amps: state.map_or(0.0, |state| state.current_amps),
                        start_voltage_volts: state.map_or(0.0, |state| state.voltage_volts),
                        integration_method,
                    }
                }
            };
            Box::new(RelayDevice::new(
                spec.component_id.clone(),
                spec.terminals,
                common_node,
                normally_open_node,
                normally_closed_node,
                coil_resistance_ohms,
                coil_inductance_henries,
                closed_contact_resistance_ohms,
                contact_state,
                last_transition_time_seconds,
                coil_mode,
            ))
        }
        DeviceModel::Selector {
            throws,
            selected,
            resistance,
        } => Box::new(SelectorDevice {
            id: spec.component_id.clone(),
            throws,
            selected,
            resistance,
        }),
        DeviceModel::TimeRelay {
            coil_resistance,
            contact_resistance,
            poles,
            independent,
            control,
        } => {
            let (poles, active) = time_relay_contacts(spec, mode, poles, independent);
            let device = ContactorDevice::new(
                spec.component_id.clone(),
                spec.terminals,
                poles,
                coil_resistance,
                0.0,
                contact_resistance,
                if active {
                    RelayContactState::Picked
                } else {
                    RelayContactState::Released
                },
                None,
                RelayCoilMode::OperatingPoint,
                None,
            );
            Box::new(match control {
                Some((terminals, resistance)) => device.with_control(terminals, resistance),
                None => device,
            })
        }
        DeviceModel::Contactor {
            coil_resistance_ohms,
            coil_inductance_henries,
            closed_contact_resistance_ohms,
            poles,
        } => {
            let (contact_state, last_transition_time_seconds) = match mode {
                SolveMode::OperatingPoint => (RelayContactState::Released, None),
                SolveMode::InitialState(states) | SolveMode::Transient { states, .. } => states
                    .relays
                    .get(&spec.component_id)
                    .map(|state| (state.state, state.last_transition_time_seconds))
                    .unwrap_or((RelayContactState::Released, None)),
            };
            let coil_mode = match mode {
                SolveMode::OperatingPoint => RelayCoilMode::OperatingPoint,
                SolveMode::InitialState(states) => states
                    .relays
                    .get(&spec.component_id)
                    .map(|state| RelayCoilMode::Initial {
                        current_amps: state.current_amps,
                    })
                    .unwrap_or(RelayCoilMode::OperatingPoint),
                SolveMode::Transient {
                    step_seconds,
                    states,
                    integration_method,
                    ..
                } => {
                    let state = states.relays.get(&spec.component_id);
                    RelayCoilMode::Transient {
                        step_seconds,
                        start_current_amps: state.map_or(0.0, |state| state.current_amps),
                        start_voltage_volts: state.map_or(0.0, |state| state.voltage_volts),
                        integration_method,
                    }
                }
            };
            Box::new(ContactorDevice::new(
                spec.component_id.clone(),
                spec.terminals,
                poles,
                coil_resistance_ohms,
                coil_inductance_henries,
                closed_contact_resistance_ohms,
                contact_state,
                last_transition_time_seconds,
                coil_mode,
                match mode {
                    SolveMode::OperatingPoint => None,
                    SolveMode::Transient { states, .. } | SolveMode::InitialState(states) => states
                        .relays
                        .get(&spec.component_id)
                        .and_then(|state| state.detector),
                },
            ))
        }
        DeviceModel::Breaker {
            resistance,
            poles,
            initially_closed,
            reports_dose,
        } => Box::new(BreakerDevice {
            id: spec.component_id.clone(),
            poles,
            resistance,
            state: breaker_state(mode, &spec.component_id, initially_closed),
            reports_dose,
        }),
        DeviceModel::Rcd {
            resistance,
            poles,
            pole_count,
            initially_closed,
        } => Box::new(RcdDevice {
            id: spec.component_id.clone(),
            poles,
            pole_count,
            resistance,
            state: rcd_state(mode, &spec.component_id, initially_closed),
        }),
        DeviceModel::Overload {
            poles,
            auxiliaries,
            sense_resistance,
            contact_resistance,
        } => Box::new(OverloadDevice {
            id: spec.component_id.clone(),
            poles,
            auxiliaries,
            sense_resistance,
            contact_resistance,
            state: overload_state(mode, &spec.component_id),
        }),
        DeviceModel::InductionMotor { .. } | DeviceModel::Windings(_) => {
            unreachable!("induction motors allocate coupled variables in the island")
        }
        DeviceModel::Fuse {
            intact_resistance_ohms,
            ..
        } => {
            let state = match mode {
                SolveMode::OperatingPoint => None,
                SolveMode::InitialState(states) | SolveMode::Transient { states, .. } => {
                    states.fuses.get(&spec.component_id)
                }
            };
            Box::new(FuseDevice::new(
                spec.component_id.clone(),
                spec.terminals,
                intact_resistance_ohms,
                state.map_or(0.0, |state| state.accumulated_i2t_ampere_squared_seconds),
                state.map_or(FuseState::Intact, |state| state.state),
                state.and_then(|state| state.last_transition_time_seconds),
            ))
        }
        DeviceModel::PmdcMotor {
            armature_resistance_ohms,
            armature_inductance_henries,
            motor_constant_newton_meters_per_amp,
            rotor_inertia_kilogram_meters_squared,
            viscous_friction_newton_meter_seconds_per_radian,
            load_torque_newton_meters,
            initial_angular_velocity_radians_per_second,
            ..
        } => {
            let motor_mode = match mode {
                SolveMode::OperatingPoint => PmdcMotorMode::OperatingPoint {
                    armature_current_variable: branch_variable
                        .expect("operating-point motors have armature current variables"),
                    angular_velocity_radians_per_second:
                        initial_angular_velocity_radians_per_second,
                },
                SolveMode::InitialState(states) => {
                    let state = states
                        .motors
                        .get(&spec.component_id)
                        .expect("every initial-state motor has an initialized state");
                    PmdcMotorMode::Initial {
                        armature_current_amps: state.armature_current_amps,
                        angular_velocity_radians_per_second: state
                            .angular_velocity_radians_per_second,
                    }
                }
                SolveMode::Transient {
                    step_seconds,
                    states,
                    integration_method,
                    ..
                } => {
                    let state = states
                        .motors
                        .get(&spec.component_id)
                        .expect("every transient motor has a state");
                    PmdcMotorMode::Transient {
                        step_seconds,
                        start_armature_current_amps: state.armature_current_amps,
                        start_angular_velocity_radians_per_second: state
                            .angular_velocity_radians_per_second,
                        start_voltage_volts: state.voltage_volts,
                        integration_method,
                        armature_current_variable: branch_variable
                            .expect("transient motors have armature current variables"),
                        angular_velocity_variable: motor_speed_variable
                            .expect("transient motors have angular-velocity variables"),
                    }
                }
            };
            Box::new(PmdcMotorDevice::new(
                spec.component_id.clone(),
                spec.terminals,
                armature_resistance_ohms,
                armature_inductance_henries,
                motor_constant_newton_meters_per_amp,
                rotor_inertia_kilogram_meters_squared,
                viscous_friction_newton_meter_seconds_per_radian,
                load_torque_newton_meters,
                motor_mode,
            ))
        }
    }
}

fn check_ideal_voltage_constraints(
    specs: &[DeviceSpec],
    node_count: usize,
    mode: SolveMode<'_>,
) -> Vec<Diagnostic> {
    let mut adjacency = vec![Vec::<(usize, f64, StableId)>::new(); node_count];
    for spec in specs {
        let constraints = ideal_voltage_constraints(spec);
        for (terminals, voltage_volts) in constraints.into_iter().chain(
            matches!(spec.model, DeviceModel::Inductor { .. }
                if matches!(mode, SolveMode::OperatingPoint))
            .then_some((spec.terminals, 0.0)),
        ) {
            adjacency[terminals.pin1].push((
                terminals.pin2,
                -voltage_volts,
                spec.component_id.clone(),
            ));
            adjacency[terminals.pin2].push((
                terminals.pin1,
                voltage_volts,
                spec.component_id.clone(),
            ));
        }
    }

    let mut potentials = vec![None::<f64>; node_count];
    let mut diagnostics = Vec::new();
    let mut reported_conflicts = HashSet::new();
    for start in 0..node_count {
        if potentials[start].is_some() || adjacency[start].is_empty() {
            continue;
        }
        potentials[start] = Some(0.0);
        let mut stack = vec![start];
        while let Some(node) = stack.pop() {
            let current_potential = potentials[node].expect("visited node has a potential");
            for (neighbor, delta, source_id) in &adjacency[node] {
                let expected = current_potential + delta;
                if !expected.is_finite() {
                    diagnostics.push(component_diagnostic(
                        DiagnosticCode::InvalidParameter,
                        source_id,
                    ));
                    continue;
                }
                match potentials[*neighbor] {
                    None => {
                        potentials[*neighbor] = Some(expected);
                        stack.push(*neighbor);
                    }
                    Some(actual) => {
                        let tolerance = f64::EPSILON
                            * (specs.len().max(1) as f64)
                            * 32.0
                            * actual.abs().max(expected.abs()).max(1.0);
                        if (actual - expected).abs() > tolerance
                            && reported_conflicts.insert(source_id.clone())
                        {
                            let is_ideal_star_source = specs
                                .iter()
                                .find(|spec| spec.component_id.as_str() == source_id.as_str())
                                .is_some_and(|spec| {
                                    matches!(
                                        spec.model,
                                        DeviceModel::ThreePhaseSource {
                                            internal_resistance_ohms: 0.0,
                                            star: true,
                                            ..
                                        }
                                    )
                                });
                            let code = if is_ideal_star_source {
                                DiagnosticCode::ShortCircuit
                            } else {
                                DiagnosticCode::InconsistentIdealConstraint
                            };
                            diagnostics.push(Diagnostic::error(
                                code,
                                vec![DiagnosticReference::Component {
                                    component_id: source_id.clone(),
                                }],
                            ));
                        }
                    }
                }
            }
        }
    }
    diagnostics
}

fn ideal_voltage_constraints(spec: &DeviceSpec) -> Vec<(Terminals, f64)> {
    match spec.model {
        DeviceModel::DcVoltageSource {
            voltage_volts,
            internal_resistance_ohms: 0.0,
        } => vec![(spec.terminals, voltage_volts)],
        DeviceModel::ThreePhaseSource {
            windings,
            winding_voltages,
            internal_resistance_ohms: 0.0,
            star: true,
            ..
        } => windings.into_iter().zip(winding_voltages).collect(),
        _ => Vec::new(),
    }
}

fn check_initial_state_constraints(
    specs: &[DeviceSpec],
    states: &CircuitStates,
    node_count: usize,
    islands: &[ElectricalIsland],
) -> Vec<Diagnostic> {
    type VoltageEdge = (usize, f64, Option<StableId>);

    let mut conflicting_explicit_states = HashSet::<StableId>::new();
    for island in islands {
        let component_ids = island
            .component_ids
            .iter()
            .map(|id| id.as_str())
            .collect::<HashSet<_>>();
        let mut island_specs = specs
            .iter()
            .filter(|spec| component_ids.contains(spec.component_id.as_str()))
            .collect::<Vec<_>>();
        island_specs
            .sort_by(|left, right| left.component_id.as_str().cmp(right.component_id.as_str()));

        let mut adjacency = vec![Vec::<VoltageEdge>::new(); node_count];
        let mut explicit_capacitors = Vec::new();
        for spec in &island_specs {
            for (terminals, voltage) in ideal_voltage_constraints(spec) {
                add_voltage_constraint(
                    &mut adjacency,
                    terminals.pin1,
                    terminals.pin2,
                    voltage,
                    None,
                );
            }
            let constraint = match spec.model {
                DeviceModel::Capacitor {
                    initial_voltage_volts: Some(voltage_volts),
                    ..
                } => {
                    explicit_capacitors.push((spec, voltage_volts));
                    None
                }
                DeviceModel::Capacitor {
                    initial_voltage_volts: None,
                    ..
                } => states
                    .capacitors
                    .get(&spec.component_id)
                    .map(|state| (state.voltage_volts, None)),
                _ => None,
            };
            if let Some((voltage, explicit_component_id)) = constraint {
                add_voltage_constraint(
                    &mut adjacency,
                    spec.terminals.pin1,
                    spec.terminals.pin2,
                    voltage,
                    explicit_component_id,
                );
            }
        }

        // Unspecified capacitor states come from the DC solve. If those base
        // constraints are already inconsistent, let the ordinary solver report
        // that failure; it is not caused by a user-imposed initial condition.
        if !voltage_constraints_consistent(&adjacency, island_specs.len()) {
            continue;
        }

        for (spec, voltage_volts) in explicit_capacitors {
            let path = voltage_path(&adjacency, spec.terminals.pin1, spec.terminals.pin2);
            if let Some((actual_delta, path_initial_states)) = path {
                let expected_delta = -voltage_volts;
                let tolerance = f64::EPSILON
                    * (island_specs.len().max(1) as f64)
                    * 32.0
                    * actual_delta.abs().max(expected_delta.abs()).max(1.0);
                if !actual_delta.is_finite() || (actual_delta - expected_delta).abs() > tolerance {
                    conflicting_explicit_states.insert(spec.component_id.clone());
                    conflicting_explicit_states.extend(path_initial_states);
                    continue;
                }
            }
            add_voltage_constraint(
                &mut adjacency,
                spec.terminals.pin1,
                spec.terminals.pin2,
                voltage_volts,
                Some(spec.component_id.clone()),
            );
        }
    }

    // During the initial-state solve, capacitors and ideal voltage sources
    // constrain voltage while resistors and finite source resistance carry
    // arbitrary current. Inductors are imposed current sources. Removing the
    // current-source branches partitions the island into cuts; each partition
    // must have zero net imposed current for KCL to hold.
    for island in islands {
        let component_ids = island
            .component_ids
            .iter()
            .map(|id| id.as_str())
            .collect::<HashSet<_>>();
        let island_specs = specs
            .iter()
            .filter(|spec| component_ids.contains(spec.component_id.as_str()))
            .collect::<Vec<_>>();
        let fixed_motors = island_specs
            .iter()
            .filter_map(|spec| {
                let DeviceModel::InductionMotor {
                    windings,
                    parameters,
                    ..
                } = spec.model
                else {
                    return None;
                };
                let history = states
                    .solver_memory
                    .induction_motors
                    .get(&spec.component_id)?;
                Some((
                    &spec.component_id,
                    windings,
                    parameters.winding_currents(history.state),
                ))
            })
            .collect::<Vec<_>>();
        let fixed_windings = island_specs
            .iter()
            .filter_map(|spec| {
                let DeviceModel::Windings(network) = spec.model else {
                    return None;
                };
                let history = states.solver_memory.windings.get(&spec.component_id)?;
                Some((spec.component_id.clone(), network, *history))
            })
            .collect::<Vec<_>>();
        let has_grouped_fixed_currents = !fixed_motors.is_empty() || !fixed_windings.is_empty();
        let mut adjacency = if !has_grouped_fixed_currents {
            vec![Vec::<usize>::new(); node_count]
        } else {
            device_adjacency(
                &island_specs,
                SolveMode::InitialState(states),
                node_count,
                true,
                true,
            )
        };
        for spec in island_specs.iter().filter(|_| !has_grouped_fixed_currents) {
            if !matches!(
                spec.model,
                DeviceModel::Inductor { .. } | DeviceModel::PmdcMotor { .. }
            ) {
                adjacency[spec.terminals.pin1].push(spec.terminals.pin2);
                adjacency[spec.terminals.pin2].push(spec.terminals.pin1);
                if let DeviceModel::Wattmeter {
                    current_terminals, ..
                } = spec.model
                {
                    adjacency[current_terminals.pin1].push(current_terminals.pin2);
                    adjacency[current_terminals.pin2].push(current_terminals.pin1);
                }
            }
        }
        let mut groups = vec![usize::MAX; node_count];
        let mut group_count = 0;
        for start in 0..node_count {
            if groups[start] != usize::MAX {
                continue;
            }
            groups[start] = group_count;
            let mut stack = vec![start];
            while let Some(node) = stack.pop() {
                for neighbor in &adjacency[node] {
                    if groups[*neighbor] == usize::MAX {
                        groups[*neighbor] = group_count;
                        stack.push(*neighbor);
                    }
                }
            }
            group_count += 1;
        }

        let mut injections = vec![0.0_f64; group_count];
        let mut scales = vec![0.0_f64; group_count];
        let mut inject = |terminals: Terminals, current: f64| {
            let pin1_group = groups[terminals.pin1];
            let pin2_group = groups[terminals.pin2];
            injections[pin1_group] -= current;
            injections[pin2_group] += current;
            scales[pin1_group] += current.abs();
            scales[pin2_group] += current.abs();
        };
        for (_, windings, currents) in &fixed_motors {
            for (winding, current) in windings.iter().zip(currents) {
                inject(*winding, *current);
            }
        }
        for (_, network, history) in &fixed_windings {
            for (winding, current) in network.windings().iter().zip(history.currents) {
                if winding.inductance > 0.0 {
                    inject(winding.terminals, current);
                }
            }
        }
        for spec in &island_specs {
            let current_amps = match spec.model {
                DeviceModel::Inductor { .. } => states
                    .inductors
                    .get(&spec.component_id)
                    .map(|state| state.current_amps),
                DeviceModel::PmdcMotor { .. } => states
                    .motors
                    .get(&spec.component_id)
                    .map(|state| state.armature_current_amps),
                DeviceModel::RelaySpdt { .. }
                | DeviceModel::Contactor { .. }
                | DeviceModel::ControlCoil { .. }
                    if has_grouped_fixed_currents =>
                {
                    states
                        .relays
                        .get(&spec.component_id)
                        .map(|state| state.current_amps)
                }
                _ => None,
            };
            let Some(current_amps) = current_amps else {
                continue;
            };
            inject(spec.terminals, current_amps);
        }
        // The currents of a run that has gone on for thousands of steps agree with Kirchhoff's law
        // only to the accuracy of the solver (NEWTON_RELTOL of the largest current of the island,
        // NEWTON_BRANCH_ABSTOL), not to the rounding of one operation: a motor carrying 1.5 A drifts
        // by about 3e-11 A, and a cut of its supply (a contactor dropping out) was then refused
        // as an inconsistent state and stopped the run.
        // The relative part is taken of at least one ampere, as the rounding term below is: an
        // island whose largest current is a few milliamperes (the leakage of open contacts through
        // a motor, 230 V over 100 kOhm) still drifts by about 5e-11 A, not by 1e-9 of its own
        // scale (issue 445).
        let island_scale = scales.iter().copied().fold(0.0_f64, f64::max).max(1.0);
        let solver_accuracy = crate::newton::NEWTON_RELTOL * island_scale
            + crate::newton::NEWTON_BRANCH_ABSTOL * (island_specs.len().max(1) as f64);
        for (group, injection) in injections.iter().enumerate() {
            let tolerance =
                (f64::EPSILON * (island_specs.len().max(1) as f64) * 32.0 * scales[group].max(1.0))
                    .max(solver_accuracy);
            if injection.abs() > tolerance {
                for (id, windings, currents) in &fixed_motors {
                    if windings.iter().zip(currents).any(|(winding, current)| {
                        current.abs() > tolerance
                            && ((groups[winding.pin1] == group) != (groups[winding.pin2] == group))
                    }) {
                        conflicting_explicit_states.insert((*id).clone());
                    }
                }
                for (id, network, history) in &fixed_windings {
                    if network
                        .windings()
                        .iter()
                        .zip(history.currents)
                        .any(|(winding, current)| {
                            winding.inductance > 0.0
                                && current.abs() > tolerance
                                && ((groups[winding.terminals.pin1] == group)
                                    != (groups[winding.terminals.pin2] == group))
                        })
                    {
                        conflicting_explicit_states.insert(id.clone());
                    }
                }
                // Only explicit inductor states crossing the unbalanced cut
                // are attributed to this initial-state conflict.
                for spec in &island_specs {
                    let explicit_current = matches!(
                        spec.model,
                        DeviceModel::Inductor {
                            initial_current_amps: Some(_),
                            ..
                        } | DeviceModel::PmdcMotor {
                            initial_armature_current_amps: Some(_),
                            ..
                        }
                    );
                    if !explicit_current {
                        continue;
                    }
                    let pin1_group = groups[spec.terminals.pin1];
                    let pin2_group = groups[spec.terminals.pin2];
                    if (pin1_group == group) != (pin2_group == group) {
                        conflicting_explicit_states.insert(spec.component_id.clone());
                    }
                }
            }
        }
    }

    if conflicting_explicit_states.is_empty() {
        return Vec::new();
    }
    let references = conflicting_explicit_states
        .into_iter()
        .map(|component_id| DiagnosticReference::Component { component_id })
        .collect();
    vec![Diagnostic::error(
        DiagnosticCode::InconsistentState,
        references,
    )]
}

fn add_voltage_constraint(
    adjacency: &mut [Vec<(usize, f64, Option<StableId>)>],
    pin1: usize,
    pin2: usize,
    voltage_volts: f64,
    explicit_component_id: Option<StableId>,
) {
    adjacency[pin1].push((pin2, -voltage_volts, explicit_component_id.clone()));
    adjacency[pin2].push((pin1, voltage_volts, explicit_component_id));
}

fn voltage_constraints_consistent(
    adjacency: &[Vec<(usize, f64, Option<StableId>)>],
    constraint_count: usize,
) -> bool {
    let mut potentials = vec![None::<f64>; adjacency.len()];
    for start in 0..adjacency.len() {
        if potentials[start].is_some() || adjacency[start].is_empty() {
            continue;
        }
        potentials[start] = Some(0.0);
        let mut stack = vec![start];
        while let Some(node) = stack.pop() {
            let current_potential = potentials[node].expect("visited node has a potential");
            for (neighbor, delta, _) in &adjacency[node] {
                let expected = current_potential + delta;
                if !expected.is_finite() {
                    return false;
                }
                match potentials[*neighbor] {
                    None => {
                        potentials[*neighbor] = Some(expected);
                        stack.push(*neighbor);
                    }
                    Some(actual) => {
                        let tolerance = f64::EPSILON
                            * (constraint_count.max(1) as f64)
                            * 32.0
                            * actual.abs().max(expected.abs()).max(1.0);
                        if (actual - expected).abs() > tolerance {
                            return false;
                        }
                    }
                }
            }
        }
    }
    true
}

fn voltage_path(
    adjacency: &[Vec<(usize, f64, Option<StableId>)>],
    start: usize,
    target: usize,
) -> Option<(f64, Vec<StableId>)> {
    let mut potentials = vec![None::<f64>; adjacency.len()];
    let mut parents = vec![None::<(usize, Option<StableId>)>; adjacency.len()];
    potentials[start] = Some(0.0);
    let mut stack = vec![start];
    while let Some(node) = stack.pop() {
        if node == target {
            break;
        }
        let current_potential = potentials[node]?;
        for (neighbor, delta, explicit_component_id) in &adjacency[node] {
            if potentials[*neighbor].is_some() {
                continue;
            }
            let potential = current_potential + delta;
            potentials[*neighbor] = Some(potential);
            parents[*neighbor] = Some((node, explicit_component_id.clone()));
            stack.push(*neighbor);
        }
    }
    let voltage_delta = potentials[target]?;
    let mut explicit_states = Vec::new();
    let mut node = target;
    while node != start {
        let (parent, explicit_component_id) = parents[node].clone()?;
        if let Some(component_id) = explicit_component_id {
            explicit_states.push(component_id);
        }
        node = parent;
    }
    Some((voltage_delta, explicit_states))
}

fn diagnostic_for_island(code: DiagnosticCode, island: &ElectricalIsland) -> Diagnostic {
    Diagnostic::error(
        code,
        island
            .component_ids
            .iter()
            .cloned()
            .map(|component_id| DiagnosticReference::Component { component_id })
            .collect(),
    )
}

/// The most numeric values one frame can carry; the application's frame codec has the same limit.
pub(crate) const MAX_RESULT_VALUES: usize = 65_536;

fn build_result_layout(schematic: &Schematic) -> Result<ResultLayout, Vec<Diagnostic>> {
    let mut components = schematic.components.iter().collect::<Vec<_>>();
    components.sort_by(|left, right| left.id().as_str().cmp(right.id().as_str()));
    let mut slots = Vec::with_capacity(components.len().saturating_mul(2));
    for component in components {
        for definition in component_slot_definitions(component) {
            slots.push(ResultSlot {
                key: definition.key(component.id().as_str()),
                component_id: component.id().clone(),
                quantity: definition.quantity,
                unit: definition.unit,
                sign_convention: definition.sign_convention,
                offset: slots.len() as u32,
            });
        }
    }
    // The wires follow the components, ordered by ID: one smoothed RMS potential each.
    let mut wires = schematic
        .wires
        .iter()
        .map(|wire| &wire.id)
        .collect::<Vec<_>>();
    wires.sort_by(|left, right| left.as_str().cmp(right.as_str()));
    for wire_id in wires {
        slots.push(ResultSlot {
            key: format!("{wire_id}/potential"),
            component_id: wire_id.clone(),
            quantity: ResultQuantity::RmsPotential,
            unit: crate::Unit::Volt,
            sign_convention: crate::ResultSignConvention::Unsigned,
            offset: slots.len() as u32,
        });
    }
    // A frame carries at most this many values (crates/app/src/frame.rs `MAX_VALUE_COUNT`);
    // a layout that cannot fit is refused here, not at the first frame.
    if slots.len() > MAX_RESULT_VALUES {
        return Err(vec![Diagnostic::error(
            DiagnosticCode::InvalidGeometry,
            Vec::new(),
        )]);
    }
    let Some(value_count) = u32::try_from(slots.len()).ok() else {
        return Err(vec![Diagnostic::error(
            DiagnosticCode::InvalidGeometry,
            Vec::new(),
        )]);
    };
    Ok(ResultLayout {
        layout_version: 1,
        value_count,
        slots,
    })
}

fn measurement_ids_invalidated_by_frequency_change(
    previous: &Schematic,
    candidate: &Schematic,
    open: &HashSet<StableId>,
    geometry: &GeometryEnvelope,
    changed_component_id: &StableId,
) -> Result<Vec<StableId>, Vec<Diagnostic>> {
    let previous_frequency = previous
        .components
        .iter()
        .find(|component| component.id() == changed_component_id)
        .and_then(component_frequency_hz);
    let candidate_component = candidate
        .components
        .iter()
        .find(|component| component.id() == changed_component_id);
    let candidate_frequency = candidate_component.and_then(component_frequency_hz);
    if previous_frequency == candidate_frequency {
        return Ok(Vec::new());
    }
    let Some(component) = candidate_component else {
        return Ok(Vec::new());
    };
    if is_measurement_component(component) {
        return Ok(vec![changed_component_id.clone()]);
    }
    let is_ac_source = matches!(
        component,
        ComponentSpec::AcVoltageSource { .. }
            | ComponentSpec::ThreePhaseSourceStar { .. }
            | ComponentSpec::ThreePhaseSourceDelta { .. }
    );
    if !is_ac_source {
        return Ok(Vec::new());
    }
    let netlist = derive_netlist_with_open(candidate, geometry, open)?;
    let Some(island) = netlist
        .islands
        .iter()
        .find(|island| island.component_ids.contains(changed_component_id))
    else {
        return Ok(Vec::new());
    };
    let mut ids = candidate
        .components
        .iter()
        .filter(|component| {
            island.component_ids.contains(component.id()) && is_measurement_component(component)
        })
        .map(|component| component.id().clone())
        .collect::<Vec<_>>();
    ids.sort_by(|left, right| left.as_str().cmp(right.as_str()));
    Ok(ids)
}

fn component_frequency_hz(component: &ComponentSpec) -> Option<f64> {
    match component {
        ComponentSpec::AcVoltageSource { parameters, .. } => Some(parameters.frequency_hz),
        ComponentSpec::ThreePhaseSourceStar { parameters, .. } => Some(parameters.frequency_hz),
        ComponentSpec::ThreePhaseSourceDelta { parameters, .. } => Some(parameters.frequency_hz),
        ComponentSpec::AcVoltmeter { parameters, .. } => Some(parameters.frequency_hz),
        ComponentSpec::AcAmmeter { parameters, .. } => Some(parameters.frequency_hz),
        ComponentSpec::Wattmeter { parameters, .. } => Some(parameters.frequency_hz),
        ComponentSpec::ExposedPart { parameters, .. } => Some(parameters.frequency_hz),
        ComponentSpec::InductionMotorThreeTerminal { parameters, .. } => {
            Some(parameters.frequency_hz)
        }
        _ => None,
    }
}

fn is_measurement_component(component: &ComponentSpec) -> bool {
    matches!(
        component,
        ComponentSpec::AcVoltmeter { .. }
            | ComponentSpec::AcAmmeter { .. }
            | ComponentSpec::Wattmeter { .. }
            | ComponentSpec::ExposedPart { .. }
            | ComponentSpec::InductionMotorThreeTerminal { .. }
    )
}

fn values_for_layout(
    layout: &ResultLayout,
    results: &[DeviceResult],
) -> Result<Vec<f64>, Vec<Diagnostic>> {
    let by_component = results
        .iter()
        .map(|result| (result.component_id.as_str(), result))
        .collect::<HashMap<_, _>>();
    let mut values = vec![0.0; layout.value_count as usize];
    let mut diagnostics = Vec::new();
    for slot in &layout.slots {
        let Some(result) = by_component.get(slot.component_id.as_str()) else {
            diagnostics.push(component_diagnostic(
                DiagnosticCode::SingularSystem,
                &slot.component_id,
            ));
            continue;
        };
        let value = result
            .extra_values
            .iter()
            .find(|(key, _)| key == &slot.key)
            .map(|(_, value)| *value)
            .unwrap_or_else(|| match slot.quantity {
                ResultQuantity::Voltage => result.voltage_volts,
                ResultQuantity::Current => result.current_amps,
                ResultQuantity::AccumulatedI2t
                | ResultQuantity::AngularVelocity
                | ResultQuantity::RmsVoltage
                | ResultQuantity::MeanVoltage
                | ResultQuantity::PeakVoltage
                | ResultQuantity::RmsCurrent
                | ResultQuantity::MeanCurrent
                | ResultQuantity::PeakCurrent
                | ResultQuantity::Frequency
                | ResultQuantity::RealPower
                | ResultQuantity::ReactivePower
                | ResultQuantity::ApparentPower
                | ResultQuantity::PowerFactor
                | ResultQuantity::PhaseAngle
                | ResultQuantity::MeanSquareCurrent
                | ResultQuantity::ThermalDose
                | ResultQuantity::ElectromagneticTorque
                | ResultQuantity::Valid
                | ResultQuantity::ElapsedTime
                | ResultQuantity::RmsPotential => f64::NAN,
            });
        if value.is_finite() {
            values[slot.offset as usize] = value;
        } else {
            diagnostics.push(component_diagnostic(
                DiagnosticCode::InvalidParameter,
                &slot.component_id,
            ));
        }
    }
    if has_errors(&diagnostics) {
        Err(diagnostics)
    } else {
        Ok(values)
    }
}

pub(crate) fn update_parameter(
    schematic: &mut Schematic,
    component_id: &StableId,
    parameter_id: ParameterId,
    value: f64,
) -> bool {
    let Some(component) = schematic
        .components
        .iter_mut()
        .find(|component| component.id() == component_id)
    else {
        return false;
    };
    match component {
        ComponentSpec::Led { .. }
        | ComponentSpec::ZenerDiode { .. }
        | ComponentSpec::MosfetN { .. }
        | ComponentSpec::OperationalAmplifier { .. }
        | ComponentSpec::FrequencyConverter { .. }
        | ComponentSpec::Lamp { .. }
        | ComponentSpec::Indicator { .. }
        | ComponentSpec::Solenoid { .. }
        | ComponentSpec::Valve { .. }
        | ComponentSpec::Buzzer { .. }
        | ComponentSpec::RelayOnDelay { .. }
        | ComponentSpec::RelayOffDelay { .. }
        | ComponentSpec::RelayPulseOn { .. }
        | ComponentSpec::RelayPulseOff { .. }
        | ComponentSpec::RelayOnOffDelay { .. }
        | ComponentSpec::RelayFlasher { .. }
        | ComponentSpec::RelayStarDelta { .. }
        | ComponentSpec::RelayControlOffDelay { .. }
        | ComponentSpec::RelayControlPulse { .. }
        | ComponentSpec::TimeRelayCoil { .. }
        | ComponentSpec::LimitSwitch { .. }
        | ComponentSpec::EmergencyStop { .. }
        | ComponentSpec::SelectorSwitch { .. }
        | ComponentSpec::SwitchChangeover { .. }
        | ComponentSpec::PushButtonChangeover { .. }
        | ComponentSpec::KeySwitch { .. } => return false,
        ComponentSpec::ContactorThreePole { parameters, .. } => match parameter_id {
            ParameterId::PickupCurrentAmps => parameters.pickup_current_amps = value,
            ParameterId::DropoutCurrentAmps => parameters.dropout_current_amps = value,
            _ => return false,
        },
        ComponentSpec::BreakerThreePole { parameters, .. } => match parameter_id {
            ParameterId::InstantaneousTripAmps => parameters.instantaneous_trip_amps = value,
            _ => return false,
        },
        // The electrode's resistance is a compile-only input; the exposed part's frequency and
        // limit are live (they change no circuit).
        ComponentSpec::EarthElectrode { .. } => return false,
        // The rated residual current and the trip time are live; the rest is compile-only.
        ComponentSpec::RcdTwoPole { parameters, .. }
        | ComponentSpec::RcdFourPole { parameters, .. } => match parameter_id {
            ParameterId::RatedResidualCurrentAmps => {
                parameters.rated_residual_current_amps = value;
            }
            ParameterId::TripTimeAtRatedSeconds => parameters.trip_time_at_rated_seconds = value,
            _ => return false,
        },
        ComponentSpec::ExposedPart { parameters, .. } => match parameter_id {
            ParameterId::FrequencyHz => parameters.frequency_hz = value,
            ParameterId::TouchVoltageLimitVolts => parameters.touch_voltage_limit_volts = value,
            _ => return false,
        },
        ComponentSpec::InductionMotorThreeTerminal { parameters, .. } => match parameter_id {
            ParameterId::LoadTorqueNewtonMeters => parameters.load_torque_newton_meters = value,
            ParameterId::FrequencyHz => parameters.frequency_hz = value,
            ParameterId::TouchVoltageLimitVolts => parameters.touch_voltage_limit_volts = value,
            _ => return false,
        },
        ComponentSpec::ThermalOverloadThreePole { .. }
        | ComponentSpec::TransformerThreePhase { .. }
        | ComponentSpec::ThreePhaseLoadStar { .. }
        | ComponentSpec::ThreePhaseLoadDelta { .. } => return false,
        ComponentSpec::InductionMotorThreePhase { parameters, .. } => match parameter_id {
            ParameterId::LoadTorqueNewtonMeters => parameters.load_torque_newton_meters = value,
            _ => return false,
        },
        ComponentSpec::BjtNpn { parameters, .. } | ComponentSpec::BjtPnp { parameters, .. } => {
            match parameter_id {
                ParameterId::SaturationCurrentAmps => parameters.saturation_current_amps = value,
                ParameterId::ForwardBeta => parameters.forward_beta = value,
                ParameterId::ReverseBeta => parameters.reverse_beta = value,
                _ => return false,
            }
        }
        ComponentSpec::Diode { parameters, .. } => match parameter_id {
            ParameterId::SaturationCurrentAmps => parameters.saturation_current_amps = value,
            ParameterId::EmissionCoefficient => parameters.emission_coefficient = value,
            _ => return false,
        },
        ComponentSpec::Resistor { parameters, .. } => {
            if parameter_id != ParameterId::ResistanceOhms {
                return false;
            }
            parameters.resistance_ohms = value;
        }
        ComponentSpec::Voltmeter { parameters, .. } => {
            if parameter_id != ParameterId::InputResistanceOhms {
                return false;
            }
            parameters.input_resistance_ohms = value;
        }
        ComponentSpec::Ammeter { parameters, .. } => {
            if parameter_id != ParameterId::BurdenResistanceOhms {
                return false;
            }
            parameters.burden_resistance_ohms = value;
        }
        ComponentSpec::DcVoltageSource { parameters, .. } => match parameter_id {
            ParameterId::VoltageVolts => parameters.voltage_volts = value,
            ParameterId::InternalResistanceOhms => {
                parameters.internal_resistance_ohms = value;
            }
            _ => return false,
        },
        ComponentSpec::AcVoltageSource { parameters, .. } => match parameter_id {
            ParameterId::VoltageRmsVolts => parameters.voltage_rms_volts = value,
            ParameterId::FrequencyHz => parameters.frequency_hz = value,
            ParameterId::PhaseOffsetDegrees => parameters.phase_offset_degrees = value,
            ParameterId::InternalResistanceOhms => {
                parameters.internal_resistance_ohms = value;
            }
            _ => return false,
        },
        ComponentSpec::ThreePhaseSourceStar { parameters, .. } => match parameter_id {
            ParameterId::PhaseVoltageRmsVolts => {
                parameters.phase_voltage_rms_volts = value;
            }
            ParameterId::FrequencyHz => parameters.frequency_hz = value,
            ParameterId::PhaseOffsetDegrees => parameters.phase_offset_degrees = value,
            ParameterId::InternalResistanceOhms => {
                parameters.internal_resistance_ohms = value;
            }
            ParameterId::ReversedSequence => parameters.reversed_sequence = value,
            _ => return false,
        },
        ComponentSpec::ThreePhaseSourceDelta { parameters, .. } => match parameter_id {
            ParameterId::LineVoltageRmsVolts => {
                parameters.line_voltage_rms_volts = value;
            }
            ParameterId::FrequencyHz => parameters.frequency_hz = value,
            ParameterId::PhaseOffsetDegrees => parameters.phase_offset_degrees = value,
            ParameterId::InternalResistanceOhms => {
                parameters.internal_resistance_ohms = value;
            }
            ParameterId::ReversedSequence => parameters.reversed_sequence = value,
            _ => return false,
        },
        ComponentSpec::AcVoltmeter { parameters, .. } => match parameter_id {
            ParameterId::InputResistanceOhms => parameters.input_resistance_ohms = value,
            ParameterId::FrequencyHz => parameters.frequency_hz = value,
            _ => return false,
        },
        ComponentSpec::AcAmmeter { parameters, .. } => match parameter_id {
            ParameterId::BurdenResistanceOhms => parameters.burden_resistance_ohms = value,
            ParameterId::FrequencyHz => parameters.frequency_hz = value,
            _ => return false,
        },
        ComponentSpec::Wattmeter { parameters, .. } => match parameter_id {
            ParameterId::InputResistanceOhms => parameters.input_resistance_ohms = value,
            ParameterId::BurdenResistanceOhms => parameters.burden_resistance_ohms = value,
            ParameterId::FrequencyHz => parameters.frequency_hz = value,
            _ => return false,
        },
        ComponentSpec::Capacitor { parameters, .. } => match parameter_id {
            ParameterId::CapacitanceFarads => parameters.capacitance_farads = value,
            _ => return false,
        },
        ComponentSpec::Inductor { parameters, .. } => match parameter_id {
            ParameterId::InductanceHenries => parameters.inductance_henries = value,
            _ => return false,
        },
        ComponentSpec::ControlCoil { parameters, .. } => match parameter_id {
            ParameterId::CoilResistanceOhms => parameters.coil_resistance_ohms = value,
            ParameterId::CoilInductanceHenries => parameters.coil_inductance_henries = value,
            ParameterId::PickupCurrentAmps => parameters.pickup_current_amps = value,
            ParameterId::DropoutCurrentAmps => parameters.dropout_current_amps = value,
            _ => return false,
        },
        ComponentSpec::DrivenContactNo { parameters, .. }
        | ComponentSpec::DrivenContactNc { parameters, .. }
        | ComponentSpec::DrivenContactChangeover { parameters, .. } => match parameter_id {
            ParameterId::ClosedContactResistanceOhms => {
                parameters.closed_contact_resistance_ohms = value
            }
            _ => return false,
        },
        ComponentSpec::RelaySpdt { parameters, .. }
        | ComponentSpec::Contactor { parameters, .. } => match parameter_id {
            ParameterId::CoilResistanceOhms => parameters.coil_resistance_ohms = value,
            ParameterId::CoilInductanceHenries => parameters.coil_inductance_henries = value,
            ParameterId::PickupCurrentAmps => parameters.pickup_current_amps = value,
            ParameterId::DropoutCurrentAmps => parameters.dropout_current_amps = value,
            ParameterId::ClosedContactResistanceOhms => {
                parameters.closed_contact_resistance_ohms = value;
            }
            _ => return false,
        },
        ComponentSpec::SwitchSpst { parameters, .. } => match parameter_id {
            ParameterId::ClosedResistanceOhms => parameters.closed_resistance_ohms = value,
            _ => return false,
        },
        ComponentSpec::PushButtonNo { parameters, .. }
        | ComponentSpec::PushButtonNc { parameters, .. } => match parameter_id {
            ParameterId::ClosedResistanceOhms => parameters.closed_resistance_ohms = value,
            _ => return false,
        },
        ComponentSpec::Fuse { parameters, .. } => match parameter_id {
            ParameterId::IntactResistanceOhms => {
                parameters.intact_resistance_ohms = value;
            }
            ParameterId::TripI2tAmpereSquaredSeconds => {
                parameters.trip_i2t_ampere_squared_seconds = value;
            }
            _ => return false,
        },
        ComponentSpec::PmdcMotor { parameters, .. } => match parameter_id {
            ParameterId::ArmatureResistanceOhms => {
                parameters.armature_resistance_ohms = value;
            }
            ParameterId::ArmatureInductanceHenries => {
                parameters.armature_inductance_henries = value;
            }
            ParameterId::MotorConstantNewtonMetersPerAmp => {
                parameters.motor_constant_newton_meters_per_amp = value;
            }
            ParameterId::RotorInertiaKilogramMetersSquared => {
                parameters.rotor_inertia_kilogram_meters_squared = value;
            }
            ParameterId::ViscousFrictionNewtonMeterSecondsPerRadian => {
                parameters.viscous_friction_newton_meter_seconds_per_radian = value;
            }
            ParameterId::LoadTorqueNewtonMeters => {
                parameters.load_torque_newton_meters = value;
            }
            _ => return false,
        },
    }
    true
}

fn new_stable_uuid() -> StableId {
    StableId::parse(Uuid::new_v4().hyphenated().to_string())
        .expect("a generated UUID is in canonical form")
}

fn has_errors(diagnostics: &[Diagnostic]) -> bool {
    diagnostics
        .iter()
        .any(|diagnostic| diagnostic.severity == DiagnosticSeverity::Error)
}

fn sort_diagnostics(diagnostics: &mut Vec<Diagnostic>) {
    for diagnostic in diagnostics.iter_mut() {
        diagnostic
            .references
            .sort_by(|left, right| left.sort_key().cmp(&right.sort_key()));
        diagnostic.references.dedup();
    }
    // The key is a formatted string: compute it once per diagnostic, not once per comparison.
    diagnostics.sort_by_cached_key(|diagnostic| format!("{diagnostic:?}"));
    diagnostics.dedup();
}

#[cfg(test)]
#[path = "nonlinear_tests.rs"]
mod nonlinear_tests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_layout_that_cannot_fit_one_frame_is_refused_at_build_time() {
        let mut schematic = test_compile_request().schematic;
        let wire = schematic.wires[0].clone();
        let component_slots = {
            let mut bare = schematic.clone();
            bare.wires.clear();
            build_result_layout(&bare).unwrap().slots.len()
        };
        schematic.wires = (0..MAX_RESULT_VALUES)
            .map(|index| crate::WireSpec {
                id: StableId::parse(format!("00000000-0000-4000-9000-{index:012x}")).unwrap(),
                points: wire.points.clone(),
            })
            .collect();
        let diagnostics = build_result_layout(&schematic).unwrap_err();
        assert!(
            diagnostics
                .iter()
                .any(|item| item.code == DiagnosticCode::InvalidGeometry)
        );

        // Exactly at the limit is accepted.
        schematic
            .wires
            .truncate(MAX_RESULT_VALUES - component_slots);
        assert!(build_result_layout(&schematic).is_ok());
    }

    #[test]
    fn parameter_updates_are_atomic_and_revision_checked() {
        let request = test_compile_request();
        let mut engine = Engine::default();
        let CompileResult::Success {
            run_id,
            initial_snapshot,
            ..
        } = engine.compile(request)
        else {
            panic!("divider should compile");
        };
        let component_id = StableId::parse("00000000-0000-4000-8000-000000000002").unwrap();

        let invalid = engine.set_parameter(SetParameterRequest {
            run_id: run_id.clone(),
            expected_document_revision: "revision-1".to_owned(),
            document_revision: "revision-2".to_owned(),
            component_id: component_id.clone(),
            parameter_id: ParameterId::ResistanceOhms,
            value: 0.0,
        });
        let SetParameterResult::Failure {
            diagnostics: invalid_diagnostics,
        } = invalid
        else {
            panic!("zero resistance update should fail");
        };
        assert!(
            invalid_diagnostics
                .iter()
                .any(|item| item.code == DiagnosticCode::InvalidParameter)
        );
        assert_eq!(engine.latest_snapshot(), Some(&initial_snapshot));

        let stale_revision = engine.set_parameter(SetParameterRequest {
            run_id: run_id.clone(),
            expected_document_revision: "revision-1".to_owned(),
            document_revision: "revision-1".to_owned(),
            component_id: component_id.clone(),
            parameter_id: ParameterId::ResistanceOhms,
            value: 2000.0,
        });
        let SetParameterResult::Failure {
            diagnostics: stale_revision_diagnostics,
        } = stale_revision
        else {
            panic!("unchanged document revision should fail");
        };
        assert!(
            stale_revision_diagnostics
                .iter()
                .any(|item| item.code == DiagnosticCode::StaleDocumentRevision)
        );
        assert_eq!(engine.latest_snapshot(), Some(&initial_snapshot));

        let wrong_run = engine.set_parameter(SetParameterRequest {
            run_id: StableId::parse("00000000-0000-4000-8000-000000000099").unwrap(),
            expected_document_revision: "revision-1".to_owned(),
            document_revision: "revision-2".to_owned(),
            component_id,
            parameter_id: ParameterId::ResistanceOhms,
            value: 2000.0,
        });
        let SetParameterResult::Failure {
            diagnostics: wrong_run_diagnostics,
        } = wrong_run
        else {
            panic!("stale run ID should fail");
        };
        assert!(
            wrong_run_diagnostics
                .iter()
                .any(|item| item.code == DiagnosticCode::StaleRun)
        );
        assert_eq!(engine.latest_snapshot(), Some(&initial_snapshot));
    }

    #[test]
    fn out_of_order_parameter_updates_cannot_regress_the_active_revision() {
        let mut engine = Engine::default();
        let CompileResult::Success { run_id, .. } = engine.compile(test_compile_request()) else {
            panic!("divider should compile");
        };
        let component_id = StableId::parse("00000000-0000-4000-8000-000000000002").unwrap();

        let SetParameterResult::Success { snapshot, .. } =
            engine.set_parameter(SetParameterRequest {
                run_id: run_id.clone(),
                expected_document_revision: "revision-1".to_owned(),
                document_revision: "revision-2".to_owned(),
                component_id: component_id.clone(),
                parameter_id: ParameterId::ResistanceOhms,
                value: 2000.0,
            })
        else {
            panic!("first valid update should succeed");
        };

        let delayed_update = engine.set_parameter(SetParameterRequest {
            run_id: run_id.clone(),
            expected_document_revision: "revision-1".to_owned(),
            document_revision: "revision-3".to_owned(),
            component_id: component_id.clone(),
            parameter_id: ParameterId::ResistanceOhms,
            value: 3000.0,
        });
        assert_stale_revision(delayed_update);
        assert_eq!(engine.latest_snapshot(), Some(&snapshot));
    }

    #[test]
    fn trace_history_samples_each_public_step_and_rejects_stale_runs() {
        let mut engine = Engine::default();
        let CompileResult::Success { run_id, layout, .. } = engine.compile(test_compile_request())
        else {
            panic!("divider should compile");
        };
        let signal_key = layout.slots[0].key.clone();
        engine
            .advance(AdvanceRequest {
                run_id: run_id.clone(),
                step_count: 3,
            })
            .unwrap();

        let batch = engine
            .read_traces(TraceRequest {
                run_id: run_id.clone(),
                layout_version: layout.layout_version,
                signal_keys: vec![signal_key],
                query: crate::TraceQuery::History {
                    start_step: 0,
                    end_step: 3,
                },
                max_points: 16,
            })
            .unwrap();
        assert_eq!(
            batch.metadata.sample_interval_seconds,
            SIMULATION_TIMESTEP_SECONDS
        );
        assert_eq!(batch.metadata.sample_count, 4);
        assert_eq!(batch.metadata.first_sample_step, Some(0));
        assert_eq!(batch.metadata.last_sample_step, Some(3));
        assert_eq!(batch.points.len(), 4);
        assert_eq!(
            batch
                .points
                .iter()
                .map(|point| point.simulation_step)
                .collect::<Vec<_>>(),
            vec![0, 1, 2, 3]
        );
        for pair in batch.points.windows(2) {
            assert!(pair[0].simulation_step < pair[1].simulation_step);
        }
        for point in &batch.points {
            let time = point.simulation_step as f64 * batch.metadata.sample_interval_seconds;
            assert!(time.is_finite());
            assert_eq!(time, point.simulation_step as f64 * 0.001);
        }

        let stale = engine.read_traces(TraceRequest {
            run_id: StableId::parse("00000000-0000-4000-8000-000000000099").unwrap(),
            layout_version: layout.layout_version,
            signal_keys: vec![layout.slots[0].key.clone()],
            query: crate::TraceQuery::History {
                start_step: 0,
                end_step: 3,
            },
            max_points: 16,
        });
        assert!(stale.is_err());
        assert_eq!(stale.unwrap_err()[0].code, DiagnosticCode::StaleRun);

        let excessive_points = engine.read_traces(TraceRequest {
            run_id: run_id.clone(),
            layout_version: layout.layout_version,
            signal_keys: vec![layout.slots[0].key.clone()],
            query: crate::TraceQuery::History {
                start_step: 0,
                end_step: 3,
            },
            max_points: 4097,
        });
        assert_eq!(
            excessive_points.unwrap_err()[0].code,
            DiagnosticCode::InvalidParameter
        );

        let stale_layout = engine.read_traces(TraceRequest {
            run_id,
            layout_version: layout.layout_version + 1,
            signal_keys: vec![layout.slots[0].key.clone()],
            query: crate::TraceQuery::History {
                start_step: 0,
                end_step: 3,
            },
            max_points: 8,
        });
        assert_eq!(stale_layout.unwrap_err()[0].code, DiagnosticCode::StaleRun);
    }

    #[test]
    fn trace_replaces_the_current_sample_on_live_parameter_update() {
        let mut engine = Engine::default();
        let CompileResult::Success { run_id, layout, .. } = engine.compile(test_compile_request())
        else {
            panic!("divider should compile");
        };
        engine
            .advance(AdvanceRequest {
                run_id: run_id.clone(),
                step_count: 1,
            })
            .unwrap();
        let component_id = StableId::parse("00000000-0000-4000-8000-000000000002").unwrap();
        assert!(matches!(
            engine.set_parameter(SetParameterRequest {
                run_id: run_id.clone(),
                expected_document_revision: "revision-1".to_owned(),
                document_revision: "revision-2".to_owned(),
                component_id,
                parameter_id: ParameterId::ResistanceOhms,
                value: 2000.0,
            }),
            SetParameterResult::Success { .. }
        ));

        let replaced = engine
            .read_traces(TraceRequest {
                run_id: run_id.clone(),
                layout_version: layout.layout_version,
                signal_keys: vec![layout.slots[0].key.clone()],
                query: crate::TraceQuery::NewSamples {
                    after_step: 1,
                    after_document_revision: "revision-1".to_owned(),
                },
                max_points: 8,
            })
            .unwrap();
        assert!(replaced.metadata.replaced);
        assert_eq!(replaced.metadata.document_revision, "revision-2");
        assert_eq!(replaced.metadata.sample_count, 1);
        assert_eq!(replaced.points[0].simulation_step, 1);

        engine
            .advance(AdvanceRequest {
                run_id: run_id.clone(),
                step_count: 1,
            })
            .unwrap();
        let replaced_before_latest = engine
            .read_traces(TraceRequest {
                run_id: run_id.clone(),
                layout_version: layout.layout_version,
                signal_keys: vec![layout.slots[0].key.clone()],
                query: crate::TraceQuery::NewSamples {
                    after_step: 1,
                    after_document_revision: "revision-1".to_owned(),
                },
                max_points: 8,
            })
            .unwrap();
        assert!(replaced_before_latest.metadata.replaced);
        assert_eq!(replaced_before_latest.metadata.sample_count, 2);
        assert_eq!(
            replaced_before_latest
                .points
                .iter()
                .map(|point| point.simulation_step)
                .collect::<Vec<_>>(),
            vec![1, 2]
        );

        let CompileResult::Success {
            run_id: next_run, ..
        } = engine.compile(test_compile_request())
        else {
            panic!("divider should recompile");
        };
        let old_run = engine.read_traces(TraceRequest {
            run_id,
            layout_version: layout.layout_version,
            signal_keys: vec![layout.slots[0].key.clone()],
            query: crate::TraceQuery::History {
                start_step: 0,
                end_step: 1,
            },
            max_points: 8,
        });
        assert!(old_run.is_err());
        let new_run = engine
            .read_traces(TraceRequest {
                run_id: next_run,
                layout_version: layout.layout_version,
                signal_keys: vec![layout.slots[0].key.clone()],
                query: crate::TraceQuery::History {
                    start_step: 0,
                    end_step: 0,
                },
                max_points: 8,
            })
            .unwrap();
        assert_eq!(new_run.metadata.oldest_sample_step, Some(0));
        assert_eq!(new_run.metadata.latest_sample_step, Some(0));
        assert_eq!(new_run.metadata.sample_count, 1);
    }

    fn assert_stale_revision(result: SetParameterResult) {
        let SetParameterResult::Failure { diagnostics } = result else {
            panic!("stale revision update should fail");
        };
        assert!(
            diagnostics
                .iter()
                .any(|item| item.code == DiagnosticCode::StaleDocumentRevision)
        );
    }

    fn test_compile_request() -> CompileRequest {
        CompileRequest {
            schematic: serde_json::from_str(include_str!(
                "../../../tests/golden/stage-1-divider.schematic.json"
            ))
            .unwrap(),
            geometry: serde_json::from_str(include_str!(
                "../../../tests/golden/stage-1-divider.geometry.json"
            ))
            .unwrap(),
            document_revision: "revision-1".to_owned(),
            faults: None,
        }
    }
}

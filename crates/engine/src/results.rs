use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::{Diagnostic, GeometryEnvelope, ParameterId, Schematic, StableId, Unit};

pub const SIMULATION_TIMESTEP_SECONDS: f64 = 0.001;

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "ResultQuantity.ts")]
pub enum ResultQuantity {
    Voltage,
    Current,
    AccumulatedI2t,
    AngularVelocity,
    RmsVoltage,
    MeanVoltage,
    PeakVoltage,
    RmsCurrent,
    MeanCurrent,
    PeakCurrent,
    Frequency,
    MeanSquareCurrent,
    ThermalDose,
    ElectromagneticTorque,
    RealPower,
    ReactivePower,
    ApparentPower,
    PowerFactor,
    PhaseAngle,
    Valid,
    ElapsedTime,
    /// The smoothed RMS potential of a wire's net against its island reference.
    RmsPotential,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "ResultSignConvention.ts")]
pub enum ResultSignConvention {
    VoltagePin1MinusPin2,
    CurrentIntoPin1,
    PositiveRotationWithPositivePin1Current,
    PositivePhaseSequence,
    Unsigned,
    LoadConvention,
    Flag,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "RelayContactState.ts")]
pub enum RelayContactState {
    Released,
    Picked,
}

/// A position the operator can put a switch or a push button in (Stage 6 contract section 4.2).
#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "OperatorPosition.ts")]
pub enum OperatorPosition {
    Left,
    Center,
    Right,
    Reset,
    Open,
    Closed,
    Released,
    Pressed,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "EmergencyStopPosition.ts")]
pub enum EmergencyStopPosition {
    Armed,
    Latched,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "SelectorPosition.ts")]
pub enum SelectorPosition {
    Left,
    Center,
    Right,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "KeySwitchPosition.ts")]
pub enum KeySwitchPosition {
    Off,
    On,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "SwitchPosition.ts")]
pub enum SwitchPosition {
    Open,
    Closed,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "PushButtonPosition.ts")]
pub enum PushButtonPosition {
    Released,
    Pressed,
}

/// Runtime-only discrete device state carried atomically with its result snapshot.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[ts(export, export_to = "DeviceState.ts")]
pub enum DeviceState {
    Led {
        component_id: StableId,
        lit: bool,
    },
    ZenerDiode {
        component_id: StableId,
        in_breakdown: bool,
    },
    MosfetN {
        component_id: StableId,
        conducting: bool,
    },
    OperationalAmplifier {
        component_id: StableId,
        state: OperationalAmplifierState,
    },
    FrequencyConverter {
        component_id: StableId,
        enabled: bool,
    },
    Lamp {
        component_id: StableId,
        lit: bool,
    },
    Indicator {
        component_id: StableId,
        lit: bool,
    },
    Solenoid {
        component_id: StableId,
        energized: bool,
    },
    Valve {
        component_id: StableId,
        position: SwitchPosition,
    },
    Buzzer {
        component_id: StableId,
        active: bool,
    },
    LimitSwitch {
        component_id: StableId,
        position: PushButtonPosition,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        last_transition_time_seconds: Option<f64>,
    },
    EmergencyStop {
        component_id: StableId,
        position: EmergencyStopPosition,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        last_transition_time_seconds: Option<f64>,
    },
    SelectorSwitch {
        component_id: StableId,
        position: SelectorPosition,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        last_transition_time_seconds: Option<f64>,
    },
    KeySwitch {
        component_id: StableId,
        position: KeySwitchPosition,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        last_transition_time_seconds: Option<f64>,
    },

    RelayOnDelay {
        component_id: StableId,
        energized: bool,
        output_on: bool,
        timing: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        last_transition_time_seconds: Option<f64>,
    },
    RelayOffDelay {
        component_id: StableId,
        energized: bool,
        output_on: bool,
        timing: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        last_transition_time_seconds: Option<f64>,
    },
    RelayPulseOn {
        component_id: StableId,
        energized: bool,
        output_on: bool,
        timing: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        last_transition_time_seconds: Option<f64>,
    },
    RelayPulseOff {
        component_id: StableId,
        energized: bool,
        output_on: bool,
        timing: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        last_transition_time_seconds: Option<f64>,
    },
    RelayOnOffDelay {
        component_id: StableId,
        energized: bool,
        output_on: bool,
        timing: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        last_transition_time_seconds: Option<f64>,
    },
    RelayFlasher {
        component_id: StableId,
        energized: bool,
        output_on: bool,
        timing: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        last_transition_time_seconds: Option<f64>,
    },
    RelayStarDelta {
        component_id: StableId,
        energized: bool,
        star_on: bool,
        timing: bool,
        delta_on: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        last_transition_time_seconds: Option<f64>,
    },
    RelayControlOffDelay {
        component_id: StableId,
        energized: bool,
        output_on: bool,
        timing: bool,
        control_on: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        last_transition_time_seconds: Option<f64>,
    },
    RelayControlPulse {
        component_id: StableId,
        energized: bool,
        output_on: bool,
        timing: bool,
        control_on: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        last_transition_time_seconds: Option<f64>,
    },
    Relay {
        component_id: StableId,
        state: RelayContactState,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        last_transition_time_seconds: Option<f64>,
    },
    Fuse {
        component_id: StableId,
        state: FuseState,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        last_transition_time_seconds: Option<f64>,
    },
    Switch {
        component_id: StableId,
        position: SwitchPosition,
        // Whether the contact is closed. The Engine decides it; a reader never infers it.
        conducting: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        last_transition_time_seconds: Option<f64>,
    },
    PushButton {
        component_id: StableId,
        position: PushButtonPosition,
        conducting: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        last_transition_time_seconds: Option<f64>,
    },
    Contactor {
        component_id: StableId,
        state: RelayContactState,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        last_transition_time_seconds: Option<f64>,
    },
}

impl DeviceState {
    pub fn component_id(&self) -> &StableId {
        match self {
            Self::LimitSwitch { component_id, .. }
            | Self::EmergencyStop { component_id, .. }
            | Self::SelectorSwitch { component_id, .. }
            | Self::KeySwitch { component_id, .. }
            | Self::FrequencyConverter { component_id, .. }
            | Self::Led { component_id, .. }
            | Self::ZenerDiode { component_id, .. }
            | Self::MosfetN { component_id, .. }
            | Self::OperationalAmplifier { component_id, .. }
            | Self::Lamp { component_id, .. }
            | Self::Indicator { component_id, .. }
            | Self::Solenoid { component_id, .. }
            | Self::Valve { component_id, .. }
            | Self::Buzzer { component_id, .. }
            | Self::RelayOnDelay { component_id, .. }
            | Self::RelayOffDelay { component_id, .. }
            | Self::RelayPulseOn { component_id, .. }
            | Self::RelayPulseOff { component_id, .. }
            | Self::RelayOnOffDelay { component_id, .. }
            | Self::RelayFlasher { component_id, .. }
            | Self::RelayStarDelta { component_id, .. }
            | Self::RelayControlOffDelay { component_id, .. }
            | Self::RelayControlPulse { component_id, .. }
            | Self::Relay { component_id, .. }
            | Self::Fuse { component_id, .. }
            | Self::Switch { component_id, .. }
            | Self::PushButton { component_id, .. }
            | Self::Contactor { component_id, .. } => component_id,
        }
    }
}

/// Where the output of an operational amplifier stands against its limits.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "OperationalAmplifierState.ts")]
pub enum OperationalAmplifierState {
    Linear,
    ClippedLow,
    ClippedHigh,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "FuseState.ts")]
pub enum FuseState {
    Intact,
    Tripped,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export, export_to = "ResultSlot.ts")]
pub struct ResultSlot {
    pub key: String,
    pub component_id: StableId,
    pub quantity: ResultQuantity,
    pub unit: Unit,
    pub sign_convention: ResultSignConvention,
    pub offset: u32,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export, export_to = "ResultLayout.ts")]
pub struct ResultLayout {
    pub layout_version: u32,
    pub value_count: u32,
    pub slots: Vec<ResultSlot>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export, export_to = "FrameMetadata.ts")]
pub struct FrameMetadata {
    pub run_id: StableId,
    pub document_revision: String,
    pub layout_version: u32,
    pub simulation_step: u64,
    pub simulation_time_seconds: f64,
    pub frame_sequence: u64,
}

/// Values are ordered by `ResultLayout::slots`; the Tauri bridge chooses the byte transport.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export, export_to = "ResultSnapshot.ts")]
pub struct ResultSnapshot {
    pub metadata: FrameMetadata,
    pub values: Vec<f64>,
    #[serde(default)]
    pub states: Vec<DeviceState>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export, export_to = "CompileRequest.ts")]
pub struct CompileRequest {
    pub schematic: Schematic,
    pub geometry: GeometryEnvelope,
    pub document_revision: String,
    // Faults of the Stage 5 contract. An absent list means no faults. They are an input of
    // this compile only and are never part of the schematic.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub faults: Option<Vec<crate::FaultSpec>>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(
    tag = "status",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
#[ts(export, export_to = "CompileResult.ts")]
pub enum CompileResult {
    Success {
        run_id: StableId,
        layout: ResultLayout,
        internal_substeps: u32,
        initial_snapshot: ResultSnapshot,
        diagnostics: Vec<Diagnostic>,
    },
    Failure {
        diagnostics: Vec<Diagnostic>,
    },
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export, export_to = "SetParameterRequest.ts")]
pub struct SetParameterRequest {
    pub run_id: StableId,
    pub expected_document_revision: String,
    pub document_revision: String,
    pub component_id: StableId,
    pub parameter_id: ParameterId,
    pub value: f64,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(
    tag = "status",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
#[ts(export, export_to = "SetParameterResult.ts")]
pub enum SetParameterResult {
    Success {
        snapshot: ResultSnapshot,
        internal_substeps: u32,
        diagnostics: Vec<Diagnostic>,
    },
    Failure {
        diagnostics: Vec<Diagnostic>,
    },
}

/// Moves one switch or push button of the active run (Stage 6 contract section 4.2). It
/// follows `SetParameterRequest`: the same run and revision rules.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export, export_to = "SetOperatorStateRequest.ts")]
pub struct SetOperatorStateRequest {
    pub run_id: StableId,
    pub expected_document_revision: String,
    pub document_revision: String,
    pub component_id: StableId,
    pub position: OperatorPosition,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(
    tag = "status",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
#[ts(export, export_to = "SetOperatorStateResult.ts")]
pub enum SetOperatorStateResult {
    Success {
        snapshot: ResultSnapshot,
        internal_substeps: u32,
        diagnostics: Vec<Diagnostic>,
    },
    Failure {
        diagnostics: Vec<Diagnostic>,
    },
}

/// A message that travels beside the frames of a live stream (docs/contracts/
/// stage-7-nonlinear-circuits.md section 6.3). The application builds it from what the Engine
/// reported; the interface shows it and never infers it from a missing frame.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[ts(export, export_to = "StreamNotice.ts")]
pub enum StreamNotice {
    /// The run stopped on an Engine error. The run, the revision, and the step are those of
    /// the last committed snapshot, which stays the latest one; nothing partial follows it.
    RunStopped {
        run_id: StableId,
        document_revision: String,
        #[ts(type = "number")]
        simulation_step: u64,
        diagnostics: Vec<Diagnostic>,
    },
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export, export_to = "AdvanceRequest.ts")]
pub struct AdvanceRequest {
    pub run_id: StableId,
    pub step_count: u32,
}

/// A bounded request for selected result-layout signals from an active run.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "TraceRequest.ts")]
pub struct TraceRequest {
    pub run_id: StableId,
    pub layout_version: u32,
    pub signal_keys: Vec<String>,
    pub query: TraceQuery,
    pub max_points: u32,
}

/// Selects a stored range or samples newer than the caller's previous cursor.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[ts(export, export_to = "TraceQuery.ts")]
pub enum TraceQuery {
    History {
        #[ts(type = "number")]
        start_step: u64,
        #[ts(type = "number")]
        end_step: u64,
    },
    NewSamples {
        #[ts(type = "number")]
        after_step: u64,
        after_document_revision: String,
    },
}

/// The identity and SI unit of one selected result-layout signal.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "TraceSignal.ts")]
pub struct TraceSignal {
    pub key: String,
    pub unit: Unit,
}

/// One decimated trace point. Each min/max vector follows `TraceBatch::signals` order.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "TracePoint.ts")]
pub struct TracePoint {
    pub simulation_step: u64,
    pub minimum_values: Vec<f64>,
    pub maximum_values: Vec<f64>,
}

/// Run and retention metadata attached to a bounded trace response.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "TraceBatchMetadata.ts")]
pub struct TraceBatchMetadata {
    pub run_id: StableId,
    pub document_revision: String,
    pub layout_version: u32,
    pub sample_interval_seconds: f64,
    pub history_samples: u32,
    pub oldest_sample_step: Option<u64>,
    pub latest_sample_step: Option<u64>,
    pub first_sample_step: Option<u64>,
    pub last_sample_step: Option<u64>,
    pub sample_count: u32,
    pub missed_samples: u64,
    pub replaced: bool,
}

/// Transport-independent trace data returned by the Engine.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "TraceBatch.ts")]
pub struct TraceBatch {
    pub metadata: TraceBatchMetadata,
    pub signals: Vec<TraceSignal>,
    pub points: Vec<TracePoint>,
}

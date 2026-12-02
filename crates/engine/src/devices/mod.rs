//! Device behavior is separate from the serialized schematic variants.
mod bjt;
pub(crate) use bjt::BjtDevice;
mod diode;
pub(crate) use diode::DiodeDevice;

mod capacitor;
mod contactor;
mod controls;
mod converter;
mod fuse;
mod indicator;
mod induction_motor;
mod inductor;
mod linked_contacts;
mod motor;
mod relay;
mod resistor;
mod selector;
mod semiconductors;
pub(crate) use selector::SelectorDevice;
mod source;
mod switchgear;
mod wattmeter;
mod windings;

use crate::{DeviceState, Diagnostic, StableId};

use super::mna::{MnaSystem, NodeVariables};

pub(crate) use capacitor::{CapacitorDevice, CapacitorMode};
pub(crate) use contactor::{ContactorDevice, ContactorPoles};
pub(crate) use controls::{ControlCoilDevice, DrivenContactDevice};
pub(crate) use converter::FrequencyConverterDevice;
pub(crate) use fuse::FuseDevice;
pub(crate) use indicator::{IndicatorDevice, IndicatorRule};
pub(crate) use induction_motor::{
    FramedMotorDevice, InductionMotorDevice, MotorHistory, MotorInterval, MotorParameters,
    MotorStateLimits, motor_history,
};
pub(crate) use inductor::{InductorDevice, InductorMode};
pub(crate) use linked_contacts::{LinkedContacts, LinkedPole, POWER_CONTACT_OPEN_RESISTANCE_OHMS};
pub(crate) use motor::{PmdcMotorDevice, PmdcMotorMode};
pub(crate) use relay::{RelayCoilMode, RelayDevice};
pub(crate) use resistor::{ExposedPartDevice, ResistorDevice};
pub(crate) use semiconductors::{LedDevice, MosfetDevice, OpAmpDevice, ZenerDevice};
pub(crate) use source::{DcVoltageSourceDevice, ThreePhaseSourceDevice};
pub(crate) use switchgear::{
    BreakerDevice, BreakerState, OverloadDevice, OverloadState, RcdDevice, RcdState,
    coil_contact_state, detector_step,
};
pub(crate) use wattmeter::WattmeterDevice;
pub(crate) use windings::{Winding, WindingDevice, WindingHistory, WindingMode, WindingNetwork};

#[derive(Clone, Copy, Debug)]
pub(crate) struct Terminals {
    pub pin1: usize,
    pub pin2: usize,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum IntegrationMethod {
    Trapezoidal,
    BackwardEuler,
}

#[derive(Clone, Debug)]
pub(crate) struct DeviceResult {
    pub component_id: StableId,
    pub voltage_volts: f64,
    pub current_amps: f64,
    pub extra_values: Vec<(String, f64)>,
    pub state: Option<DeviceState>,
}

pub(crate) trait Device {
    /// Nonlinear constitutive laws are evaluated separately from the linear stamp.
    fn nonlinear(&self) -> Option<&dyn crate::newton::NonlinearDevice> {
        None
    }
    fn stamp(&self, system: &mut MnaSystem, variables: &NodeVariables) -> Result<(), Diagnostic>;
    fn result(
        &self,
        node_voltages: &[f64],
        solution_values: &[f64],
    ) -> Result<DeviceResult, Diagnostic>;
}

pub(crate) fn component_diagnostic(code: crate::DiagnosticCode, id: &StableId) -> Diagnostic {
    Diagnostic::error(
        code,
        vec![crate::DiagnosticReference::Component {
            component_id: id.clone(),
        }],
    )
}

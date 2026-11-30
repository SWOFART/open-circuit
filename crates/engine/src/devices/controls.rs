use crate::{DeviceState, Diagnostic, DiagnosticCode, RelayContactState, StableId};

use super::relay::{RelayCoilMode, coil_companion};
use super::{Device, DeviceResult, LinkedContacts, LinkedPole, Terminals, component_diagnostic};
use crate::mna::{MnaSystem, NodeVariables};

pub(crate) struct ControlCoilDevice {
    pub component_id: StableId,
    pub terminals: Terminals,
    pub resistance: f64,
    pub inductance: f64,
    pub state: RelayContactState,
    pub last_transition_time_seconds: Option<f64>,
    pub mode: RelayCoilMode,
}

impl Device for ControlCoilDevice {
    fn stamp(&self, system: &mut MnaSystem, variables: &NodeVariables) -> Result<(), Diagnostic> {
        let Terminals { pin1, pin2 } = self.terminals;
        let success = match self.mode {
            RelayCoilMode::OperatingPoint => {
                system.stamp_conductance(variables, pin1, pin2, 1.0 / self.resistance)
            }
            RelayCoilMode::Initial { current_amps } => {
                system.stamp_current_injection(variables, pin1, pin2, -current_amps)
            }
            RelayCoilMode::Transient { .. } => {
                let (conductance, history) = self.companion()?;
                system.stamp_norton(variables, pin1, pin2, conductance, -history)
            }
        };
        success.then_some(()).ok_or_else(|| {
            component_diagnostic(DiagnosticCode::InvalidParameter, &self.component_id)
        })
    }

    fn result(&self, voltages: &[f64], _: &[f64]) -> Result<DeviceResult, Diagnostic> {
        let voltage = voltages[self.terminals.pin1] - voltages[self.terminals.pin2];
        let current = match self.mode {
            RelayCoilMode::OperatingPoint => voltage / self.resistance,
            RelayCoilMode::Initial { current_amps } => current_amps,
            RelayCoilMode::Transient { .. } => {
                let (conductance, history) = self.companion()?;
                conductance * voltage + history
            }
        };
        if !voltage.is_finite() || !current.is_finite() {
            return Err(component_diagnostic(
                DiagnosticCode::NonFiniteState,
                &self.component_id,
            ));
        }
        let id = self.component_id.as_str();
        Ok(DeviceResult {
            component_id: self.component_id.clone(),
            voltage_volts: voltage,
            current_amps: current,
            extra_values: vec![
                (format!("{id}/coil/voltage"), voltage),
                (format!("{id}/coil/current"), current),
            ],
            state: Some(relay_state(
                &self.component_id,
                self.state,
                self.last_transition_time_seconds,
            )),
        })
    }
}

impl ControlCoilDevice {
    fn companion(&self) -> Result<(f64, f64), Diagnostic> {
        coil_companion(
            &self.component_id,
            self.mode,
            self.resistance,
            self.inductance,
        )
    }
}

pub(crate) struct DrivenContactDevice {
    pub component_id: StableId,
    pub poles: Vec<LinkedPole>,
    pub resistance: f64,
    pub state: RelayContactState,
    pub last_transition_time_seconds: Option<f64>,
}

impl DrivenContactDevice {
    fn contacts(&self) -> LinkedContacts<'_> {
        LinkedContacts {
            poles: &self.poles,
            active: self.state == RelayContactState::Picked,
        }
    }
}

impl Device for DrivenContactDevice {
    fn stamp(&self, system: &mut MnaSystem, variables: &NodeVariables) -> Result<(), Diagnostic> {
        self.contacts()
            .stamp(&self.component_id, self.resistance, system, variables)
    }

    fn result(&self, voltages: &[f64], _: &[f64]) -> Result<DeviceResult, Diagnostic> {
        let mut values = Vec::with_capacity(self.poles.len() * 2);
        let contacts = self.contacts();
        contacts.append_results(&self.component_id, self.resistance, voltages, &mut values)?;
        let primary = self
            .poles
            .iter()
            .position(|pole| pole.closed_when_active == contacts.active)
            .unwrap_or(0)
            * 2;
        Ok(DeviceResult {
            component_id: self.component_id.clone(),
            voltage_volts: values[primary].1,
            current_amps: values[primary + 1].1,
            extra_values: values,
            state: Some(relay_state(
                &self.component_id,
                self.state,
                self.last_transition_time_seconds,
            )),
        })
    }
}

fn relay_state(id: &StableId, state: RelayContactState, time: Option<f64>) -> DeviceState {
    DeviceState::Relay {
        component_id: id.clone(),
        state,
        last_transition_time_seconds: time,
    }
}

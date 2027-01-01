//! Public-step state machine for the time relays.

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum DelayMode {
    On,
    Off,
    OnOff,
    PulseOn,
    PulseOff,
    /// Alternating phases, closed first when `start_on`.
    Flasher {
        start_on: bool,
    },
    /// Star, a changeover pause, then delta.
    StarDelta,
    /// Off-delay started by the control signal of a supplied relay.
    ControlOffDelay,
    /// One pulse on each rising edge of the control signal.
    ControlPulse,
}

impl DelayMode {
    /// The function of a time relay coil, which validation keeps in 1 to 7.
    pub(crate) fn of_function(function: f64, start_with_pulse: f64) -> Self {
        match function as u8 {
            2 => Self::Off,
            3 => Self::OnOff,
            4 => Self::PulseOn,
            5 => Self::PulseOff,
            6 => Self::Flasher {
                start_on: start_with_pulse == 1.0,
            },
            7 => Self::StarDelta,
            _ => Self::On,
        }
    }
}

/// Durations in public steps. A pulse is timed by `on`.
/// A flasher stays closed for `on` and open for `off`. A star-delta relay keeps
/// star closed for `on` and pauses for `off`.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct Durations {
    pub(crate) on: u64,
    pub(crate) off: u64,
}

impl From<u64> for Durations {
    fn from(steps: u64) -> Self {
        Self {
            on: steps,
            off: steps,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct TimerState {
    pub(crate) energized: bool,
    pub(crate) output_on: bool,
    /// The second output of a star-delta relay, whose star output is `output_on`.
    pub(crate) delta_on: bool,
    /// The control input detector of a relay with a B1 input.
    pub(crate) control_on: bool,
    /// Supply and control input both energized at the last sample.
    signal: bool,
    pending_since: Option<u64>,
    pub(crate) transition_step: Option<u64>,
    /// The smoothed mean square of the coil current of a time relay coil, which holds it across
    /// the zero crossings of an alternating current. The other time relays have none.
    pub(crate) sense_mean_square: Option<f64>,
    /// The coil current of the last accepted solve, the start of the next detector interval.
    pub(crate) sense_current_amps: f64,
}

impl TimerState {
    pub(crate) fn timing(self) -> bool {
        self.pending_since.is_some()
    }

    pub(crate) fn elapsed_steps(self, step: u64) -> u64 {
        self.pending_since.map_or(0, |start| step - start)
    }

    /// Sample the B1 detector, before `sample` on the same solution.
    pub(crate) fn sample_control(
        &mut self,
        current_amps: f64,
        pickup_amps: f64,
        dropout_amps: f64,
    ) {
        let current = current_amps.abs();
        self.control_on = if self.control_on {
            current > dropout_amps
        } else {
            current >= pickup_amps
        };
    }

    /// Apply a settled detector sample before checking the deadline at that same step.
    pub(crate) fn sample(
        &mut self,
        mode: DelayMode,
        current_amps: f64,
        pickup_amps: f64,
        dropout_amps: f64,
        durations: impl Into<Durations>,
        step: u64,
    ) -> bool {
        let current = current_amps.abs();
        let was_energized = self.energized;
        self.energized = if was_energized {
            current > dropout_amps
        } else {
            current >= pickup_amps
        };
        let energized = self.energized;
        let durations = durations.into();

        let was_delta_on = self.delta_on;
        let signal = energized && self.control_on;
        let signal_rose = signal && !self.signal;
        self.signal = signal;
        let next_output = match mode {
            DelayMode::On => self.delayed(durations.on, 0, step),
            DelayMode::Off => self.delayed(0, durations.off, step),
            DelayMode::OnOff => self.delayed(durations.on, durations.off, step),
            DelayMode::PulseOn => {
                self.pulse(energized, energized && !was_energized, durations.on, step)
            }
            DelayMode::PulseOff => {
                self.pulse(!energized, was_energized && !energized, durations.on, step)
            }
            DelayMode::Flasher { start_on } => {
                self.cycle(energized && !was_energized, start_on, durations, step)
            }
            DelayMode::StarDelta => self.star_delta(energized && !was_energized, durations, step),
            DelayMode::ControlOffDelay => self.control_off_delay(durations.off, step),
            DelayMode::ControlPulse => {
                // A rising edge is ignored while the pulse runs.
                let free = self
                    .pending_since
                    .is_none_or(|start| step - start >= durations.on);
                self.pulse(energized, signal_rose && free, durations.on, step)
            }
        };
        if next_output == self.output_on && self.delta_on == was_delta_on {
            return false;
        }
        self.output_on = next_output;
        self.transition_step = Some(step);
        true
    }

    /// The output follows the coil after the delay of that direction.
    fn delayed(&mut self, on_steps: u64, off_steps: u64, step: u64) -> bool {
        if self.energized == self.output_on {
            self.pending_since = None;
            return self.output_on;
        }
        let start = *self.pending_since.get_or_insert(step);
        let delay = if self.energized { on_steps } else { off_steps };
        if step - start < delay {
            return self.output_on;
        }
        self.pending_since = None;
        self.energized
    }

    /// Each phase starts on the step where the previous one ended, so periods do not drift.
    fn cycle(&mut self, rose: bool, start_on: bool, durations: Durations, step: u64) -> bool {
        if !self.energized {
            self.pending_since = None;
            return false;
        }
        if rose {
            self.pending_since = Some(step);
            return start_on;
        }
        let phase = if self.output_on {
            durations.on
        } else {
            durations.off
        };
        if self
            .pending_since
            .is_some_and(|start| step - start >= phase)
        {
            self.pending_since = Some(step);
            return !self.output_on;
        }
        self.output_on
    }

    /// Returns the star output and sets the delta output. Neither duration is zero,
    /// so the two are never on together.
    fn star_delta(&mut self, rose: bool, durations: Durations, step: u64) -> bool {
        if !self.energized {
            self.pending_since = None;
            self.delta_on = false;
            return false;
        }
        if rose {
            self.pending_since = Some(step);
            return true;
        }
        let Some(start) = self.pending_since else {
            return false;
        };
        if self.output_on {
            if step - start < durations.on {
                return true;
            }
            self.pending_since = Some(step);
        } else if step - start >= durations.off {
            self.pending_since = None;
            self.delta_on = true;
        }
        false
    }

    /// Closed with the control signal, then for `steps` after it ends. Losing the
    /// supply opens the output at once.
    fn control_off_delay(&mut self, steps: u64, step: u64) -> bool {
        if !self.energized || self.signal || !self.output_on {
            self.pending_since = None;
            return self.signal;
        }
        let start = *self.pending_since.get_or_insert(step);
        if step - start < steps {
            return true;
        }
        self.pending_since = None;
        false
    }

    /// The output is on exactly while a pulse runs. Losing `allowed` ends it.
    fn pulse(&mut self, allowed: bool, trigger: bool, steps: u64, step: u64) -> bool {
        if !allowed {
            self.pending_since = None;
        } else if trigger {
            self.pending_since = Some(step);
        }
        if self
            .pending_since
            .is_some_and(|start| step - start >= steps)
        {
            self.pending_since = None;
        }
        self.pending_since.is_some()
    }
}

/// Recognize exact whole milliseconds despite multiplication rounding.
pub(crate) fn delay_steps(seconds: f64) -> u64 {
    let steps = seconds * 1_000.0;
    let nearest = steps.round();
    if seconds == nearest / 1_000.0 {
        nearest as u64
    } else {
        steps.ceil() as u64
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_time_relay_coil_has_no_live_parameters() {
        let request: crate::CompileRequest = serde_json::from_str(include_str!(
            "../../../tests/golden/stage-20/pulse-control.request.json"
        ))
        .unwrap();
        let mut schematic = request.schematic;
        let coil =
            crate::StableId::parse("00000000-0000-4000-8000-000000000003".to_owned()).unwrap();
        for parameter in [
            crate::ParameterId::Function,
            crate::ParameterId::TimeSeconds,
            crate::ParameterId::CoilResistanceOhms,
        ] {
            assert!(!crate::engine::update_parameter(
                &mut schematic,
                &coil,
                parameter,
                2.0
            ));
        }
    }

    fn sample(timer: &mut TimerState, mode: DelayMode, current: f64, step: u64) -> bool {
        timer.sample(mode, current, 0.08, 0.04, delay_steps(0.0035), step)
    }

    #[test]
    fn whole_and_fractional_delays_use_public_step_deadlines() {
        assert_eq!(delay_steps(0.0), 0);
        assert_eq!(delay_steps(0.003), 3);
        assert_eq!(delay_steps(0.0035), 4);
        let mut timer = TimerState::default();
        assert!(!sample(&mut timer, DelayMode::On, 0.08, 0));
        assert!(!sample(&mut timer, DelayMode::On, 0.05, 3));
        assert_eq!(timer.elapsed_steps(3), 3);
        assert!(sample(&mut timer, DelayMode::On, 0.05, 4));
        assert_eq!(timer.transition_step, Some(4));
        assert!(!timer.timing());
        assert!(sample(&mut timer, DelayMode::On, 0.04, 5));
    }

    #[test]
    fn opposite_input_at_the_deadline_cancels_pending_transition() {
        let mut on = TimerState::default();
        assert!(!sample(&mut on, DelayMode::On, 0.1, 0));
        assert!(!sample(&mut on, DelayMode::On, 0.0, 4));
        assert!(!on.timing());
        assert!(!on.output_on);

        let mut off = TimerState::default();
        assert!(sample(&mut off, DelayMode::Off, -0.1, 0));
        assert!(!sample(&mut off, DelayMode::Off, 0.0, 1));
        assert!(!sample(&mut off, DelayMode::Off, 0.1, 5));
        assert!(off.output_on);
        assert!(!off.timing());
        assert!(!sample(&mut off, DelayMode::Off, 0.0, 6));
        assert!(sample(&mut off, DelayMode::Off, 0.0, 10));
        assert!(!off.output_on);
    }

    #[test]
    fn zero_delay_settles_at_step_zero() {
        let mut timer = TimerState::default();
        assert!(timer.sample(DelayMode::On, 0.08, 0.08, 0.04, 0, 0));
        assert_eq!(timer.transition_step, Some(0));
        assert!(timer.output_on);
    }

    /// Every Stage 20 fixture without circuit feedback, sampled step for step.
    /// The deadline cases need inputs that change in the sampled solution, which
    /// operator edits between public steps cannot produce.
    #[test]
    fn stage_20_fixtures_match_step_for_step() {
        let file: serde_json::Value = serde_json::from_str(include_str!(
            "../../../tests/golden/stage-20/time-relays.json"
        ))
        .unwrap();
        let mut checked = 0;
        for (id, case) in file["cases"].as_object().unwrap() {
            let mode = match case["type"].as_str().unwrap() {
                "relay_pulse_on" => DelayMode::PulseOn,
                "relay_pulse_off" => DelayMode::PulseOff,
                "relay_on_off_delay" => DelayMode::OnOff,
                "relay_flasher" => DelayMode::Flasher {
                    start_on: case["settings"]["startWithPulse"] == 1,
                },
                "relay_star_delta" => DelayMode::StarDelta,
                "relay_control_off_delay" => DelayMode::ControlOffDelay,
                "relay_control_pulse" => DelayMode::ControlPulse,
                _ => continue,
            };
            if !case["feedback"].is_null() {
                continue;
            }
            let steps = |name: &str| case["settings"][name].as_f64().map(delay_steps);
            let durations = Durations {
                on: steps("pulseSeconds")
                    .or_else(|| steps("onDelaySeconds"))
                    .or_else(|| steps("onSeconds"))
                    .or_else(|| steps("starSeconds"))
                    .or_else(|| steps("delaySeconds"))
                    .unwrap(),
                off: steps("offDelaySeconds")
                    .or_else(|| steps("offSeconds"))
                    .or_else(|| steps("changeoverSeconds"))
                    .or_else(|| steps("delaySeconds"))
                    .unwrap_or(0),
            };
            for segment in case["segments"].as_array().unwrap() {
                let level = |changes: &serde_json::Value, step: u64| {
                    changes
                        .as_array()
                        .into_iter()
                        .flatten()
                        .take_while(|change| change[0].as_u64().unwrap() <= step)
                        .last()
                        .is_some_and(|change| change[1].as_bool().unwrap())
                };
                let expected = &segment["expected"];
                let mut timer = TimerState::default();
                for step in 0..=segment["lastStep"].as_u64().unwrap() {
                    let current = if level(&segment["inputs"]["coil"], step) {
                        0.1
                    } else {
                        0.0
                    };
                    let control = if level(&segment["inputs"]["b1"], step) {
                        0.01
                    } else {
                        0.0
                    };
                    timer.sample_control(control, 0.008, 0.004);
                    timer.sample(mode, current, 0.08, 0.04, durations, step);
                    let changes = &expected["changes"];
                    if mode == DelayMode::StarDelta {
                        assert_eq!(
                            (timer.output_on, timer.delta_on),
                            (
                                level(&changes["star"], step),
                                level(&changes["delta"], step)
                            ),
                            "{id} outputs at step {step}"
                        );
                    } else {
                        assert_eq!(
                            timer.output_on,
                            level(&changes["output"], step),
                            "{id} output at step {step}"
                        );
                    }
                    let phase = expected["phases"].as_array().unwrap().iter().find(|phase| {
                        phase[0].as_u64().unwrap() <= step
                            && phase[1].as_u64().is_none_or(|end| step < end)
                    });
                    assert_eq!(
                        timer.timing(),
                        phase.is_some(),
                        "{id} timing at step {step}"
                    );
                    assert_eq!(
                        timer.elapsed_steps(step),
                        phase.map_or(0, |phase| step - phase[0].as_u64().unwrap()),
                        "{id} elapsed at step {step}"
                    );
                }
            }
            checked += 1;
        }
        assert!(checked > 40, "only {checked} cases matched");
    }
}

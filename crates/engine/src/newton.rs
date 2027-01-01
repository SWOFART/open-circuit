//! Stage 7 bounded iteration. Device laws stay behind `NonlinearDevice`;
//! limiting and continuation never change the reported physical solution.
#[cfg(test)]
#[path = "newton_tests.rs"]
mod tests;
use crate::{
    DiagnosticCode, StableId,
    mna::{MnaSystem, NodeVariables},
    solver::SolverError,
};

pub(crate) const NEWTON_RELTOL: f64 = 1e-9;
pub(crate) const NEWTON_VNTOL: f64 = 1e-9;
pub(crate) const NEWTON_BRANCH_ABSTOL: f64 = 1e-12;
pub(crate) const NEWTON_ITOL: f64 = 1e-15;
pub(crate) const NEWTON_SPEED_ABSTOL: f64 = 1e-9;
pub(crate) const NEWTON_TORQUE_ABSTOL: f64 = 1e-15;
pub(crate) const NEWTON_MAX_ITERATIONS: usize = 100;
/// After this many iterations without meeting the update tolerance the update is judged
/// against the round-off floor of the solve instead.
const NEWTON_STALL_ITERATIONS: usize = 20;
/// The round-off floor, relative to the largest node voltage of the system.
const NEWTON_STALL_RELTOL: f64 = 1e-6;
/// The largest physical residual such an iterate may leave, in amperes (volts for a branch row).
const NEWTON_STALL_RESIDUAL: f64 = 1e-6;
pub(crate) const THERMAL_VOLTAGE: f64 = 0.02586492578632875;

#[derive(Clone, Default)]
pub(crate) struct SolverMemory {
    pub nodes: std::collections::HashMap<usize, f64>,
    /// Display reference and exponentially weighted mean square of each supplied wire node.
    pub node_mean_squares: std::collections::HashMap<usize, (usize, f64)>,
    /// Numerical gauge used by each node in the last successful solve.
    pub reference_domains: std::collections::HashMap<usize, usize>,
    pub probe_netlist: Option<std::sync::Arc<crate::netlist::Netlist>>,
    pub junctions: std::collections::HashMap<StableId, Vec<f64>>,
    /// Operating-point branch unknowns retained only for DC sweep continuation.
    pub sweep_branch_currents: std::collections::HashMap<String, f64>,
    pub induction_motors: std::collections::HashMap<StableId, crate::devices::MotorHistory>,
    pub windings: std::collections::HashMap<StableId, crate::devices::WindingHistory>,
}

/// A junction voltage is positive minus negative, including the PNP polarity.
#[derive(Clone, Copy)]
pub(crate) struct Junction {
    pub positive: usize,
    pub negative: usize,
    pub thermal_voltage: f64,
    pub saturation_current: f64,
    /// A junction obeys an exponential law and is limited and range-checked. A port only
    /// supplies the voltage between two nodes to a device whose law is not exponential
    /// (the channel of a MOSFET, the controlled output of an amplifier).
    pub exponential: bool,
}

impl Junction {
    /// A voltage port: no limiting, no exponent range, no thermal voltage.
    pub(crate) fn port(positive: usize, negative: usize) -> Self {
        Self {
            positive,
            negative,
            thermal_voltage: THERMAL_VOLTAGE,
            saturation_current: 1.0,
            exponential: false,
        }
    }
}

/// Terms are kept separate for the physical residual's rounding scale.
pub(crate) struct TerminalCurrent {
    pub node: usize,
    pub terms: Vec<f64>,
}

pub(crate) struct Evaluation {
    pub currents: Vec<TerminalCurrent>,
    /// (terminal row node, terminal column node, dI_row / dV_column).
    pub derivatives: Vec<(usize, usize, f64)>,
}

/// A nonlinear product added to an MNA residual row. The base stamp
/// supplies the linear terms of the same equation.
pub(crate) struct BilinearTerm {
    pub row: usize,
    pub left: usize,
    pub right: usize,
    pub coefficient: f64,
}

pub(crate) trait NonlinearDevice {
    fn id(&self) -> &StableId;
    fn junctions(&self) -> Vec<Junction>;
    /// All junction voltages supplied here may be limited during stamping, but
    /// residual evaluation always supplies the unlimited solution differences.
    fn evaluate(&self, junction_voltages: &[f64]) -> Evaluation;

    fn bilinear_terms(&self) -> &[BilinearTerm] {
        &[]
    }
}

/// exp(x)-1 and its derivative; tangent continuation is used only for iteration.
pub(crate) fn junction_exponential(x: f64) -> (f64, f64) {
    if x <= 80.0 {
        (x.exp_m1(), x.exp())
    } else {
        let e = 80.0_f64.exp();
        (e * (1.0 + x - 80.0) - 1.0, e)
    }
}

pub(crate) fn limit_junction(new: f64, old: f64, j: Junction) -> f64 {
    if !j.exponential {
        return new;
    }
    let t = j.thermal_voltage;
    let critical = t * (t / (std::f64::consts::SQRT_2 * j.saturation_current)).ln();
    if new > critical && (new - old).abs() > 2.0 * t {
        if old > 0.0 {
            let arg = 1.0 + (new - old) / t;
            if arg > 0.0 {
                old + t * arg.ln()
            } else {
                critical
            }
        } else {
            t * (new / t).ln()
        }
    } else {
        new
    }
}

#[derive(Debug)]
pub(crate) struct SolveFailure {
    pub code: DiagnosticCode,
    /// Empty means reference every component in the island, as for linear LU failure.
    pub components: Vec<StableId>,
}

fn failure(code: DiagnosticCode, devices: &[&dyn NonlinearDevice]) -> SolveFailure {
    let mut components = devices.iter().map(|d| d.id().clone()).collect::<Vec<_>>();
    components.sort_by(|a, b| a.as_str().cmp(b.as_str()));
    components.dedup();
    SolveFailure { code, components }
}

#[derive(Clone, Copy)]
pub(crate) struct UnknownTolerance {
    pub update: f64,
    pub residual: f64,
}

pub(crate) fn solve(
    base: &MnaSystem,
    variables: &NodeVariables,
    devices: &[&dyn NonlinearDevice],
    tolerance: &[UnknownTolerance],
    initial: Vec<f64>,
    initial_junctions: Vec<Vec<f64>>,
) -> Result<(Vec<f64>, Vec<Vec<f64>>), SolveFailure> {
    if devices.is_empty() {
        return base
            .solve()
            .map(|s| (s.values, Vec::new()))
            .map_err(|_| SolveFailure {
                code: DiagnosticCode::SingularSystem,
                components: Vec::new(),
            });
    }
    let initial_valid = initial.len() == base.size()
        && tolerance.len() == base.size()
        && initial_junctions.len() == devices.len()
        && initial.iter().all(|x| x.is_finite())
        && tolerance.iter().all(|t| {
            t.update.is_finite() && t.update > 0.0 && t.residual.is_finite() && t.residual > 0.0
        })
        && devices.iter().zip(&initial_junctions).all(|(d, v)| {
            let js = d.junctions();
            js.len() == v.len()
                && v.iter().all(|x| x.is_finite())
                && js.iter().all(|j| {
                    !j.exponential
                        || (j.thermal_voltage.is_finite()
                            && j.thermal_voltage >= THERMAL_VOLTAGE
                            // An ideality factor of up to 4 (the LED and the zener diode).
                            && j.thermal_voltage <= 4.0 * THERMAL_VOLTAGE
                            && j.saturation_current.is_finite()
                            && j.saturation_current > 0.0)
                })
        });
    if !initial_valid {
        return Err(failure(DiagnosticCode::NonFiniteState, devices));
    }
    if let Some(solution) = stage(
        base,
        variables,
        devices,
        tolerance,
        initial.clone(),
        initial_junctions.clone(),
        0.0,
    )? {
        return check_range(solution, devices);
    }
    let (mut x, mut j) = (initial, initial_junctions);
    for g in [
        1e-2, 1e-3, 1e-4, 1e-5, 1e-6, 1e-7, 1e-8, 1e-9, 1e-10, 1e-11, 1e-12, 0.0,
    ] {
        let Some((next, junctions)) = stage(base, variables, devices, tolerance, x, j, g)? else {
            return Err(failure(DiagnosticCode::NonConvergence, devices));
        };
        x = next;
        j = junctions;
    }
    check_range((x, j), devices)
}

fn lu_failure(error: SolverError) -> SolveFailure {
    SolveFailure {
        code: if matches!(error, SolverError::NonFinite) {
            DiagnosticCode::NonFiniteState
        } else {
            DiagnosticCode::SingularSystem
        },
        components: Vec::new(),
    }
}

fn voltage(x: &[f64], variables: &NodeVariables, node: usize) -> f64 {
    variables.voltage_variable(node).map_or(0.0, |i| x[i])
}

fn junction_values(d: &dyn NonlinearDevice, x: &[f64], variables: &NodeVariables) -> Vec<f64> {
    d.junctions()
        .iter()
        .map(|j| voltage(x, variables, j.positive) - voltage(x, variables, j.negative))
        .collect()
}

fn check_range(
    solution: (Vec<f64>, Vec<Vec<f64>>),
    devices: &[&dyn NonlinearDevice],
) -> Result<(Vec<f64>, Vec<Vec<f64>>), SolveFailure> {
    for (d, voltages) in devices.iter().zip(&solution.1) {
        for (j, v) in d
            .junctions()
            .iter()
            .zip(voltages)
            .filter(|(j, _)| j.exponential)
        {
            let (value, derivative) = junction_exponential(v / j.thermal_voltage);
            if !value.is_finite() || !derivative.is_finite() {
                return Err(failure(DiagnosticCode::NonFiniteState, devices));
            }
        }
    }
    let bad = devices
        .iter()
        .zip(&solution.1)
        .filter(|(d, v)| {
            d.junctions()
                .iter()
                .zip(*v)
                .any(|(j, v)| j.exponential && v / j.thermal_voltage > 80.0)
        })
        .map(|(d, _)| *d)
        .collect::<Vec<_>>();
    if bad.is_empty() {
        Ok(solution)
    } else {
        Err(failure(DiagnosticCode::ModelRangeExceeded, &bad))
    }
}

type StageSolution = Option<(Vec<f64>, Vec<Vec<f64>>)>;

#[allow(clippy::too_many_arguments)]
fn stage(
    base: &MnaSystem,
    variables: &NodeVariables,
    devices: &[&dyn NonlinearDevice],
    tolerance: &[UnknownTolerance],
    mut old: Vec<f64>,
    mut limited: Vec<Vec<f64>>,
    conductance: f64,
) -> Result<StageSolution, SolveFailure> {
    #[cfg(test)]
    {
        tests::STAGES.with(|s| s.borrow_mut().push(conductance));
        if tests::FORCE_CONTINUATION.replace(false) {
            return Ok(None);
        }
    }
    let mut continuation_nodes = std::collections::BTreeSet::new();
    for d in devices {
        for j in d.junctions() {
            continuation_nodes.insert(j.positive);
            continuation_nodes.insert(j.negative);
        }
    }
    for iteration in 0..NEWTON_MAX_ITERATIONS {
        #[cfg(test)]
        tests::ITERATIONS.set(tests::ITERATIONS.get() + 1);
        let mut system = base.clone();
        for node in &continuation_nodes {
            if let Some(i) = variables.voltage_variable(*node) {
                system.add_matrix(i, i, conductance);
            }
        }
        for (d, js) in devices.iter().zip(&limited) {
            for term in d.bilinear_terms() {
                let left = old[term.left];
                let right = old[term.right];
                let dl = term.coefficient * right;
                let dr = term.coefficient * left;
                let intercept = dl * left;
                if !system.add_matrix(term.row, term.left, dl)
                    || !system.add_matrix(term.row, term.right, dr)
                    || !system.add_rhs(term.row, intercept)
                {
                    return Err(failure(DiagnosticCode::NonFiniteState, devices));
                }
            }
            let evaluation = d.evaluate(js);
            let mut intercepts = Vec::<(usize, f64)>::new();
            // Two terminals of a device may sit on one node (a diode-connected transistor, an
            // amplifier in a follower): their currents are one current of that node, or the
            // Jacobian correction below would be applied to each of them.
            for current in &evaluation.currents {
                let sum = current.terms.iter().sum::<f64>();
                match intercepts
                    .iter_mut()
                    .find(|(node, _)| *node == current.node)
                {
                    Some((_, total)) => *total += sum,
                    None => intercepts.push((current.node, sum)),
                }
            }
            if !evaluation
                .currents
                .iter()
                .flat_map(|c| &c.terms)
                .all(|v| v.is_finite())
                || !evaluation.derivatives.iter().all(|(_, _, g)| g.is_finite())
            {
                return Err(failure(DiagnosticCode::NonFiniteState, devices));
            }
            // Recover terminal potentials consistent with the limited junctions.
            // Devices provide derivatives, so the intercept can instead be formed
            // directly by their junction chain rule: G V* = sum (dI/dv_j) v_j.
            // Recover that product using junction incidence (at most two junctions).
            let junctions = d.junctions();
            let mut potentials = std::collections::BTreeMap::new();
            for _ in 0..=junctions.len() {
                for (j, v) in junctions.iter().zip(js) {
                    if !potentials.contains_key(&j.positive)
                        && !potentials.contains_key(&j.negative)
                    {
                        potentials.insert(j.negative, 0.0);
                    }
                    if let Some(p) = potentials.get(&j.negative).copied() {
                        potentials.insert(j.positive, p + v);
                    } else if let Some(p) = potentials.get(&j.positive).copied() {
                        potentials.insert(j.negative, p - v);
                    }
                }
            }
            for (row, col, g) in evaluation.derivatives {
                for (node, intercept) in &mut intercepts {
                    if *node == row {
                        *intercept -= g * potentials.get(&col).copied().unwrap_or(0.0);
                    }
                }
                if let (Some(r), Some(c)) = (
                    variables.voltage_variable(row),
                    variables.voltage_variable(col),
                ) {
                    system.add_matrix(r, c, g);
                }
            }
            for (node, current) in intercepts {
                if let Some(i) = variables.voltage_variable(node) {
                    system.add_rhs(i, -current);
                }
            }
        }
        let next = system.solve_equilibrated().map_err(lu_failure)?.values;
        if !next.iter().all(|v| v.is_finite()) {
            return Err(failure(DiagnosticCode::NonFiniteState, devices));
        }
        let unlimited = devices
            .iter()
            .map(|d| junction_values(*d, &next, variables))
            .collect::<Vec<_>>();
        let mut was_limited = false;
        let next_limited = devices
            .iter()
            .zip(&unlimited)
            .zip(&limited)
            .map(|((d, new), old)| {
                d.junctions()
                    .iter()
                    .zip(new)
                    .zip(old)
                    .map(|((j, new), old)| {
                        let v = limit_junction(*new, *old, *j);
                        was_limited |= v != *new;
                        v
                    })
                    .collect::<Vec<_>>()
            })
            .collect::<Vec<_>>();
        let update =
            next.iter().zip(&old).zip(tolerance).all(|((a, b), t)| {
                (a - b).abs() <= NEWTON_RELTOL * a.abs().max(b.abs()) + t.update
            });
        if !was_limited && update {
            let (converged, mut residual) = evaluate_residual(
                base,
                variables,
                devices,
                tolerance,
                &next,
                &unlimited,
                &continuation_nodes,
                conductance,
            )?;
            if converged {
                return Ok(Some((next, unlimited)));
            }
            if devices
                .iter()
                .any(|device| !device.bilinear_terms().is_empty())
            {
                // Re-solving for absolute unknowns can repeat the same
                // roundoff at a nearly unloaded winding terminal. Refine
                // with the physical residual and check the same tolerances.
                let mut estimate = next.clone();
                for _ in 0..3 {
                    let correction = system
                        .solve_correction(&residual)
                        .map_err(lu_failure)?
                        .values;
                    let refined = estimate
                        .iter()
                        .zip(correction)
                        .map(|(value, delta)| value + delta)
                        .collect::<Vec<_>>();
                    let small_correction =
                        refined
                            .iter()
                            .zip(&estimate)
                            .zip(tolerance)
                            .all(|((a, b), t)| {
                                (a - b).abs() <= NEWTON_RELTOL * a.abs().max(b.abs()) + t.update
                            });
                    let junctions = devices
                        .iter()
                        .map(|device| junction_values(*device, &refined, variables))
                        .collect::<Vec<_>>();
                    let (converged, refined_residual) = evaluate_residual(
                        base,
                        variables,
                        devices,
                        tolerance,
                        &refined,
                        &junctions,
                        &continuation_nodes,
                        conductance,
                    )?;
                    if converged && small_correction {
                        return Ok(Some((refined, junctions)));
                    }
                    estimate = refined;
                    residual = refined_residual;
                }
            }
        }
        // A junction with no series resistance conducts thousands of amperes beside the
        // open resistance of a contact: the solve then repeats with a round-off above the
        // update tolerance for ever. The physical equations are the judge of such an iterate.
        if !was_limited && !update && iteration >= NEWTON_STALL_ITERATIONS {
            let voltages = variables.voltage_variable_count();
            let floor = NEWTON_STALL_RELTOL
                * next[..voltages]
                    .iter()
                    .fold(0.0_f64, |largest, v| largest.max(v.abs()));
            // Branch currents, speeds and torques have no voltage floor: they are held to
            // the same relative bound of their own value.
            let stalled =
                next.iter()
                    .zip(&old)
                    .zip(tolerance)
                    .enumerate()
                    .all(|(i, ((a, b), t))| {
                        let bound = if i < voltages {
                            floor
                        } else {
                            NEWTON_STALL_RELTOL * a.abs().max(b.abs())
                        };
                        (a - b).abs() <= bound + t.update
                    });
            if stalled
                && evaluate_residual(
                    base,
                    variables,
                    devices,
                    tolerance,
                    &next,
                    &unlimited,
                    &continuation_nodes,
                    conductance,
                )?
                .1
                .iter()
                .all(|r| r.abs() <= NEWTON_STALL_RESIDUAL)
            {
                return Ok(Some((next, unlimited)));
            }
        }
        old = next;
        limited = next_limited;
    }
    Ok(None)
}

#[allow(clippy::too_many_arguments)]
fn evaluate_residual(
    base: &MnaSystem,
    variables: &NodeVariables,
    devices: &[&dyn NonlinearDevice],
    tolerance: &[UnknownTolerance],
    x: &[f64],
    junctions: &[Vec<f64>],
    nodes: &std::collections::BTreeSet<usize>,
    g: f64,
) -> Result<(bool, Vec<f64>), SolveFailure> {
    let mut residual = vec![0.0; x.len()];
    let mut scale = vec![0.0; x.len()];
    let mut roundoff = vec![0.0; x.len()];
    let mut additions = vec![0_usize; x.len()];
    let mut currents = Vec::new();
    for (i, terms) in base.terms.iter().enumerate() {
        currents.clear();
        for (coefficients, rhs) in terms {
            let magnitude = coefficients
                .iter()
                .map(|(j, a)| (a * x[*j]).abs())
                .sum::<f64>()
                + rhs.abs();
            // n products, n-1 additions, RHS subtraction, and allowance for
            // rounded stored operands: conservatively use 2n+2 operations.
            roundoff[i] += gamma(2 * coefficients.len() + 2) * magnitude;
            additions[i] += 1;
            let value = if let [(a, g), (b, h)] = &coefficients[..]
                && *g == -*h
                && *rhs == 0.0
            {
                g * (x[*a] - x[*b])
            } else {
                coefficients.iter().map(|(j, a)| a * x[*j]).sum::<f64>() - rhs
            };
            residual[i] += value;
            currents.push(value);
            if i >= variables.voltage_variable_count() {
                scale[i] += coefficients
                    .iter()
                    .map(|(j, a)| (a * x[*j]).abs())
                    .sum::<f64>()
                    + rhs.abs();
            }
        }
        if i < variables.voltage_variable_count() {
            let mut start = 0;
            for group in &base.current_groups[i] {
                scale[i] += currents[start..group.start]
                    .iter()
                    .map(|v| v.abs())
                    .sum::<f64>();
                scale[i] += currents[group.clone()].iter().sum::<f64>().abs();
                start = group.end;
            }
            scale[i] += currents[start..].iter().map(|v| v.abs()).sum::<f64>();
        }
    }
    for (row, a, b, e) in base.voltage_constraints.iter() {
        let (a, b) = (a.map_or(0.0, |i| x[i]), b.map_or(0.0, |i| x[i]));
        residual[*row] = a - b - e;
        scale[*row] = e.abs().max(a.abs()).max(b.abs());
        roundoff[*row] = gamma(4) * (a.abs() + b.abs() + e.abs());
        additions[*row] = 1;
    }
    for (d, js) in devices.iter().zip(junctions) {
        for term in d.bilinear_terms() {
            let product = (term.coefficient * x[term.left]) * x[term.right];
            residual[term.row] += product;
            scale[term.row] += product.abs();
            roundoff[term.row] += gamma(4) * product.abs();
            additions[term.row] += 1;
        }
        for c in d.evaluate(js).currents {
            if let Some(i) = variables.voltage_variable(c.node) {
                for term in c.terms {
                    residual[i] += term;
                    scale[i] += term.abs();
                    additions[i] += 1;
                }
            }
        }
    }
    for node in nodes {
        if let Some(i) = variables.voltage_variable(*node) {
            let current = g * x[i];
            residual[i] += current;
            scale[i] += current.abs();
            roundoff[i] += gamma(2) * current.abs();
            additions[i] += 1;
        }
    }
    // The solve stores every unknown with an absolute error of about the machine epsilon times
    // the largest potential of the system, whatever the unknown's own size. A node tied to the
    // rest only by a closed contact of 0.1 ohm (10 S) therefore carries a current error of about
    // 10 S * eps * 300 V, far above the femtoampere floor, though the node itself sits at a few
    // millivolts (issue 445). The residual allowance includes that term for the potentials in
    // each node row.
    let voltage_count = variables.voltage_variable_count();
    let potential_scale = x[..voltage_count]
        .iter()
        .fold(0.0_f64, |largest, value| largest.max(value.abs()));
    for (i, terms) in base.terms.iter().enumerate().take(voltage_count) {
        let conductance = terms
            .iter()
            .flat_map(|(coefficients, _)| coefficients.iter())
            .filter(|(j, _)| *j < voltage_count)
            .map(|(_, a)| a.abs())
            .sum::<f64>();
        roundoff[i] += gamma(4) * conductance * potential_scale;
    }
    for i in 0..x.len() {
        roundoff[i] += gamma(additions[i]) * scale[i];
    }
    if !residual
        .iter()
        .chain(&scale)
        .chain(&roundoff)
        .all(|v| v.is_finite())
    {
        return Err(failure(DiagnosticCode::NonFiniteState, devices));
    }
    let converged = residual
        .iter()
        .zip(&scale)
        .zip(tolerance)
        .zip(&roundoff)
        .all(|(((r, s), t), rounding)| r.abs() <= NEWTON_RELTOL * s + t.residual + rounding);
    Ok((converged, residual))
}

/// Conservative floating-point evaluation allowance approved in #118.
/// EPSILON (rather than half EPSILON) also covers rounded stored operands.
fn gamma(operations: usize) -> f64 {
    let m = operations as f64 * f64::EPSILON;
    if m < 1.0 {
        m / (1.0 - m)
    } else {
        f64::INFINITY
    }
}

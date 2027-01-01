//! Modified nodal analysis matrix assembly for Stage 1 devices.

use crate::solver::{DenseLuSolver, SolverError, SolverSolution};

pub(crate) struct NodeVariables {
    node_to_variable: Vec<Option<usize>>,
    voltage_variable_count: usize,
}

impl NodeVariables {
    pub(crate) fn for_island(
        node_count: usize,
        island_nodes: &[usize],
        reference_node: usize,
        additional_reference_nodes: &std::collections::HashSet<usize>,
    ) -> Self {
        let mut node_to_variable = vec![None; node_count];
        let mut voltage_variable_count = 0;
        for node in island_nodes.iter().copied() {
            if node != reference_node && !additional_reference_nodes.contains(&node) {
                node_to_variable[node] = Some(voltage_variable_count);
                voltage_variable_count += 1;
            }
        }
        Self {
            node_to_variable,
            voltage_variable_count,
        }
    }

    pub(crate) fn voltage_variable(&self, node: usize) -> Option<usize> {
        self.node_to_variable[node]
    }

    pub(crate) const fn voltage_variable_count(&self) -> usize {
        self.voltage_variable_count
    }
}

type LinearRowTerm = (Coefficients, f64);

/// The coefficients of one stamped term. Almost every stamp has at most two, which are stored in
/// place: the system is stamped again in every internal substep.
#[derive(Clone)]
pub(crate) enum Coefficients {
    Short(u8, [(usize, f64); 2]),
    Long(Vec<(usize, f64)>),
}

impl std::ops::Deref for Coefficients {
    type Target = [(usize, f64)];

    fn deref(&self) -> &Self::Target {
        match self {
            Self::Short(length, items) => &items[..usize::from(*length)],
            Self::Long(items) => items,
        }
    }
}

impl From<&[(usize, f64)]> for Coefficients {
    fn from(items: &[(usize, f64)]) -> Self {
        match *items {
            [] => Self::Short(0, [(0, 0.0); 2]),
            [first] => Self::Short(1, [first, (0, 0.0)]),
            [first, second] => Self::Short(2, [first, second]),
            _ => Self::Long(items.to_vec()),
        }
    }
}

/// An ideal-source row: its variable, the two node variables and the voltage.
pub(crate) type VoltageConstraint = (usize, Option<usize>, Option<usize>, f64);

#[derive(Clone)]
pub(crate) struct MnaSystem {
    // Row by row in one allocation: every Newton iteration copies it.
    matrix: Vec<f64>,
    rhs: Vec<f64>,
    // Shared, so that the copy of the system that every Newton iteration works on duplicates only
    // the matrix and the right-hand side: the rows' terms and constraints are read-only there.
    pub(crate) terms: std::sync::Arc<Vec<Vec<LinearRowTerm>>>,
    pub(crate) current_groups: std::sync::Arc<Vec<Vec<std::ops::Range<usize>>>>,
    pub(crate) voltage_constraints: std::sync::Arc<Vec<VoltageConstraint>>,
}

impl MnaSystem {
    pub(crate) fn new(variable_count: usize) -> Self {
        Self {
            matrix: vec![0.0; variable_count * variable_count],
            rhs: vec![0.0; variable_count],
            terms: std::sync::Arc::new(vec![Vec::new(); variable_count]),
            current_groups: std::sync::Arc::new(vec![Vec::new(); variable_count]),
            voltage_constraints: std::sync::Arc::new(Vec::new()),
        }
    }

    /// Keep a Norton branch's physical current together for the KCL scale.
    /// Its individual stamps remain separate for the arithmetic roundoff bound.
    pub(crate) fn stamp_norton(
        &mut self,
        variables: &NodeVariables,
        pin1: usize,
        pin2: usize,
        conductance: f64,
        injection: f64,
    ) -> bool {
        let starts = self.terms.iter().map(Vec::len).collect::<Vec<_>>();
        if !self.stamp_conductance(variables, pin1, pin2, conductance)
            || !self.stamp_current_injection(variables, pin1, pin2, injection)
        {
            return false;
        }
        for ((groups, terms), start) in std::sync::Arc::make_mut(&mut self.current_groups)
            .iter_mut()
            .zip(self.terms.iter())
            .zip(starts)
        {
            if start < terms.len() {
                groups.push(start..terms.len());
            }
        }
        true
    }

    /// Stamp conductance between two nodes: `G·(Vp−Vn)` enters pin 1 and leaves pin 2.
    pub(crate) fn stamp_conductance(
        &mut self,
        variables: &NodeVariables,
        pin1_node: usize,
        pin2_node: usize,
        conductance_siemens: f64,
    ) -> bool {
        if !conductance_siemens.is_finite() || conductance_siemens < 0.0 {
            return false;
        }
        let pin1 = variables.voltage_variable(pin1_node);
        let pin2 = variables.voltage_variable(pin2_node);
        if pin1 == pin2 {
            return true;
        }
        let (pair, negated) = match (pin1, pin2) {
            (Some(i), Some(j)) => (
                Coefficients::Short(2, [(i, conductance_siemens), (j, -conductance_siemens)]),
                Coefficients::Short(2, [(i, -conductance_siemens), (j, conductance_siemens)]),
            ),
            (Some(i), None) => (
                Coefficients::Short(1, [(i, conductance_siemens), (0, 0.0)]),
                Coefficients::Short(1, [(i, -conductance_siemens), (0, 0.0)]),
            ),
            (None, Some(j)) => (
                Coefficients::Short(1, [(j, -conductance_siemens), (0, 0.0)]),
                Coefficients::Short(1, [(j, conductance_siemens), (0, 0.0)]),
            ),
            (None, None) => unreachable!("two distinct pins include a variable"),
        };
        if let Some(i) = pin1 {
            std::sync::Arc::make_mut(&mut self.terms)[i].push((pair, 0.0));
        }
        if let Some(i) = pin2 {
            std::sync::Arc::make_mut(&mut self.terms)[i].push((negated, 0.0));
        }
        if let Some(pin1) = pin1
            && !self.add_matrix(pin1, pin1, conductance_siemens)
        {
            return false;
        }
        if let Some(pin2) = pin2
            && !self.add_matrix(pin2, pin2, conductance_siemens)
        {
            return false;
        }
        if let (Some(pin1), Some(pin2)) = (pin1, pin2)
            && (!self.add_matrix(pin1, pin2, -conductance_siemens)
                || !self.add_matrix(pin2, pin1, -conductance_siemens))
        {
            return false;
        }
        true
    }

    /// Stamp current injected into pin 1 and drawn from pin 2 on the right-hand side.
    pub(crate) fn stamp_current_injection(
        &mut self,
        variables: &NodeVariables,
        pin1_node: usize,
        pin2_node: usize,
        current_into_pin1_amps: f64,
    ) -> bool {
        if !current_into_pin1_amps.is_finite() {
            return false;
        }
        let pin1 = variables.voltage_variable(pin1_node);
        let pin2 = variables.voltage_variable(pin2_node);
        if pin1 == pin2 {
            return true;
        }
        if let Some(i) = pin1 {
            std::sync::Arc::make_mut(&mut self.terms)[i]
                .push(((&[][..]).into(), current_into_pin1_amps));
        }
        if let Some(i) = pin2 {
            std::sync::Arc::make_mut(&mut self.terms)[i]
                .push(((&[][..]).into(), -current_into_pin1_amps));
        }
        if let Some(pin1) = pin1
            && !self.add_rhs(pin1, current_into_pin1_amps)
        {
            return false;
        }
        if let Some(pin2) = pin2
            && !self.add_rhs(pin2, -current_into_pin1_amps)
        {
            return false;
        }
        true
    }

    /// Stamp an ideal source with branch current positive into pin 1.
    pub(crate) fn stamp_ideal_voltage_source(
        &mut self,
        variables: &NodeVariables,
        pin1_node: usize,
        pin2_node: usize,
        branch_variable: usize,
        voltage_volts: f64,
    ) -> bool {
        if !voltage_volts.is_finite() || branch_variable >= self.rhs.len() {
            return false;
        }

        let pin1 = variables.voltage_variable(pin1_node);
        let pin2 = variables.voltage_variable(pin2_node);
        if let Some(pin1) = pin1
            && (!self.add_matrix(pin1, branch_variable, 1.0)
                || !self.add_matrix(branch_variable, pin1, 1.0))
        {
            return false;
        }
        if let Some(pin2) = pin2
            && (!self.add_matrix(pin2, branch_variable, -1.0)
                || !self.add_matrix(branch_variable, pin2, -1.0))
        {
            return false;
        }
        std::sync::Arc::make_mut(&mut self.voltage_constraints).push((
            branch_variable,
            pin1,
            pin2,
            voltage_volts,
        ));
        if let Some(i) = pin1 {
            std::sync::Arc::make_mut(&mut self.terms)[i]
                .push(((&[(branch_variable, 1.0)][..]).into(), 0.0));
        }
        if let Some(i) = pin2 {
            std::sync::Arc::make_mut(&mut self.terms)[i]
                .push(((&[(branch_variable, -1.0)][..]).into(), 0.0));
        }
        self.add_rhs(branch_variable, voltage_volts)
    }

    /// Adds a branch-current unknown to terminal KCL equations without adding
    /// any constitutive equation for that branch.
    pub(crate) fn stamp_branch_current(
        &mut self,
        variables: &NodeVariables,
        pin1_node: usize,
        pin2_node: usize,
        branch_variable: usize,
    ) -> bool {
        if branch_variable >= self.rhs.len() {
            return false;
        }
        let pin1 = variables.voltage_variable(pin1_node);
        let pin2 = variables.voltage_variable(pin2_node);
        if let Some(i) = pin1 {
            std::sync::Arc::make_mut(&mut self.terms)[i]
                .push(((&[(branch_variable, 1.0)][..]).into(), 0.0));
        }
        if let Some(i) = pin2 {
            std::sync::Arc::make_mut(&mut self.terms)[i]
                .push(((&[(branch_variable, -1.0)][..]).into(), 0.0));
        }
        if let Some(pin1) = pin1
            && !self.add_matrix(pin1, branch_variable, 1.0)
        {
            return false;
        }
        if let Some(pin2) = pin2
            && !self.add_matrix(pin2, branch_variable, -1.0)
        {
            return false;
        }
        true
    }

    /// Adds a general linear equation over MNA unknowns, used by coupled
    /// multiphysics devices with more than one state variable.
    pub(crate) fn stamp_linear_equation(
        &mut self,
        row_variable: usize,
        terms: &[(usize, f64)],
        right_hand_side: f64,
    ) -> bool {
        if row_variable >= self.rhs.len() || !right_hand_side.is_finite() {
            return false;
        }
        for (column, coefficient) in terms {
            if *column >= self.rhs.len() {
                return false;
            }
            if !self.add_matrix(row_variable, *column, *coefficient) {
                return false;
            }
        }
        std::sync::Arc::make_mut(&mut self.terms)[row_variable]
            .push((terms.into(), right_hand_side));
        self.add_rhs(row_variable, right_hand_side)
    }

    pub(crate) fn size(&self) -> usize {
        self.rhs.len()
    }

    pub(crate) fn solve(&self) -> Result<SolverSolution, SolverError> {
        DenseLuSolver::default().solve_flat(&self.matrix, &self.rhs)
    }

    /// Equilibrate units for nonlinear iterations (e.g. an ideal source against
    /// a very large junction conductance). LU tolerances are unchanged; Newton
    /// still checks the original physical equations after unscaling.
    pub(crate) fn solve_equilibrated(&self) -> Result<SolverSolution, SolverError> {
        self.solve_equilibrated_with_rhs(self.rhs.clone())
    }

    pub(crate) fn solve_correction(&self, residual: &[f64]) -> Result<SolverSolution, SolverError> {
        self.solve_equilibrated_with_rhs(residual.iter().map(|value| -value).collect())
    }

    fn solve_equilibrated_with_rhs(
        &self,
        mut rhs: Vec<f64>,
    ) -> Result<SolverSolution, SolverError> {
        let n = self.size();
        // Column maxima in one pass over the rows (the same values as one pass per column).
        let mut maxima = vec![0.0_f64; n];
        for row in self.matrix.chunks_exact(n.max(1)) {
            for (maximum, value) in maxima.iter_mut().zip(row) {
                *maximum = maximum.max(value.abs());
            }
        }
        let scales = maxima
            .into_iter()
            .map(|maximum| if maximum > 0.0 { 1.0 / maximum } else { 1.0 })
            .collect::<Vec<_>>();
        let mut matrix = Vec::with_capacity(n * n);
        for (i, source) in self.matrix.chunks_exact(n.max(1)).enumerate() {
            let start = matrix.len();
            matrix.extend(source.iter().zip(&scales).map(|(v, s)| v * s));
            let row = &mut matrix[start..];
            let maximum = row.iter().map(|v| v.abs()).fold(0.0_f64, f64::max);
            if maximum > 0.0 {
                for v in row {
                    *v /= maximum;
                }
                rhs[i] /= maximum;
            }
        }
        let mut solved = DenseLuSolver::default().solve_flat(&matrix, &rhs)?;
        for (v, s) in solved.values.iter_mut().zip(scales) {
            *v *= s;
        }
        if !solved.values.iter().all(|v| v.is_finite()) {
            return Err(SolverError::NonFinite);
        }
        Ok(solved)
    }

    pub(crate) fn add_matrix(&mut self, row: usize, column: usize, value: f64) -> bool {
        let size = self.size();
        assert!(column < size, "column outside the system");
        let entry = &mut self.matrix[row * size + column];
        *entry += value;
        entry.is_finite()
    }

    pub(crate) fn add_rhs(&mut self, row: usize, value: f64) -> bool {
        self.rhs[row] += value;
        self.rhs[row].is_finite()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn conductance_stamp_uses_reference_node_and_symmetric_signs() {
        let variables = NodeVariables::for_island(2, &[0, 1], 1, &std::collections::HashSet::new());
        let mut system = MnaSystem::new(1);
        assert!(system.stamp_conductance(&variables, 0, 1, 0.5));
        let solved = system.solve().unwrap();
        assert_eq!(solved.values, vec![0.0]);
    }

    #[test]
    fn ideal_source_stamp_sets_terminal_voltage_with_pin1_current_sign() {
        let variables = NodeVariables::for_island(2, &[0, 1], 1, &std::collections::HashSet::new());
        let mut system = MnaSystem::new(2);
        assert!(system.stamp_conductance(&variables, 0, 1, 1.0));
        assert!(system.stamp_ideal_voltage_source(&variables, 0, 1, 1, 5.0));
        let solved = system.solve().unwrap();
        assert!((solved.values[0] - 5.0).abs() < 1e-12);
        assert!((solved.values[1] + 5.0).abs() < 1e-12);
    }
}

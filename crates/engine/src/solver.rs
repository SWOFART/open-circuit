//! Dense linear solvers used by the circuit engine.

/// Result of solving `A · x = b`.
#[derive(Clone, Debug, PartialEq)]
pub struct SolverSolution {
    pub values: Vec<f64>,
    /// Infinity norm of `A · x - b` before normalization.
    pub residual_inf: f64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum SolverError {
    DimensionMismatch,
    NonFinite,
    Singular,
    ResidualTooLarge,
}

/// Interface kept small so dense LU can later be replaced without changing MNA assembly.
pub trait Solver {
    fn solve(&self, matrix: &[Vec<f64>], rhs: &[f64]) -> Result<SolverSolution, SolverError>;
}

/// Partial-pivoted dense LU for small Stage 1 systems.
///
/// The default relative pivot threshold is scaled by matrix dimension and row magnitude.
/// It detects numerically rank-deficient systems without comparing circuit coordinates or
/// physical parameters to an arbitrary absolute epsilon.
#[derive(Clone, Copy, Debug)]
pub struct DenseLuSolver {
    pub relative_pivot_tolerance: f64,
    pub relative_residual_tolerance: f64,
}

impl Default for DenseLuSolver {
    fn default() -> Self {
        Self {
            relative_pivot_tolerance: f64::EPSILON * 16.0,
            relative_residual_tolerance: 1e-10,
        }
    }
}

impl Solver for DenseLuSolver {
    fn solve(&self, matrix: &[Vec<f64>], rhs: &[f64]) -> Result<SolverSolution, SolverError> {
        let size = rhs.len();
        if matrix.len() != size || matrix.iter().any(|row| row.len() != size) {
            return Err(SolverError::DimensionMismatch);
        }
        let flat = matrix.iter().flatten().copied().collect::<Vec<_>>();
        self.solve_flat(&flat, rhs)
    }
}

impl DenseLuSolver {
    /// The same elimination as `solve` for a matrix stored row by row in one slice (`rhs.len()`
    /// rows of `rhs.len()` entries): one allocation for the factors instead of one per row.
    pub fn solve_flat(&self, matrix: &[f64], rhs: &[f64]) -> Result<SolverSolution, SolverError> {
        let size = rhs.len();
        if matrix.len() != size * size {
            return Err(SolverError::DimensionMismatch);
        }
        if !self.relative_pivot_tolerance.is_finite()
            || self.relative_pivot_tolerance < 0.0
            || !self.relative_residual_tolerance.is_finite()
            || self.relative_residual_tolerance < 0.0
            || rhs.iter().any(|value| !value.is_finite())
            || matrix.iter().any(|value| !value.is_finite())
        {
            return Err(SolverError::NonFinite);
        }
        if size == 0 {
            return Ok(SolverSolution {
                values: Vec::new(),
                residual_inf: 0.0,
            });
        }

        let original_matrix = matrix;
        let original_rhs = rhs;
        let mut lu = matrix.to_vec();
        let mut result = rhs.to_vec();
        let mut row_scales = lu
            .chunks_exact(size)
            .map(|row| row.iter().map(|value| value.abs()).fold(0.0, f64::max))
            .collect::<Vec<_>>();
        if row_scales.contains(&0.0) {
            return Err(SolverError::Singular);
        }

        let pivot_limit = self.relative_pivot_tolerance * size as f64;
        let mut pivot_columns = Vec::with_capacity(size);
        for column in 0..size {
            let pivot_row = (column..size)
                .max_by(|left, right| {
                    let left_score = lu[*left * size + column].abs() / row_scales[*left];
                    let right_score = lu[*right * size + column].abs() / row_scales[*right];
                    left_score.total_cmp(&right_score)
                })
                .expect("a non-empty pivot range exists");
            let pivot_score = lu[pivot_row * size + column].abs() / row_scales[pivot_row];
            if !pivot_score.is_finite() {
                return Err(SolverError::NonFinite);
            }
            if pivot_score <= pivot_limit {
                return Err(SolverError::Singular);
            }

            if pivot_row != column {
                for entry in 0..size {
                    lu.swap(pivot_row * size + entry, column * size + entry);
                }
                result.swap(pivot_row, column);
                row_scales.swap(pivot_row, column);
            }

            let pivot = lu[column * size + column];
            // A circuit matrix is sparse: a row whose entry in this column is zero has a factor of
            // zero and the elimination leaves it as it is, and a zero entry of the pivot row
            // subtracts nothing, so both are skipped (the results are those of the full loop).
            let (eliminated, remaining) = lu.split_at_mut((column + 1) * size);
            let pivot_values = &eliminated[column * size..];
            pivot_columns.clear();
            pivot_columns.extend(((column + 1)..size).filter(|&other| pivot_values[other] != 0.0));
            for (offset, row_values) in remaining.chunks_exact_mut(size).enumerate() {
                let row = column + 1 + offset;
                let factor = row_values[column] / pivot;
                if !factor.is_finite() {
                    return Err(SolverError::NonFinite);
                }
                row_values[column] = 0.0;
                if factor == 0.0 {
                    continue;
                }
                for &other in &pivot_columns {
                    row_values[other] -= factor * pivot_values[other];
                    if !row_values[other].is_finite() {
                        return Err(SolverError::NonFinite);
                    }
                }
                result[row] -= factor * result[column];
                if !result[row].is_finite() {
                    return Err(SolverError::NonFinite);
                }
            }
        }

        for row in (0..size).rev() {
            let mut value = result[row];
            for column in (row + 1)..size {
                value -= lu[row * size + column] * result[column];
            }
            result[row] = value / lu[row * size + row];
            if !result[row].is_finite() {
                return Err(SolverError::NonFinite);
            }
        }

        let mut residual_inf: f64 = 0.0;
        let mut matrix_solution_scale: f64 = 0.0;
        let mut rhs_scale: f64 = 0.0;
        for row in 0..size {
            let mut product = 0.0;
            let mut row_sum = 0.0;
            for (coefficient, value) in original_matrix[row * size..(row + 1) * size]
                .iter()
                .zip(&result)
            {
                let term = coefficient * value;
                product += term;
                row_sum += term.abs();
            }
            if !product.is_finite() || !row_sum.is_finite() {
                return Err(SolverError::NonFinite);
            }
            residual_inf = residual_inf.max((product - original_rhs[row]).abs());
            matrix_solution_scale = matrix_solution_scale.max(row_sum);
            rhs_scale = rhs_scale.max(original_rhs[row].abs());
        }

        let residual_scale = matrix_solution_scale.max(rhs_scale).max(f64::MIN_POSITIVE);
        if residual_inf / residual_scale > self.relative_residual_tolerance {
            return Err(SolverError::ResidualTooLarge);
        }

        Ok(SolverSolution {
            values: result,
            residual_inf,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dense_lu_solves_a_system_with_a_row_pivot() {
        let solved = DenseLuSolver::default()
            .solve(&[vec![0.0, 2.0], vec![1.0, 1.0]], &[4.0, 3.0])
            .unwrap();
        assert!((solved.values[0] - 1.0).abs() < 1e-14);
        assert!((solved.values[1] - 2.0).abs() < 1e-14);
        assert!(solved.residual_inf < 1e-14);
    }

    #[test]
    fn dense_lu_rejects_singular_and_inconsistent_systems() {
        let solver = DenseLuSolver::default();
        assert_eq!(
            solver.solve(&[vec![1.0, 2.0], vec![2.0, 4.0]], &[1.0, 2.0]),
            Err(SolverError::Singular)
        );
        assert_eq!(
            solver.solve(&[vec![1.0, 1.0], vec![1.0, 1.0]], &[1.0, 2.0]),
            Err(SolverError::Singular)
        );
    }

    #[test]
    fn dense_lu_rejects_malformed_and_non_finite_systems() {
        let solver = DenseLuSolver::default();
        assert_eq!(
            solver.solve(&[vec![1.0, 0.0]], &[1.0, 2.0]),
            Err(SolverError::DimensionMismatch)
        );
        assert_eq!(
            solver.solve(&[vec![f64::NAN]], &[1.0]),
            Err(SolverError::NonFinite)
        );
    }

    /// Gaussian elimination with partial pivoting and no skipping of zeros: the loop that the
    /// sparse one must agree with.
    fn full_elimination(matrix: &[Vec<f64>], rhs: &[f64]) -> Vec<f64> {
        let size = rhs.len();
        let mut a = matrix.to_vec();
        let mut b = rhs.to_vec();
        for column in 0..size {
            let pivot_row = (column..size)
                .max_by(|l, r| a[*l][column].abs().total_cmp(&a[*r][column].abs()))
                .unwrap();
            a.swap(pivot_row, column);
            b.swap(pivot_row, column);
            for row in (column + 1)..size {
                let factor = a[row][column] / a[column][column];
                let pivot_values = a[column].clone();
                for (entry, value) in a[row].iter_mut().zip(&pivot_values).skip(column) {
                    *entry -= factor * value;
                }
                b[row] -= factor * b[column];
            }
        }
        let mut x = vec![0.0; size];
        for row in (0..size).rev() {
            let mut value = b[row];
            for column in (row + 1)..size {
                value -= a[row][column] * x[column];
            }
            x[row] = value / a[row][row];
        }
        x
    }

    #[test]
    fn the_sparse_elimination_agrees_with_the_full_one_on_circuit_like_matrices() {
        // A deterministic generator of diagonally dominant matrices with about three entries
        // per row (a circuit's pattern), some of them needing a row exchange.
        let mut seed = 0x2545_F491_4F6C_DD1D_u64;
        let mut next = || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed % 2000) as f64 / 1000.0 - 1.0
        };
        for size in [1_usize, 2, 5, 12, 30, 45] {
            for _ in 0..20 {
                let mut matrix = vec![vec![0.0; size]; size];
                for (row, values) in matrix.iter_mut().enumerate() {
                    values[row] = 4.0 + next().abs();
                    for _ in 0..2 {
                        let column = ((next() + 1.0) * 500.0) as usize % size;
                        values[column] += next();
                    }
                }
                // Move the diagonal out of place in a few rows so that pivoting is needed.
                if size > 3 {
                    matrix.swap(0, size - 1);
                }
                let rhs = (0..size).map(|_| next()).collect::<Vec<_>>();
                let solved = DenseLuSolver::default().solve(&matrix, &rhs).unwrap();
                let reference = full_elimination(&matrix, &rhs);
                for (value, expected) in solved.values.iter().zip(&reference) {
                    assert!(
                        (value - expected).abs() <= 1e-12 * (1.0 + expected.abs()),
                        "size {size}: {value} against {expected}"
                    );
                }
                // The flat entry point gives the same bits as the one that takes rows.
                let flat = matrix.iter().flatten().copied().collect::<Vec<_>>();
                assert_eq!(
                    DenseLuSolver::default().solve_flat(&flat, &rhs).unwrap(),
                    solved
                );
            }
        }
    }
}

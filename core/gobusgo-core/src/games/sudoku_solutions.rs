//! Whether a Sudoku grid has one solution, found by a search that tries digits,
//! so it answers for a grid that no named technique solves.

use super::sudoku_solver::{CandidateGrid, CellSet, DIGITS, DigitSet, Grid, cells};

/// The most cells the search fills, over every digit it tries.
const STEP_COUNT_MAX: usize = 10_000;

/// What the search finds of a grid's solutions.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Solutions {
    One,
    NoneOrSeveral,
    /// The search reached its bound first.
    Undecided,
}

struct Placement {
    cell: CellSet,
    digit: DigitSet,
}

/// Either one cell and the digits it can hold, or one digit and the cells of a
/// unit that can hold it.
struct Choice {
    cells: CellSet,
    digits: DigitSet,
}

impl Choice {
    const fn placement_count(&self) -> u32 {
        self.cells
            .count_ones()
            .saturating_mul(self.digits.count_ones())
    }

    fn placements(&self) -> Vec<Placement> {
        let mut placements = Vec::new();
        for cell in cells().filter(|cell| cell & self.cells != 0) {
            for digit in DIGITS.into_iter().filter(|digit| digit & self.digits != 0) {
                placements.push(Placement { cell, digit });
            }
        }
        placements
    }
}

/// A grid with no repeat, being filled.
#[derive(Clone)]
struct Board {
    grid: Grid,
    candidates: CandidateGrid,
}

impl Board {
    fn with(&self, placement: &Placement) -> Self {
        let mut board = self.clone();
        board.grid.write(placement.cell, placement.digit);
        board.candidates.fill(placement.cell, placement.digit);
        board
    }

    /// The shortest list of placements of which every solution of the board holds
    /// one, so a board with an empty list has no solution.
    fn next_placements(&self) -> Vec<Placement> {
        let of_cells = self
            .candidates
            .choices()
            .map(|(cells, digits)| Choice { cells, digits });
        let of_digits = DIGITS.into_iter().flat_map(|digits| {
            let places = self.candidates.places_of(digits);
            let units = self.grid.units_without(digits);
            units.map(move |unit| Choice {
                cells: places & unit,
                digits,
            })
        });
        let shortest = of_cells
            .chain(of_digits)
            .min_by_key(Choice::placement_count);
        shortest.map_or_else(Vec::new, |choice| choice.placements())
    }
}

/// Whether `grid` has one solution.
pub fn solutions_of(grid: &Grid) -> Solutions {
    if grid.repeated_cells() != 0 {
        return Solutions::NoneOrSeveral;
    }
    let mut untried = vec![Board {
        grid: grid.clone(),
        candidates: CandidateGrid::new(grid),
    }];
    let mut has_solution = false;
    for _ in 0..STEP_COUNT_MAX {
        let Some(board) = untried.pop() else {
            if has_solution {
                return Solutions::One;
            }
            return Solutions::NoneOrSeveral;
        };
        if !board.grid.is_full() {
            for placement in board.next_placements() {
                untried.push(board.with(&placement));
            }
            continue;
        }
        if has_solution {
            return Solutions::NoneOrSeveral;
        }
        has_solution = true;
    }
    Solutions::Undecided
}

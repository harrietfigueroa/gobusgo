//! A Sudoku solver that uses named techniques and never guesses, so a grid it
//! solves has one solution.
//!
//! A set of cells is a bit mask with bit n set for cell n, counted row by row,
//! and a set of digits one with bit n set for the digit n + 1. One cell or one
//! digit is a set of one member.

use std::iter;
use std::ops::BitOr;

use crate::assert;

pub const SIDE: usize = 9;
pub const CELL_COUNT: usize = SIDE * SIDE;

/// A set of cells.
pub type CellSet = u128;
/// A set of digits.
pub type DigitSet = u16;

/// The digits 1 to 9.
pub const DIGITS: [DigitSet; SIDE] = [
    1,
    1 << 1,
    1 << 2,
    1 << 3,
    1 << 4,
    1 << 5,
    1 << 6,
    1 << 7,
    1 << 8,
];
const ALL_DIGITS: DigitSet = 0b1_1111_1111;
const ALL_CELLS: CellSet = (1 << CELL_COUNT) - 1;

const FIRST_ROW: CellSet = 0b1_1111_1111;
const ROWS: [CellSet; SIDE] = [
    FIRST_ROW,
    FIRST_ROW << 9,
    FIRST_ROW << 18,
    FIRST_ROW << 27,
    FIRST_ROW << 36,
    FIRST_ROW << 45,
    FIRST_ROW << 54,
    FIRST_ROW << 63,
    FIRST_ROW << 72,
];

const FIRST_COLUMN: CellSet =
    1 | 1 << 9 | 1 << 18 | 1 << 27 | 1 << 36 | 1 << 45 | 1 << 54 | 1 << 63 | 1 << 72;
const COLUMNS: [CellSet; SIDE] = [
    FIRST_COLUMN,
    FIRST_COLUMN << 1,
    FIRST_COLUMN << 2,
    FIRST_COLUMN << 3,
    FIRST_COLUMN << 4,
    FIRST_COLUMN << 5,
    FIRST_COLUMN << 6,
    FIRST_COLUMN << 7,
    FIRST_COLUMN << 8,
];

const FIRST_BOX: CellSet = 0b111 | 0b111 << 9 | 0b111 << 18;
const BOXES: [CellSet; SIDE] = [
    FIRST_BOX,
    FIRST_BOX << 3,
    FIRST_BOX << 6,
    FIRST_BOX << 27,
    FIRST_BOX << 30,
    FIRST_BOX << 33,
    FIRST_BOX << 54,
    FIRST_BOX << 57,
    FIRST_BOX << 60,
];

const PAIR_SIZE: u32 = 2;
const TRIPLE_SIZE: u32 = 3;

// Every step fills a cell or rules a digit out of one.
const STEP_COUNT_MAX: usize = CELL_COUNT * SIDE;

/// The hardest technique a puzzle takes, each harder than the one before.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Technique {
    /// A cell with one digit left, or a digit with one cell left in a row, a
    /// column, or a box.
    Single,
    /// Two cells or two digits that leave each other no other place, or a digit
    /// confined to the cells a box and a line share.
    Pair,
    /// Three cells that hold three digits between them, or a digit with the same
    /// two places in two lines.
    Triple,
}

impl Technique {
    /// The technique's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Single => "single",
            Self::Pair => "pair",
            Self::Triple => "triple",
        }
    }
}

/// Every cell of a grid, in order.
pub fn cells() -> impl Iterator<Item = CellSet> {
    iter::successors(Some(1), |cell: &CellSet| Some(cell.wrapping_shl(1))).take(CELL_COUNT)
}

fn lines() -> impl Iterator<Item = CellSet> {
    ROWS.into_iter().chain(COLUMNS)
}

/// Every row, column, and box, each of which holds a digit once.
pub fn units() -> impl Iterator<Item = CellSet> {
    lines().chain(BOXES)
}

/// Every cell of the units that hold one of `cells`, those cells included.
fn seen_from(cells: CellSet) -> CellSet {
    units()
        .filter(|unit| unit & cells != 0)
        .fold(0, BitOr::bitor)
}

const fn is_one_cell(cells: CellSet) -> bool {
    cells.is_power_of_two()
}

/// A line and a box that share cells.
#[derive(Clone, Copy)]
struct Crossing {
    line: CellSet,
    cell_box: CellSet,
}

fn crossings() -> impl Iterator<Item = Crossing> {
    let pairs = lines().flat_map(|line| BOXES.map(|cell_box| Crossing { line, cell_box }));
    pairs.filter(|crossing| crossing.line & crossing.cell_box != 0)
}

/// The lines two of which can hold a digit in the same two places, and the lines
/// that cross them there.
struct Direction {
    along: [CellSet; SIDE],
    across: [CellSet; SIDE],
}

const DIRECTIONS: [Direction; 2] = [
    Direction {
        along: ROWS,
        across: COLUMNS,
    },
    Direction {
        along: COLUMNS,
        across: ROWS,
    },
];

/// Every set of `size` digits.
fn digit_sets(size: u32) -> impl Iterator<Item = DigitSet> {
    (0..=ALL_DIGITS).filter(move |digits| digits.count_ones() == size)
}

/// Every two of `lines`, whose sets ascend.
fn line_pairs(lines: [CellSet; SIDE]) -> impl Iterator<Item = (CellSet, CellSet)> {
    lines.into_iter().flat_map(move |first| {
        let following = lines.into_iter().filter(move |second| *second > first);
        following.map(move |second| (first, second))
    })
}

/// The digits written in a grid, held as each digit's cells.
#[derive(Debug, Clone, Default)]
pub struct Grid {
    cells_by_digit: [CellSet; SIDE],
}

impl Grid {
    /// The grid of the digits from 1 to 9 that `digits` holds, row by row, any
    /// other number an empty cell.
    pub fn of(digits: &[u8; CELL_COUNT]) -> Self {
        let mut grid = Self::default();
        for (cell, written) in cells().zip(digits) {
            for (number, digit) in (1..).zip(DIGITS) {
                if number == *written {
                    grid.write(cell, digit);
                }
            }
        }
        grid
    }

    pub fn write(&mut self, cell: CellSet, digit: DigitSet) {
        self.clear(cell);
        for (cells, own) in self.cells_by_digit.iter_mut().zip(DIGITS) {
            if own == digit {
                *cells |= cell;
            }
        }
    }

    pub fn clear(&mut self, cell: CellSet) {
        for cells in &mut self.cells_by_digit {
            *cells &= !cell;
        }
    }

    pub fn written_cells(&self) -> CellSet {
        self.cells_by_digit.into_iter().fold(0, BitOr::bitor)
    }

    /// The digit from 1 to 9 written in `cell`, or `None` where it is empty.
    pub fn digit_at(&self, cell: CellSet) -> Option<u8> {
        (1..)
            .zip(self.cells_by_digit)
            .find(|(_, cells)| cells & cell != 0)
            .map(|(digit, _)| digit)
    }

    /// Every cell that holds a digit another cell of its row, column, or box
    /// holds too.
    pub fn repeated_cells(&self) -> CellSet {
        let mut repeated = 0;
        for cells in self.cells_by_digit {
            for unit in units() {
                let holders = cells & unit;
                if holders.count_ones() > 1 {
                    repeated |= holders;
                }
            }
        }
        repeated
    }

    /// The units `digit` is not written in.
    pub fn units_without(&self, digit: DigitSet) -> impl Iterator<Item = CellSet> {
        let holders = self
            .cells_by_digit
            .into_iter()
            .zip(DIGITS)
            .filter(|(_, own)| *own == digit)
            .fold(0, |holders, (cells, _)| holders | cells);
        units().filter(move |unit| unit & holders == 0)
    }

    pub fn is_full(&self) -> bool {
        self.written_cells() == ALL_CELLS
    }
}

/// A grid's empty cells, with the digits each can still hold, as each digit's
/// possible cells.
#[derive(Clone)]
pub struct CandidateGrid {
    empty_cells: CellSet,
    places_by_digit: [CellSet; SIDE],
}

impl CandidateGrid {
    pub fn new(grid: &Grid) -> Self {
        let empty_cells = ALL_CELLS & !grid.written_cells();
        let places_by_digit = grid
            .cells_by_digit
            .map(|cells| empty_cells & !seen_from(cells));
        Self {
            empty_cells,
            places_by_digit,
        }
    }

    /// The empty cells, in order, each with the digits it can still hold.
    pub fn choices(&self) -> impl Iterator<Item = (CellSet, DigitSet)> {
        cells()
            .filter(|cell| cell & self.empty_cells != 0)
            .map(|cell| (cell, self.digits_left(cell)))
    }

    fn digits_left(&self, cell: CellSet) -> DigitSet {
        self.places_by_digit
            .into_iter()
            .zip(DIGITS)
            .filter(|(places, _)| places & cell != 0)
            .fold(0, |digits, (_, digit)| digits | digit)
    }

    /// The cells that can hold any of `digits`.
    pub fn places_of(&self, digits: DigitSet) -> CellSet {
        self.places_by_digit
            .into_iter()
            .zip(DIGITS)
            .filter(|(_, digit)| digit & digits != 0)
            .fold(0, |places, (own, _)| places | own)
    }

    /// The cells that can hold one digit alone.
    fn narrowed_cells(&self) -> CellSet {
        let mut any = 0;
        let mut several = 0;
        for places in self.places_by_digit {
            several |= any & places;
            any |= places;
        }
        any & !several
    }

    /// Fills `cells`, no two of which share a unit, with `digit`.
    pub fn fill(&mut self, cells: CellSet, digit: DigitSet) {
        let seen = seen_from(cells);
        self.empty_cells &= !cells;
        self.rule_out(cells, ALL_DIGITS);
        self.rule_out(seen, digit);
    }

    /// Rules `digits` out of `cells`, and returns whether any could still hold
    /// one.
    fn rule_out(&mut self, cells: CellSet, digits: DigitSet) -> bool {
        let is_changed = self.places_of(digits) & cells != 0;
        for (places, digit) in self.places_by_digit.iter_mut().zip(DIGITS) {
            if digit & digits != 0 {
                *places &= !cells;
            }
        }
        is_changed
    }

    fn fill_singles(&mut self) -> bool {
        let mut is_changed = false;
        for digit in DIGITS {
            let places = self.places_of(digit);
            let last_places = units()
                .map(|unit| unit & places)
                .filter(|places| is_one_cell(*places))
                .fold(0, BitOr::bitor);
            let singles = last_places | (places & self.narrowed_cells());
            if singles != 0 {
                self.fill(singles, digit);
                is_changed = true;
            }
        }
        is_changed
    }

    /// A digit that a box or a line can hold only in the cells the two share is
    /// ruled out of the rest of the other.
    fn rule_out_confined_digits(&mut self) -> bool {
        for digit in DIGITS {
            let places = self.places_of(digit);
            for Crossing { line, cell_box } in crossings() {
                let is_shared = places & line & cell_box != 0;
                let line_rest = places & line & !cell_box;
                let box_rest = places & cell_box & !line;
                let is_confined = is_shared && (line_rest == 0 || box_rest == 0);
                if is_confined && self.rule_out(line_rest | box_rest, digit) {
                    return true;
                }
            }
        }
        false
    }

    /// `size` cells of a unit that can hold only `size` digits between them rule
    /// those digits out of the unit's other cells.
    fn rule_out_by_cells(&mut self, size: u32) -> bool {
        for digits in digit_sets(size) {
            let holders = self.empty_cells & !self.places_of(ALL_DIGITS & !digits);
            for unit in units() {
                let is_held = (holders & unit).count_ones() == size;
                if is_held && self.rule_out(unit & !holders, digits) {
                    return true;
                }
            }
        }
        false
    }

    /// Two digits that only the same two cells of a unit can hold rule every
    /// other digit out of those cells.
    fn rule_out_by_digit_pairs(&mut self) -> bool {
        for first in DIGITS {
            let first_places = self.places_of(first);
            for second in DIGITS.into_iter().filter(|second| *second > first) {
                let second_places = self.places_of(second);
                for unit in units() {
                    let places = first_places & unit;
                    let is_same = places == second_places & unit;
                    let is_pair = is_same && places.count_ones() == PAIR_SIZE;
                    if is_pair && self.rule_out(places, ALL_DIGITS & !(first | second)) {
                        return true;
                    }
                }
            }
        }
        false
    }

    /// A digit with the same two places in two rows is ruled out of the rest of
    /// those two columns, and likewise for two columns.
    fn rule_out_by_line_pairs(&mut self) -> bool {
        for direction in &DIRECTIONS {
            for digit in DIGITS {
                if self.rule_out_across(direction, digit) {
                    return true;
                }
            }
        }
        false
    }

    fn rule_out_across(&mut self, direction: &Direction, digit: DigitSet) -> bool {
        let places = self.places_of(digit);
        for (first, second) in line_pairs(direction.along) {
            let is_paired = [first, second]
                .into_iter()
                .all(|line| (line & places).count_ones() == PAIR_SIZE);
            if !is_paired {
                continue;
            }
            let lines = first | second;
            let crossed: Vec<CellSet> = direction
                .across
                .into_iter()
                .filter(|line| line & places & lines != 0)
                .collect();
            let is_aligned = crossed.len() == 2;
            let rest = crossed.into_iter().fold(0, BitOr::bitor) & !lines;
            if is_aligned && self.rule_out(rest, digit) {
                return true;
            }
        }
        false
    }

    /// Applies the easiest technique up to `technique_max` that changes the
    /// grid, and returns it, or `None` where none does.
    fn apply_easiest(&mut self, technique_max: Technique) -> Option<Technique> {
        if self.fill_singles() {
            return Some(Technique::Single);
        }
        if technique_max >= Technique::Pair && self.apply_pairs() {
            return Some(Technique::Pair);
        }
        if technique_max >= Technique::Triple && self.apply_triples() {
            return Some(Technique::Triple);
        }
        None
    }

    fn apply_pairs(&mut self) -> bool {
        self.rule_out_confined_digits()
            || self.rule_out_by_cells(PAIR_SIZE)
            || self.rule_out_by_digit_pairs()
    }

    fn apply_triples(&mut self) -> bool {
        self.rule_out_by_cells(TRIPLE_SIZE) || self.rule_out_by_line_pairs()
    }
}

/// The hardest technique it takes to solve `grid`, always using the easiest that
/// applies, or `None` where those up to `technique_max` do not solve it.
pub fn hardest_technique(grid: &Grid, technique_max: Technique) -> Option<Technique> {
    let mut candidates = CandidateGrid::new(grid);
    let mut hardest = Technique::Single;
    for _ in 0..STEP_COUNT_MAX {
        if candidates.empty_cells == 0 {
            return Some(hardest);
        }
        let technique = candidates.apply_easiest(technique_max)?;
        hardest = hardest.max(technique);
    }
    assert::condition(candidates.empty_cells == 0, || {
        format!(
            "sudoku solver: {} cells are empty after every step",
            candidates.empty_cells.count_ones()
        )
    });
    Some(hardest)
}

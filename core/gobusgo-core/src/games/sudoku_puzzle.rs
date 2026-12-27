//! The daily Sudoku puzzles, each made from its date and level alone, so every
//! rider has the same puzzles on a date.
//!
//! An attempt fills a grid at random and then empties cells while a solver that
//! never guesses still solves what is left, which proves the puzzle has one
//! solution. An attempt can end without a puzzle of its level, so a call makes
//! one attempt and hands back the search to go on with, and a caller can let
//! its screen update between two calls.

use crate::assert;

use super::random::{RandomNumbers, state_of};
pub use super::sudoku_solver::{CELL_COUNT, SIDE, Technique};
use super::sudoku_solver::{
    CandidateGrid, CellSet, DIGITS, DigitSet, Grid, cells, hardest_technique,
};

/// The version of the puzzles: one date and level give one puzzle for as long
/// as it stands. Any change that alters a puzzle raises it.
pub const PUZZLE_VERSION: u32 = 1;

/// The most attempts a search for one puzzle makes.
pub const ATTEMPT_COUNT_MAX: u32 = 60;

/// What the givens hold for a cell the player fills.
pub const EMPTY: u8 = 0;

/// The digit of each cell, row by row, or `EMPTY`.
pub type Givens = [u8; CELL_COUNT];

// Filling a grid takes a step for each cell and two more for each digit it
// takes back.
const FILL_STEP_COUNT_MAX: usize = 10_000;

const YEAR_LENGTH: usize = 4;
const MONTH_LENGTH: usize = 2;
const DAY_LENGTH: usize = 2;

/// How hard a puzzle is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    Easy,
    Medium,
    Hard,
}

// Cells are emptied down to `clue_count_min`. A puzzle left with more than
// `clue_count_max` clues, or solved by less than `technique_min`, is a miss.
struct LevelRules {
    clue_count_min: u32,
    clue_count_max: u32,
    technique_min: Technique,
    technique_max: Technique,
}

impl Level {
    pub const ALL: [Self; 3] = [Self::Easy, Self::Medium, Self::Hard];

    /// The level's name, which `level_named` reads back.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Easy => "easy",
            Self::Medium => "medium",
            Self::Hard => "hard",
        }
    }

    const fn rules(self) -> LevelRules {
        match self {
            Self::Easy => LevelRules {
                clue_count_min: 40,
                clue_count_max: 40,
                technique_min: Technique::Single,
                technique_max: Technique::Single,
            },
            Self::Medium => LevelRules {
                clue_count_min: 30,
                clue_count_max: 30,
                technique_min: Technique::Single,
                technique_max: Technique::Single,
            },
            Self::Hard => LevelRules {
                clue_count_min: 24,
                clue_count_max: 29,
                technique_min: Technique::Pair,
                technique_max: Technique::Triple,
            },
        }
    }
}

/// The level `name` names, which must be one of the levels' names.
#[must_use]
#[track_caller]
pub fn level_named(name: &str) -> Level {
    match name {
        "easy" => Level::Easy,
        "medium" => Level::Medium,
        "hard" => Level::Hard,
        _ => assert::unreachable(&name, "sudoku puzzle: an unknown level"),
    }
}

/// A search for the puzzle of a date and level, between two of its attempts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Search {
    /// The calendar date, written `YYYY-MM-DD`.
    pub date: String,
    pub level: Level,
    /// How many attempts it has made.
    pub attempt_count: u32,
    /// What the next attempt's random numbers follow from.
    pub random_state: u32,
}

/// The puzzle of a date and level.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Puzzle {
    /// The calendar date, written `YYYY-MM-DD`.
    pub date: String,
    pub level: Level,
    pub givens: Givens,
    /// The hardest technique it takes to solve.
    pub technique: Technique,
}

/// What one attempt of a search comes to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Attempt {
    /// The puzzle.
    Found(Puzzle),
    /// No puzzle of the level, and the search to make the next attempt of.
    Missed(Search),
    /// No puzzle of the level on the last attempt the search makes.
    Exhausted,
}

impl Attempt {
    /// What the attempt came to, without the puzzle or the search it holds.
    #[must_use]
    pub const fn kind(&self) -> AttemptKind {
        match self {
            Self::Found(_) => AttemptKind::Found,
            Self::Missed(_) => AttemptKind::Missed,
            Self::Exhausted => AttemptKind::Exhausted,
        }
    }
}

/// The kinds of an attempt's outcome.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AttemptKind {
    Found,
    Missed,
    Exhausted,
}

impl AttemptKind {
    pub const ALL: [Self; 3] = [Self::Found, Self::Missed, Self::Exhausted];

    /// The kind's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Found => "found",
            Self::Missed => "missed",
            Self::Exhausted => "exhausted",
        }
    }
}

/// The search for the puzzle of `level` on `date`, before its first attempt.
/// `date` must be a date of the calendar, written `YYYY-MM-DD`.
#[must_use]
#[track_caller]
pub fn start_search(date: &str, level: Level) -> Search {
    assert_date(date);
    let level_name = level.name();
    let seed = format!("v{PUZZLE_VERSION}:{date}:{level_name}");
    Search {
        date: date.to_owned(),
        level,
        attempt_count: 0,
        random_state: state_of(&seed),
    }
}

/// Makes one attempt of `search`, which must have an attempt left. The same
/// search always comes to the same outcome.
#[must_use]
#[track_caller]
pub fn attempt_puzzle(search: &Search) -> Attempt {
    assert_date(&search.date);
    assert::condition(search.attempt_count < ATTEMPT_COUNT_MAX, || {
        format!(
            "sudoku puzzle: {} attempts are already made",
            search.attempt_count
        )
    });
    let mut random = RandomNumbers::new(search.random_state);

    if let Some((givens, technique)) = draw_puzzle(&search.level.rules(), &mut random) {
        return Attempt::Found(Puzzle {
            date: search.date.clone(),
            level: search.level,
            givens,
            technique,
        });
    }

    let attempt_count = search.attempt_count.saturating_add(1);
    if attempt_count == ATTEMPT_COUNT_MAX {
        return Attempt::Exhausted;
    }
    Attempt::Missed(Search {
        attempt_count,
        random_state: random.state(),
        ..search.clone()
    })
}

#[track_caller]
fn assert_date(date: &str) {
    let parts = date_parts(date);
    assert::condition(parts.is_some(), || {
        format!("sudoku puzzle: the date {date} is not written YYYY-MM-DD")
    });
    assert::condition(parts.is_some_and(is_in_calendar), || {
        format!("sudoku puzzle: the date {date} is not in the calendar")
    });
}

#[derive(Clone, Copy)]
struct DateParts {
    year: u32,
    month: u32,
    day: u32,
}

/// The numbers of a date written `YYYY-MM-DD`, or `None` for any other text.
fn date_parts(date: &str) -> Option<DateParts> {
    let parts: Vec<&str> = date.split('-').collect();
    let is_digits = parts
        .iter()
        .all(|part| part.bytes().all(|byte| byte.is_ascii_digit()));
    let [year, month, day] = parts.as_slice() else {
        return None;
    };
    let lengths = [year.len(), month.len(), day.len()];
    let is_written = is_digits && lengths == [YEAR_LENGTH, MONTH_LENGTH, DAY_LENGTH];
    if !is_written {
        return None;
    }
    Some(DateParts {
        year: year.parse().ok()?,
        month: month.parse().ok()?,
        day: day.parse().ok()?,
    })
}

fn is_in_calendar(date: DateParts) -> bool {
    let DateParts { year, month, day } = date;
    let day_count = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap_year(year) => 29,
        2 => 28,
        _ => 0,
    };
    (1..=day_count).contains(&day)
}

const fn is_leap_year(year: u32) -> bool {
    if year.is_multiple_of(100) {
        return year.is_multiple_of(400);
    }
    year.is_multiple_of(4)
}

/// One random puzzle and the hardest technique it takes, or `None` where the
/// attempt gives none that `rules` admits.
fn draw_puzzle(rules: &LevelRules, random: &mut RandomNumbers) -> Option<(Givens, Technique)> {
    let solution = fill_grid(random)?;
    let puzzle = emptied(Emptying {
        solution,
        order: random.shuffled(cells().collect()),
        rules,
    });
    let Some(technique) = hardest_technique(&puzzle, rules.technique_max) else {
        assert::unreachable(
            &clue_count(&puzzle),
            "sudoku puzzle: the techniques that emptied a puzzle do not solve it, at a clue count of",
        );
    };
    let is_hard_enough = technique >= rules.technique_min;
    let is_sparse_enough = clue_count(&puzzle) <= rules.clue_count_max;
    if is_hard_enough && is_sparse_enough {
        return Some((givens_of(&puzzle), technique));
    }
    None
}

fn clue_count(grid: &Grid) -> u32 {
    grid.written_cells().count_ones()
}

fn givens_of(grid: &Grid) -> Givens {
    let mut givens = [EMPTY; CELL_COUNT];
    for (given, cell) in givens.iter_mut().zip(cells()) {
        if let Some(digit) = grid.digit_at(cell) {
            *given = digit;
        }
    }
    givens
}

/// A cell being filled, and the digits not yet tried in it, the next one last.
struct Choice {
    cell: CellSet,
    untried: Vec<DigitSet>,
}

/// A full grid, filled at random with the cell of fewest digits left first, or
/// `None` where that takes too many steps.
fn fill_grid(random: &mut RandomNumbers) -> Option<Grid> {
    let mut grid = Grid::default();
    let mut choices = vec![next_choice(&grid, random)];
    for _ in 0..FILL_STEP_COUNT_MAX {
        let Some(Choice { cell, untried }) = choices.last_mut() else {
            assert::unreachable(
                &clue_count(&grid),
                "sudoku puzzle: every digit of the first cell is tried, at a clue count of",
            );
        };
        let cell = *cell;

        if let Some(digit) = untried.pop() {
            grid.write(cell, digit);
            if choices.len() == CELL_COUNT {
                return Some(grid);
            }
            choices.push(next_choice(&grid, random));
        } else {
            grid.clear(cell);
            choices.pop();
        }
    }
    None
}

/// The first of the empty cells with the fewest digits left, and those digits in
/// a random order.
fn next_choice(grid: &Grid, random: &mut RandomNumbers) -> Choice {
    let candidates = CandidateGrid::new(grid);
    let fewest = candidates
        .choices()
        .min_by_key(|(_, digits)| digits.count_ones());
    let Some((cell, digits)) = fewest else {
        assert::unreachable(&clue_count(grid), "sudoku puzzle: no cell is left to fill");
    };
    let left = DIGITS.into_iter().filter(|digit| digit & digits != 0);
    Choice {
        cell,
        untried: random.shuffled(left.collect()),
    }
}

struct Emptying<'level> {
    solution: Grid,
    order: Vec<CellSet>,
    rules: &'level LevelRules,
}

/// The solution with cells emptied in order, each only where the level's
/// techniques still solve the rest.
fn emptied(emptying: Emptying<'_>) -> Grid {
    let Emptying {
        solution,
        order,
        rules,
    } = emptying;
    let mut puzzle = solution;
    for cell in order {
        if clue_count(&puzzle) == rules.clue_count_min {
            break;
        }
        let mut sparser = puzzle.clone();
        sparser.clear(cell);
        if hardest_technique(&sparser, rules.technique_max).is_some() {
            puzzle = sparser;
        }
    }
    puzzle
}

//! The play of a Sudoku puzzle. A game is a value: each function takes the game
//! and what the player did, and returns the next game or why there is none.
//!
//! The clock moves only by the times passed in, which come from one clock that
//! never goes back. A game is running, paused, or solved, and takes entries only
//! while it runs. Nothing here compares an entry with the solution: a puzzle is
//! solved when its board is full and repeats no digit.

use std::str::FromStr;

use crate::assert::{self, number_text};

use super::sudoku_puzzle::{CELL_COUNT, EMPTY, Givens};
use super::sudoku_solutions::{Solutions, solutions_of};
use super::sudoku_solver::{Grid, SIDE, cells};

/// The most changes a game can undo. A change past it drops the oldest.
pub const HISTORY_COUNT_MAX: usize = 500;

/// The most a clock moves at once, in milliseconds, so the time a device sleeps
/// counts for no more. A clock ticked less often runs slow.
pub const TICK_MS_MAX: f64 = 2_000.0;

/// The most time a game counts, a hundred hours, where its clock stands.
pub const ELAPSED_MS_MAX: f64 = 360_000_000.0;

/// How many numbers a stored game holds for each change.
pub const CHANGE_NUMBER_COUNT: usize = 3;

const ALL_NOTES: u16 = 0b1_1111_1111;

/// What a cell holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Contents {
    /// The cell's index, row by row.
    pub cell: u8,
    /// The digit, or `EMPTY`.
    pub digit: u8,
    /// The notes, bit n set for the digit n + 1.
    pub notes: u16,
}

/// The state of a game.
#[derive(Debug, Clone, PartialEq)]
pub struct Game {
    pub givens: Givens,
    /// The digit of each cell, the givens included, or `EMPTY`.
    pub digits: Givens,
    /// The notes of each cell, bit n set for the digit n + 1. A cell with a digit
    /// keeps the notes under it.
    pub notes: [u16; CELL_COUNT],
    /// What the cell of each change held before it, the oldest change first.
    pub history: Vec<Contents>,
    /// The time played, in whole milliseconds.
    pub elapsed_ms: f64,
    /// The time the clock last moved at, in whole milliseconds, or `None` while
    /// it is stopped.
    pub ticked_at_ms: Option<f64>,
}

/// The kinds of the answer to a change of a game, or to a stored game.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OutcomeKind {
    /// The answer is a game.
    Accepted,
    /// The answer is the reason there is none.
    Refused,
}

impl OutcomeKind {
    pub const ALL: [Self; 2] = [Self::Accepted, Self::Refused];

    /// The kind's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Accepted => "accepted",
            Self::Refused => "refused",
        }
    }
}

/// What a game is doing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase {
    Running,
    Paused,
    Solved,
}

impl Phase {
    pub const ALL: [Self; 3] = [Self::Running, Self::Paused, Self::Solved];

    /// The phase's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Running => "running",
            Self::Paused => "paused",
            Self::Solved => "solved",
        }
    }
}

/// Why a game stays as it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlayRefusal {
    /// The game is paused already, or takes no entry while it is paused.
    Paused,
    /// The clock runs already.
    Running,
    /// The puzzle is solved, which ends the game.
    Solved,
    /// The cell holds a given.
    Given,
    /// A cell with a digit takes no note.
    Filled,
    /// The cell holds no digit and no note.
    NothingToErase,
    /// No change is left to undo.
    NothingToUndo,
}

impl PlayRefusal {
    pub const ALL: [Self; 7] = [
        Self::Paused,
        Self::Running,
        Self::Solved,
        Self::Given,
        Self::Filled,
        Self::NothingToErase,
        Self::NothingToUndo,
    ];

    /// The refusal's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Paused => "paused",
            Self::Running => "running",
            Self::Solved => "solved",
            Self::Given => "given",
            Self::Filled => "filled",
            Self::NothingToErase => "nothingToErase",
            Self::NothingToUndo => "nothingToUndo",
        }
    }
}

/// A digit entered in a cell, as the cell's digit or as a note.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Entry {
    /// The cell's index, row by row.
    pub cell: u8,
    /// The digit, from 1 to 9.
    pub digit: u8,
    pub now_ms: f64,
}

/// An erasure of what a cell holds.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Erasure {
    /// The cell's index, row by row.
    pub cell: u8,
    pub now_ms: f64,
}

/// The fields of a stored game, as the numbers its caller read. Nothing about
/// them is known: a column can have any length, and a number can be any double.
#[derive(Debug, Clone, PartialEq)]
pub struct StoredGame {
    pub givens: Vec<f64>,
    pub digits: Vec<f64>,
    pub notes: Vec<f64>,
    /// `CHANGE_NUMBER_COUNT` numbers for each change, the oldest first: the cell,
    /// and the digit and the notes it held before.
    pub history: Vec<f64>,
    pub elapsed_ms: f64,
}

/// Why a stored game is not read back.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StoredRefusal {
    /// A column has the wrong length.
    InvalidShape,
    /// A number is not a whole one within its bounds.
    OutOfBounds,
    /// A given's cell holds another digit, a note, or a change.
    ChangedGiven,
    /// The givens have no solution, or more than one.
    NotOneSolution,
    /// The givens take more steps to check than the check makes.
    TooManySteps,
}

impl StoredRefusal {
    pub const ALL: [Self; 5] = [
        Self::InvalidShape,
        Self::OutOfBounds,
        Self::ChangedGiven,
        Self::NotOneSolution,
        Self::TooManySteps,
    ];

    /// The refusal's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::InvalidShape => "invalidShape",
            Self::OutOfBounds => "outOfBounds",
            Self::ChangedGiven => "changedGiven",
            Self::NotOneSolution => "notOneSolution",
            Self::TooManySteps => "tooManySteps",
        }
    }
}

/// `column` as the numbers of a board's cells, which must be one for each cell;
/// `name` names the column in a failure.
#[must_use]
#[track_caller]
pub fn board_column<Number>(column: Vec<Number>, name: &str) -> [Number; CELL_COUNT] {
    let count = column.len();
    let Ok(numbers) = column.try_into() else {
        assert::unreachable(
            &count,
            &format!("sudoku play: the {name} hold a number for each of {CELL_COUNT} cells"),
        );
    };
    numbers
}

/// The game of a puzzle before its first entry, paused at no time played.
/// `givens` must be a puzzle's, which have one solution.
#[must_use]
#[track_caller]
pub fn new_game(givens: &Givens) -> Game {
    let game = Game {
        givens: *givens,
        digits: *givens,
        notes: [0; CELL_COUNT],
        history: Vec::new(),
        elapsed_ms: 0.0,
        ticked_at_ms: None,
    };
    assert_game(&game);
    let repeated = repeated_cells(&game);
    assert::condition(repeated.is_empty(), || {
        format!("sudoku play: the givens repeat a digit in the cells {repeated:?}")
    });
    game
}

/// Whether `game` is running, paused, or solved.
#[must_use]
pub fn phase(game: &Game) -> Phase {
    if is_solved(&game.digits) {
        return Phase::Solved;
    }
    if game.ticked_at_ms.is_some() {
        return Phase::Running;
    }
    Phase::Paused
}

/// The index of every cell that holds a digit another cell of its row, column,
/// or box holds too, in order.
#[must_use]
pub fn repeated_cells(game: &Game) -> Vec<u8> {
    let repeated = Grid::of(&game.digits).repeated_cells();
    (0..)
        .zip(cells())
        .filter(|(_, cell)| cell & repeated != 0)
        .map(|(index, _)| index)
        .collect()
}

/// Starts the clock of a paused game at `now_ms`.
///
/// # Errors
///
/// The game runs already or is solved.
#[track_caller]
pub fn resume(game: &Game, now_ms: f64) -> Result<Game, PlayRefusal> {
    assert_game(game);
    assert_time(now_ms);
    match phase(game) {
        Phase::Running => Err(PlayRefusal::Running),
        Phase::Solved => Err(PlayRefusal::Solved),
        Phase::Paused => Ok(Game {
            ticked_at_ms: Some(now_ms.floor()),
            ..game.clone()
        }),
    }
}

/// Moves the clock of a running game to `now_ms`.
///
/// # Errors
///
/// The clock is stopped, since the game is paused or solved.
#[track_caller]
pub fn tick(game: &Game, now_ms: f64) -> Result<Game, PlayRefusal> {
    assert_game(game);
    assert_time(now_ms);
    let ticked_at_ms = running_since(game)?;
    let now_ms = now_ms.floor();
    assert::condition(ticked_at_ms <= now_ms, || {
        format!(
            "sudoku play: the time {} is before the last tick at {}",
            number_text(now_ms),
            number_text(ticked_at_ms)
        )
    });
    let step_ms = (now_ms - ticked_at_ms).min(TICK_MS_MAX);
    Ok(Game {
        elapsed_ms: (game.elapsed_ms + step_ms).min(ELAPSED_MS_MAX),
        ticked_at_ms: Some(now_ms),
        ..game.clone()
    })
}

/// Moves the clock of a running game to `now_ms` and stops it.
///
/// # Errors
///
/// The clock is stopped already, since the game is paused or solved.
#[track_caller]
pub fn pause(game: &Game, now_ms: f64) -> Result<Game, PlayRefusal> {
    let ticked = tick(game, now_ms)?;
    Ok(Game {
        ticked_at_ms: None,
        ..ticked
    })
}

/// Puts a digit in a cell, or takes it out where the cell holds that digit.
/// Every note stays.
///
/// # Errors
///
/// The game is paused or solved, or the cell holds a given.
#[track_caller]
pub fn enter_digit(game: &Game, entry: Entry) -> Result<Game, PlayRefusal> {
    assert_digit(entry.digit);
    let ticked = tick(game, entry.now_ms)?;
    let before = open_contents(&ticked, entry.cell)?;
    let digit = if before.digit == entry.digit {
        EMPTY
    } else {
        entry.digit
    };
    Ok(changed(&ticked, Contents { digit, ..before }))
}

/// Writes a note in a cell with no digit, or takes it out where the cell holds
/// that note.
///
/// # Errors
///
/// The game is paused or solved, or the cell holds a given or a digit.
#[track_caller]
pub fn toggle_note(game: &Game, entry: Entry) -> Result<Game, PlayRefusal> {
    assert_digit(entry.digit);
    let ticked = tick(game, entry.now_ms)?;
    let before = open_contents(&ticked, entry.cell)?;
    if before.digit != EMPTY {
        return Err(PlayRefusal::Filled);
    }
    let notes = before.notes ^ note_of(entry.digit);
    Ok(changed(&ticked, Contents { notes, ..before }))
}

/// Takes the digit out of a cell, which leaves the notes under it, or the notes
/// out of a cell with no digit.
///
/// # Errors
///
/// The game is paused or solved, or the cell holds a given or nothing.
#[track_caller]
pub fn erase(game: &Game, erasure: Erasure) -> Result<Game, PlayRefusal> {
    let ticked = tick(game, erasure.now_ms)?;
    let before = open_contents(&ticked, erasure.cell)?;
    if before.digit != EMPTY {
        let digit = EMPTY;
        return Ok(changed(&ticked, Contents { digit, ..before }));
    }
    if before.notes != 0 {
        return Ok(changed(&ticked, Contents { notes: 0, ..before }));
    }
    Err(PlayRefusal::NothingToErase)
}

/// Takes back the latest change left. The time played stays.
///
/// # Errors
///
/// The game is paused or solved, or no change is left.
#[track_caller]
pub fn undo(game: &Game, now_ms: f64) -> Result<Game, PlayRefusal> {
    let mut ticked = tick(game, now_ms)?;
    let Some(before) = ticked.history.pop() else {
        return Err(PlayRefusal::NothingToUndo);
    };
    Ok(written(&ticked, before))
}

/// The paused or solved game that `stored` holds.
///
/// # Errors
///
/// The reason it holds none. A game's givens must have one solution, whichever
/// puzzle they are of.
pub fn read_stored(stored: &StoredGame) -> Result<Game, StoredRefusal> {
    let game = Game {
        givens: cell_numbers(&stored.givens)?,
        digits: cell_numbers(&stored.digits)?,
        notes: cell_numbers(&stored.notes)?,
        history: stored_history(&stored.history)?,
        elapsed_ms: stored.elapsed_ms,
        ticked_at_ms: None,
    };
    check(&game)?;
    match solutions_of(&Grid::of(&game.givens)) {
        Solutions::One => Ok(game),
        Solutions::NoneOrSeveral => Err(StoredRefusal::NotOneSolution),
        Solutions::Undecided => Err(StoredRefusal::TooManySteps),
    }
}

/// The number of each cell.
fn cell_numbers<Number: FromStr>(column: &[f64]) -> Result<[Number; CELL_COUNT], StoredRefusal> {
    if column.len() != CELL_COUNT {
        return Err(StoredRefusal::InvalidShape);
    }
    let numbers: Vec<Number> = column
        .iter()
        .map(|number| whole_number(*number))
        .collect::<Result<_, _>>()?;
    numbers.try_into().map_err(|_| StoredRefusal::InvalidShape)
}

fn stored_history(column: &[f64]) -> Result<Vec<Contents>, StoredRefusal> {
    let (changes, rest) = column.as_chunks::<CHANGE_NUMBER_COUNT>();
    let is_whole = rest.is_empty();
    let is_bounded = changes.len() <= HISTORY_COUNT_MAX;
    if !(is_whole && is_bounded) {
        return Err(StoredRefusal::InvalidShape);
    }
    changes.iter().map(stored_change).collect()
}

fn stored_change(
    [cell, digit, notes]: &[f64; CHANGE_NUMBER_COUNT],
) -> Result<Contents, StoredRefusal> {
    Ok(Contents {
        cell: whole_number(*cell)?,
        digit: whole_number(*digit)?,
        notes: whole_number(*notes)?,
    })
}

/// `number` as an integer type, which reads the double's text: a fraction, a
/// number out of the type's range, NaN, and an infinity are each no integer's
/// text.
fn whole_number<Number: FromStr>(number: f64) -> Result<Number, StoredRefusal> {
    number
        .to_string()
        .parse()
        .map_err(|_| StoredRefusal::OutOfBounds)
}

/// Checks what every game holds, apart from its clock and its givens' solution.
fn check(game: &Game) -> Result<(), StoredRefusal> {
    if game.history.len() > HISTORY_COUNT_MAX {
        return Err(StoredRefusal::InvalidShape);
    }
    let is_whole = game.elapsed_ms.fract() == 0.0;
    let is_counted = (0.0..=ELAPSED_MS_MAX).contains(&game.elapsed_ms);
    let are_givens_digits = game.givens.iter().all(|given| is_digit_or_empty(*given));
    let is_time = is_whole && is_counted;
    if !(is_time && are_givens_digits) {
        return Err(StoredRefusal::OutOfBounds);
    }
    for contents in contents(game).chain(game.history.iter().copied()) {
        check_contents(contents)?;
    }
    for (contents, given) in contents(game).zip(game.givens) {
        let is_untouched = contents.digit == given && contents.notes == 0;
        if given != EMPTY && !is_untouched {
            return Err(StoredRefusal::ChangedGiven);
        }
    }
    let is_given_changed = game
        .history
        .iter()
        .any(|before| given_at(game, before.cell) != EMPTY);
    if is_given_changed {
        return Err(StoredRefusal::ChangedGiven);
    }
    Ok(())
}

fn check_contents(contents: Contents) -> Result<(), StoredRefusal> {
    let is_on_board = usize::from(contents.cell) < CELL_COUNT;
    let is_noted = contents.notes <= ALL_NOTES;
    let is_filled = is_digit_or_empty(contents.digit) && is_noted;
    if is_on_board && is_filled {
        return Ok(());
    }
    Err(StoredRefusal::OutOfBounds)
}

fn is_digit_or_empty(number: u8) -> bool {
    usize::from(number) <= SIDE
}

/// What each cell holds, in order.
fn contents(game: &Game) -> impl Iterator<Item = Contents> {
    let held = game.digits.into_iter().zip(game.notes);
    (0..)
        .zip(held)
        .map(|(cell, (digit, notes))| Contents { cell, digit, notes })
}

/// The given of a cell, or `EMPTY`.
fn given_at(game: &Game, cell: u8) -> u8 {
    game.givens.get(usize::from(cell)).copied().unwrap_or(EMPTY)
}

#[track_caller]
fn assert_game(game: &Game) {
    let checked = check(game);
    assert::condition(checked.is_ok(), || {
        let refusal = checked.map_or_else(StoredRefusal::name, |()| "none");
        format!("sudoku play: a game breaks its rules: {refusal}")
    });
    let is_stopped = game.ticked_at_ms.is_none();
    assert::condition(is_stopped || !is_solved(&game.digits), || {
        "sudoku play: the clock of a solved game runs".to_owned()
    });
}

#[track_caller]
fn assert_time(now_ms: f64) {
    let is_time = now_ms.is_finite() && now_ms >= 0.0;
    assert::condition(is_time, || {
        format!(
            "sudoku play: the time {} is not a count of milliseconds",
            number_text(now_ms)
        )
    });
}

#[track_caller]
fn assert_digit(digit: u8) {
    let is_digit = digit != EMPTY && is_digit_or_empty(digit);
    assert::condition(is_digit, || {
        format!("sudoku play: the digit {digit} is not from 1 to 9")
    });
}

fn is_solved(digits: &Givens) -> bool {
    let grid = Grid::of(digits);
    grid.is_full() && grid.repeated_cells() == 0
}

/// The time the clock of a running game last moved at.
fn running_since(game: &Game) -> Result<f64, PlayRefusal> {
    if is_solved(&game.digits) {
        return Err(PlayRefusal::Solved);
    }
    game.ticked_at_ms.ok_or(PlayRefusal::Paused)
}

/// What a cell the player fills holds.
#[track_caller]
fn open_contents(game: &Game, cell: u8) -> Result<Contents, PlayRefusal> {
    let Some(held) = contents(game).nth(usize::from(cell)) else {
        assert::unreachable(&cell, "sudoku play: no such cell is on the board");
    };
    if given_at(game, cell) != EMPTY {
        return Err(PlayRefusal::Given);
    }
    Ok(held)
}

fn note_of(digit: u8) -> u16 {
    1_u16.wrapping_shl(u32::from(digit).saturating_sub(1))
}

/// The game with a cell changed to hold `after`, which `undo` takes back.
fn changed(game: &Game, after: Contents) -> Game {
    let next = written(game, after);
    let held = contents(game).filter(|held| held.cell == after.cell);
    let history = game.history.iter().copied().chain(held);
    let change_count = game.history.len().saturating_add(1);
    let dropped_count = change_count.saturating_sub(HISTORY_COUNT_MAX);
    Game {
        history: history.skip(dropped_count).collect(),
        ..next
    }
}

/// The game with a cell that holds `after`, its clock stopped where that solves
/// the puzzle.
fn written(game: &Game, after: Contents) -> Game {
    let mut next = game.clone();
    let index = usize::from(after.cell);
    if let Some(digit) = next.digits.get_mut(index) {
        *digit = after.digit;
    }
    if let Some(notes) = next.notes.get_mut(index) {
        *notes = after.notes;
    }
    if is_solved(&next.digits) {
        next.ticked_at_ms = None;
    }
    next
}

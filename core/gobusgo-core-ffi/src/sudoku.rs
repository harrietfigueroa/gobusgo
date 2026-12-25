//! Sudoku for Swift and Kotlin. A game crosses as a record of its own, its
//! cells as lists, since uniffi carries no array of a fixed length; a list of
//! any other length than the board's aborts the app.

use gobusgo_core::games::sudoku_play::{self, Game, board_column};
use gobusgo_core::games::sudoku_puzzle::{self, Attempt, Puzzle};

// The names Swift and Kotlin know these types by, where the core's own name is
// another.
type SudokuLevel = sudoku_puzzle::Level;
type SudokuTechnique = sudoku_puzzle::Technique;
type SudokuSearch = sudoku_puzzle::Search;
type SudokuPhase = sudoku_play::Phase;
type SudokuContents = sudoku_play::Contents;
type SudokuEntry = sudoku_play::Entry;
type SudokuErasure = sudoku_play::Erasure;
type SudokuStoredGame = sudoku_play::StoredGame;
type SudokuPlayRefusal = sudoku_play::PlayRefusal;
type SudokuStoredRefusal = sudoku_play::StoredRefusal;

/// How hard a puzzle is.
#[uniffi::remote(Enum)]
pub enum SudokuLevel {
    Easy,
    Medium,
    Hard,
}

/// The hardest technique a puzzle takes, each harder than the one before.
#[uniffi::remote(Enum)]
pub enum SudokuTechnique {
    Single,
    Pair,
    Triple,
}

/// A search for the puzzle of a date and level, between two of its attempts.
#[uniffi::remote(Record)]
pub struct SudokuSearch {
    pub date: String,
    pub level: SudokuLevel,
    pub attempt_count: u32,
    pub random_state: u32,
}

/// What a game is doing.
#[uniffi::remote(Enum)]
pub enum SudokuPhase {
    Running,
    Paused,
    Solved,
}

/// What a cell holds: its digit, or 0, and its notes, bit n set for the digit n + 1.
#[uniffi::remote(Record)]
pub struct SudokuContents {
    pub cell: u8,
    pub digit: u8,
    pub notes: u16,
}

/// A digit entered in a cell, as the cell's digit or as a note.
#[uniffi::remote(Record)]
pub struct SudokuEntry {
    pub cell: u8,
    pub digit: u8,
    pub now_ms: f64,
}

/// An erasure of what a cell holds.
#[uniffi::remote(Record)]
pub struct SudokuErasure {
    pub cell: u8,
    pub now_ms: f64,
}

/// The fields of a stored game, as the numbers its caller read, whatever they
/// are: the history as three numbers a change, the cell and the digit and the
/// notes it held before.
#[uniffi::remote(Record)]
pub struct SudokuStoredGame {
    pub givens: Vec<f64>,
    pub digits: Vec<f64>,
    pub notes: Vec<f64>,
    pub history: Vec<f64>,
    pub elapsed_ms: f64,
}

/// Why a game stays as it is.
#[uniffi::remote(Enum)]
pub enum SudokuPlayRefusal {
    Paused,
    Running,
    Solved,
    Given,
    Filled,
    NothingToErase,
    NothingToUndo,
}

/// Why a stored game is not read back.
#[uniffi::remote(Enum)]
pub enum SudokuStoredRefusal {
    InvalidShape,
    OutOfBounds,
    ChangedGiven,
    NotOneSolution,
    TooManySteps,
}

/// The puzzle of a date and level: the digit of each cell, row by row, or 0 for
/// a cell the player fills, and the hardest technique it takes to solve.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SudokuPuzzle {
    pub date: String,
    pub level: SudokuLevel,
    pub givens: Vec<u8>,
    pub technique: SudokuTechnique,
}

/// The state of a game: each column a number for each cell, row by row.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct SudokuGame {
    pub givens: Vec<u8>,
    /// The digit of each cell, the givens included, or 0.
    pub digits: Vec<u8>,
    /// The notes of each cell, bit n set for the digit n + 1.
    pub notes: Vec<u16>,
    /// What the cell of each change held before it, the oldest change first.
    pub history: Vec<SudokuContents>,
    /// The time played, in whole milliseconds.
    pub elapsed_ms: f64,
    /// The time the clock last moved at, or none while it is stopped.
    pub ticked_at_ms: Option<f64>,
}

/// What one attempt of a search comes to: the puzzle, the search to make the
/// next attempt of, or the end of the attempts.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum SudokuAttempt {
    Found { puzzle: SudokuPuzzle },
    Missed { search: SudokuSearch },
    Exhausted,
}

/// The next game, or why the game stays as it is.
#[derive(Debug, Clone, PartialEq, uniffi::Enum)]
pub enum SudokuPlayOutcome {
    Accepted { game: SudokuGame },
    Refused { reason: SudokuPlayRefusal },
}

/// The game a stored one holds, or why it holds none.
#[derive(Debug, Clone, PartialEq, uniffi::Enum)]
pub enum SudokuStoredOutcome {
    Accepted { game: SudokuGame },
    Refused { reason: SudokuStoredRefusal },
}

/// The version of the puzzles: one date and level give one puzzle under it.
#[uniffi::export]
#[must_use]
pub const fn sudoku_puzzle_version() -> u32 {
    sudoku_puzzle::PUZZLE_VERSION
}

/// The most a clock moves in one call, in milliseconds.
#[uniffi::export]
#[must_use]
pub const fn sudoku_tick_ms_max() -> f64 {
    sudoku_play::TICK_MS_MAX
}

/// The search for the puzzle of `level` on `date`, before its first attempt.
/// `date` must be a date of the calendar, written `YYYY-MM-DD`.
#[uniffi::export]
#[must_use]
pub fn sudoku_start_search(date: &str, level: SudokuLevel) -> SudokuSearch {
    sudoku_puzzle::start_search(date, level)
}

/// Makes one attempt of `search`, which must have an attempt left.
#[uniffi::export]
#[must_use]
pub fn sudoku_attempt_puzzle(search: &SudokuSearch) -> SudokuAttempt {
    match sudoku_puzzle::attempt_puzzle(search) {
        Attempt::Found(puzzle) => SudokuAttempt::Found {
            puzzle: puzzle_record(puzzle),
        },
        Attempt::Missed(next) => SudokuAttempt::Missed { search: next },
        Attempt::Exhausted => SudokuAttempt::Exhausted,
    }
}

/// The game of a puzzle's `givens` before its first entry, paused at no time
/// played.
#[uniffi::export]
#[must_use]
pub fn sudoku_new_game(givens: Vec<u8>) -> SudokuGame {
    let givens = board_column(givens, "givens");
    game_record(sudoku_play::new_game(&givens))
}

/// The game `stored` holds, its clock stopped.
#[uniffi::export]
#[must_use]
pub fn sudoku_read_stored(stored: &SudokuStoredGame) -> SudokuStoredOutcome {
    match sudoku_play::read_stored(stored) {
        Ok(game) => SudokuStoredOutcome::Accepted {
            game: game_record(game),
        },
        Err(reason) => SudokuStoredOutcome::Refused { reason },
    }
}

/// Whether `game` is running, paused, or solved.
#[uniffi::export]
#[must_use]
pub fn sudoku_phase(game: SudokuGame) -> SudokuPhase {
    sudoku_play::phase(&core_game(game))
}

/// The index of every cell whose digit another cell of its row, column, or box
/// holds, in order.
#[uniffi::export]
#[must_use]
pub fn sudoku_repeated_cells(game: SudokuGame) -> Vec<u8> {
    sudoku_play::repeated_cells(&core_game(game))
}

/// Starts the clock of a paused game at `now_ms`, in milliseconds, from one
/// clock that never goes back.
#[uniffi::export]
#[must_use]
pub fn sudoku_resume(game: SudokuGame, now_ms: f64) -> SudokuPlayOutcome {
    play_outcome(sudoku_play::resume(&core_game(game), now_ms))
}

/// Moves the clock of a running game to `now_ms`.
#[uniffi::export]
#[must_use]
pub fn sudoku_tick(game: SudokuGame, now_ms: f64) -> SudokuPlayOutcome {
    play_outcome(sudoku_play::tick(&core_game(game), now_ms))
}

/// Moves the clock of a running game to `now_ms` and stops it.
#[uniffi::export]
#[must_use]
pub fn sudoku_pause(game: SudokuGame, now_ms: f64) -> SudokuPlayOutcome {
    play_outcome(sudoku_play::pause(&core_game(game), now_ms))
}

/// Puts a digit in a cell, or takes it out where the cell holds that digit.
#[uniffi::export]
#[must_use]
pub fn sudoku_enter_digit(game: SudokuGame, entry: SudokuEntry) -> SudokuPlayOutcome {
    play_outcome(sudoku_play::enter_digit(&core_game(game), entry))
}

/// Writes a note in a cell with no digit, or takes it out where the cell holds
/// that note.
#[uniffi::export]
#[must_use]
pub fn sudoku_toggle_note(game: SudokuGame, entry: SudokuEntry) -> SudokuPlayOutcome {
    play_outcome(sudoku_play::toggle_note(&core_game(game), entry))
}

/// Takes the digit out of a cell, or the notes out of a cell with no digit.
#[uniffi::export]
#[must_use]
pub fn sudoku_erase(game: SudokuGame, erasure: SudokuErasure) -> SudokuPlayOutcome {
    play_outcome(sudoku_play::erase(&core_game(game), erasure))
}

/// Takes back the latest change left.
#[uniffi::export]
#[must_use]
pub fn sudoku_undo(game: SudokuGame, now_ms: f64) -> SudokuPlayOutcome {
    play_outcome(sudoku_play::undo(&core_game(game), now_ms))
}

fn puzzle_record(puzzle: Puzzle) -> SudokuPuzzle {
    SudokuPuzzle {
        date: puzzle.date,
        level: puzzle.level,
        givens: puzzle.givens.to_vec(),
        technique: puzzle.technique,
    }
}

fn game_record(game: Game) -> SudokuGame {
    SudokuGame {
        givens: game.givens.to_vec(),
        digits: game.digits.to_vec(),
        notes: game.notes.to_vec(),
        history: game.history,
        elapsed_ms: game.elapsed_ms,
        ticked_at_ms: game.ticked_at_ms,
    }
}

fn core_game(game: SudokuGame) -> Game {
    Game {
        givens: board_column(game.givens, "givens"),
        digits: board_column(game.digits, "digits"),
        notes: board_column(game.notes, "notes"),
        history: game.history,
        elapsed_ms: game.elapsed_ms,
        ticked_at_ms: game.ticked_at_ms,
    }
}

fn play_outcome(outcome: Result<Game, SudokuPlayRefusal>) -> SudokuPlayOutcome {
    match outcome {
        Ok(game) => SudokuPlayOutcome::Accepted {
            game: game_record(game),
        },
        Err(reason) => SudokuPlayOutcome::Refused { reason },
    }
}

#[cfg(test)]
mod tests {
    // Plays the easy puzzle of a date through the binding, whose first cell is
    // empty, and compares each answer with the core's own.
    use super::{
        SudokuAttempt, SudokuEntry, SudokuGame, SudokuLevel, SudokuPhase, SudokuPlayOutcome,
        SudokuPlayRefusal, SudokuStoredGame, SudokuStoredOutcome,
    };

    fn new_game() -> SudokuGame {
        let search = super::sudoku_start_search("2026-12-25", SudokuLevel::Easy);
        let SudokuAttempt::Found { puzzle } = super::sudoku_attempt_puzzle(&search) else {
            panic!("the first attempt finds the puzzle");
        };
        super::sudoku_new_game(puzzle.givens)
    }

    fn accepted(outcome: SudokuPlayOutcome) -> SudokuGame {
        let SudokuPlayOutcome::Accepted { game } = outcome else {
            panic!("the change is accepted, not {outcome:?}");
        };
        game
    }

    fn noted_game() -> SudokuGame {
        let running = accepted(super::sudoku_resume(new_game(), 0.0));
        let note = SudokuEntry {
            cell: 0,
            digit: 9,
            now_ms: 100.0,
        };
        accepted(super::sudoku_toggle_note(running, note))
    }

    #[test]
    fn a_game_crosses_back_as_the_core_game() {
        let game = noted_game();
        assert_eq!(super::game_record(super::core_game(game.clone())), game);
    }

    #[test]
    fn an_undo_takes_the_note_back() {
        let undone = accepted(super::sudoku_undo(noted_game(), 200.0));
        assert_eq!(undone.notes, new_game().notes);
    }

    #[test]
    fn a_refused_change_names_its_reason() {
        let refused = SudokuPlayOutcome::Refused {
            reason: SudokuPlayRefusal::Paused,
        };
        assert_eq!(super::sudoku_undo(new_game(), 0.0), refused);
    }

    #[test]
    fn a_running_game_is_running() {
        assert_eq!(super::sudoku_phase(noted_game()), SudokuPhase::Running);
    }

    #[test]
    fn a_stored_game_reads_back() {
        let game = new_game();
        let cells: Vec<f64> = game.givens.iter().copied().map(f64::from).collect();
        let stored = SudokuStoredGame {
            givens: cells.clone(),
            digits: cells,
            notes: vec![0.0; game.notes.len()],
            history: Vec::new(),
            elapsed_ms: 0.0,
        };
        let read = super::sudoku_read_stored(&stored);
        assert_eq!(read, SudokuStoredOutcome::Accepted { game });
    }
}

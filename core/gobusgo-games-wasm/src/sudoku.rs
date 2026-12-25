//! Sudoku for the web. A search, a puzzle, and a game each cross as a frozen
//! object: a game's cells as typed arrays, `Uint8Array` for its givens and
//! digits and `Uint16Array` for its notes, and its history as one `Uint16Array`
//! of three numbers a change, the cell and the digit and notes it held before.

use gobusgo_core::assert;
use gobusgo_core::games::sudoku_play::{
    self, CHANGE_NUMBER_COUNT, Contents, Entry, Erasure, Game, OutcomeKind, Phase, PlayRefusal,
    StoredGame, StoredRefusal, board_column,
};
use gobusgo_core::games::sudoku_puzzle::{
    self, Attempt, AttemptKind, Level, Puzzle, Search, level_named,
};
use gobusgo_wasm_values::{
    caught, count, names, number, number_property, property, refusal, text, type_name,
};
use wasm_bindgen::prelude::{JsValue, wasm_bindgen};

// The objects a result crosses as, built from copies; a column of a game as the
// typed array it is; and a column of a stored game as numbers. A stored value
// comes from outside the application, so any of them has an answer: an entry
// that is no number is NaN, and a column that is no array is one NaN, a length
// no column has, which the core refuses.
#[wasm_bindgen(inline_js = "
export function search(date, level, attemptCount, randomState) {
  return Object.freeze({date, level, attemptCount, randomState})
}
export function found(kind, date, level, givens, technique) {
  return {kind, puzzle: Object.freeze({date, level, givens, technique})}
}
export function missed(kind, search) { return {kind, search} }
export function exhausted(kind) { return {kind} }
export function game(givens, digits, notes, history, elapsedMs, tickedAtMs) {
  return Object.freeze({givens, digits, notes, history, elapsedMs, tickedAtMs})
}
export function accepted(kind, game) { return {kind, game} }
export function column(value) { return value }
function storedNumber(value) {
  if (typeof value === 'number') {
    return value
  }
  return Number.NaN
}
export function storedElapsed(stored) { return storedNumber(Object(stored).elapsedMs) }
export function storedColumn(stored, key) {
  const value = Object(stored)[key]
  if (Array.isArray(value)) {
    return Float64Array.from(value, storedNumber)
  }
  return Float64Array.of(Number.NaN)
}
")]
extern "C" {
    #[wasm_bindgen(catch, js_name = search)]
    fn try_search(
        date: &str,
        level: &str,
        attempt_count: u32,
        random_state: u32,
    ) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = found)]
    fn try_found(
        kind: &str,
        date: &str,
        level: &str,
        givens: Vec<u8>,
        technique: &str,
    ) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = missed)]
    fn try_missed(kind: &str, search: JsValue) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = exhausted)]
    fn try_exhausted(kind: &str) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = game)]
    fn try_game(
        givens: Vec<u8>,
        digits: Vec<u8>,
        notes: Vec<u16>,
        history: Vec<u16>,
        elapsed_ms: f64,
        ticked_at_ms: JsValue,
    ) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = accepted)]
    fn try_accepted(kind: &str, game: JsValue) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = column)]
    fn try_bytes(value: &JsValue) -> Result<Vec<u8>, JsValue>;

    #[wasm_bindgen(catch, js_name = column)]
    fn try_halves(value: &JsValue) -> Result<Vec<u16>, JsValue>;

    #[wasm_bindgen(catch, js_name = storedElapsed)]
    fn try_stored_elapsed(stored: &JsValue) -> Result<f64, JsValue>;

    #[wasm_bindgen(catch, js_name = storedColumn)]
    fn try_stored_column(stored: &JsValue, key: &str) -> Result<Vec<f64>, JsValue>;
}

/// The version of the puzzles: one date and level give one puzzle under it.
#[wasm_bindgen(js_name = sudokuPuzzleVersion)]
#[must_use]
// wasm-bindgen exports no const fn.
#[expect(clippy::missing_const_for_fn)]
pub fn puzzle_version() -> u32 {
    sudoku_puzzle::PUZZLE_VERSION
}

/// The most a clock moves in one call, in milliseconds.
#[wasm_bindgen(js_name = sudokuTickMsMax)]
#[must_use]
// wasm-bindgen exports no const fn.
#[expect(clippy::missing_const_for_fn)]
pub fn tick_ms_max() -> f64 {
    sudoku_play::TICK_MS_MAX
}

/// The levels' names, a frozen object of each under itself, as every export
/// ending in `Names` returns.
#[wasm_bindgen(js_name = sudokuLevelNames)]
#[must_use]
pub fn level_names() -> JsValue {
    names(Level::ALL.map(|level| level.name().to_owned()).to_vec())
}

/// The names of the kinds `sudokuAttemptPuzzle` returns.
#[wasm_bindgen(js_name = sudokuAttemptKindNames)]
#[must_use]
pub fn attempt_kind_names() -> JsValue {
    names(AttemptKind::ALL.map(|kind| kind.name().to_owned()).to_vec())
}

/// The names of the kinds a change of a game and `sudokuReadStored` return.
#[wasm_bindgen(js_name = sudokuOutcomeKindNames)]
#[must_use]
pub fn outcome_kind_names() -> JsValue {
    names(OutcomeKind::ALL.map(|kind| kind.name().to_owned()).to_vec())
}

/// The names of the phases `sudokuPhase` returns.
#[wasm_bindgen(js_name = sudokuPhaseNames)]
#[must_use]
pub fn phase_names() -> JsValue {
    names(Phase::ALL.map(|phase| phase.name().to_owned()).to_vec())
}

/// The names of the reasons a change of a game is refused.
#[wasm_bindgen(js_name = sudokuPlayRefusalNames)]
#[must_use]
pub fn play_refusal_names() -> JsValue {
    names(
        PlayRefusal::ALL
            .map(|reason| reason.name().to_owned())
            .to_vec(),
    )
}

/// The names of the reasons `sudokuReadStored` refuses a stored game.
#[wasm_bindgen(js_name = sudokuStoredRefusalNames)]
#[must_use]
pub fn stored_refusal_names() -> JsValue {
    names(
        StoredRefusal::ALL
            .map(|reason| reason.name().to_owned())
            .to_vec(),
    )
}

/// The search for the puzzle of `{date, level}`, before its first attempt. The
/// date must be one of the calendar, written `YYYY-MM-DD`, and the level one of
/// `sudokuLevelNames()`.
#[wasm_bindgen(js_name = sudokuStartSearch)]
#[must_use]
pub fn start_search(options: &JsValue) -> JsValue {
    let date = text(&property(options, "date"));
    let level = level_named(&text(&property(options, "level")));
    search_value(&sudoku_puzzle::start_search(&date, level))
}

/// Makes one attempt of `search`: `{kind: "found", puzzle}`, `{kind: "missed",
/// search}` with the search to make the next attempt of, or `{kind:
/// "exhausted"}` once the last attempt is made.
#[wasm_bindgen(js_name = sudokuAttemptPuzzle)]
#[must_use]
pub fn attempt_puzzle(search: &JsValue) -> JsValue {
    let attempt = sudoku_puzzle::attempt_puzzle(&Search {
        date: text(&property(search, "date")),
        level: level_named(&text(&property(search, "level"))),
        attempt_count: count(number_property(search, "attemptCount"), "attemptCount"),
        random_state: count(number_property(search, "randomState"), "randomState"),
    });
    let kind = attempt.kind().name();
    match attempt {
        Attempt::Found(puzzle) => found(kind, &puzzle),
        Attempt::Missed(next) => caught(try_missed(kind, search_value(&next)), "building a miss"),
        Attempt::Exhausted => caught(try_exhausted(kind), "building an end"),
    }
}

/// The game of a puzzle's `givens`, a `Uint8Array`, before its first entry,
/// paused at no time played.
#[wasm_bindgen(js_name = sudokuNewGame)]
#[must_use]
pub fn new_game(givens: &JsValue) -> JsValue {
    let givens = board_column(byte_column(givens, "givens"), "givens");
    game_value(&sudoku_play::new_game(&givens))
}

/// The game `stored` holds, its clock stopped, as `{kind: "accepted", game}` or
/// `{kind: "refused", reason}`. `stored` is any value JSON can hold: a stored
/// game is an object of a game's `givens`, `digits`, `notes`, and `history` as
/// plain arrays, with its `elapsedMs`.
#[wasm_bindgen(js_name = sudokuReadStored)]
#[must_use]
pub fn read_stored(stored: &JsValue) -> JsValue {
    let elapsed_ms = caught(try_stored_elapsed(stored), "reading a stored time");
    let read = sudoku_play::read_stored(&StoredGame {
        givens: stored_column(stored, "givens"),
        digits: stored_column(stored, "digits"),
        notes: stored_column(stored, "notes"),
        history: stored_column(stored, "history"),
        elapsed_ms,
    });
    outcome_value(read.map_err(StoredRefusal::name))
}

/// Whether `game` is running, paused, or solved, by its name.
#[wasm_bindgen(js_name = sudokuPhase)]
#[must_use]
pub fn phase(game: &JsValue) -> String {
    sudoku_play::phase(&game_of(game)).name().to_owned()
}

/// The index of every cell whose digit another cell of its row, column, or box
/// holds, a `Uint8Array` in order.
#[wasm_bindgen(js_name = sudokuRepeatedCells)]
#[must_use]
pub fn repeated_cells(game: &JsValue) -> Vec<u8> {
    sudoku_play::repeated_cells(&game_of(game))
}

/// Starts the clock of a paused game. This and every change of a game below
/// return `{kind: "accepted", game}` with the next game, or `{kind: "refused",
/// reason}`, which leaves the game as it is. `nowMs` is in milliseconds, from
/// one clock that never goes back.
#[wasm_bindgen(js_name = sudokuResume)]
#[must_use]
pub fn resume(game: &JsValue, now_ms: &JsValue) -> JsValue {
    play_value(sudoku_play::resume(&game_of(game), time_of(now_ms)))
}

/// Moves the clock of a running game.
#[wasm_bindgen(js_name = sudokuTick)]
#[must_use]
pub fn tick(game: &JsValue, now_ms: &JsValue) -> JsValue {
    play_value(sudoku_play::tick(&game_of(game), time_of(now_ms)))
}

/// Moves the clock of a running game and stops it.
#[wasm_bindgen(js_name = sudokuPause)]
#[must_use]
pub fn pause(game: &JsValue, now_ms: &JsValue) -> JsValue {
    play_value(sudoku_play::pause(&game_of(game), time_of(now_ms)))
}

/// Puts the digit of `{cell, digit, nowMs}` in its cell, or takes it out where
/// the cell holds that digit.
#[wasm_bindgen(js_name = sudokuEnterDigit)]
#[must_use]
pub fn enter_digit(game: &JsValue, entry: &JsValue) -> JsValue {
    play_value(sudoku_play::enter_digit(&game_of(game), entry_of(entry)))
}

/// Writes the digit of `{cell, digit, nowMs}` as a note in its cell, or takes it
/// out where the cell holds that note.
#[wasm_bindgen(js_name = sudokuToggleNote)]
#[must_use]
pub fn toggle_note(game: &JsValue, entry: &JsValue) -> JsValue {
    play_value(sudoku_play::toggle_note(&game_of(game), entry_of(entry)))
}

/// Takes the digit out of the cell of `{cell, nowMs}`, or the notes out of a
/// cell with no digit.
#[wasm_bindgen(js_name = sudokuErase)]
#[must_use]
pub fn erase(game: &JsValue, erasure: &JsValue) -> JsValue {
    let erasure = Erasure {
        cell: count(number_property(erasure, "cell"), "cell"),
        now_ms: number_property(erasure, "nowMs"),
    };
    play_value(sudoku_play::erase(&game_of(game), erasure))
}

/// Takes back the latest change left.
#[wasm_bindgen(js_name = sudokuUndo)]
#[must_use]
pub fn undo(game: &JsValue, now_ms: &JsValue) -> JsValue {
    play_value(sudoku_play::undo(&game_of(game), time_of(now_ms)))
}

fn search_value(search: &Search) -> JsValue {
    caught(
        try_search(
            &search.date,
            search.level.name(),
            search.attempt_count,
            search.random_state,
        ),
        "building a search",
    )
}

fn found(kind: &str, puzzle: &Puzzle) -> JsValue {
    caught(
        try_found(
            kind,
            &puzzle.date,
            puzzle.level.name(),
            puzzle.givens.to_vec(),
            puzzle.technique.name(),
        ),
        "building a puzzle",
    )
}

fn play_value(outcome: Result<Game, PlayRefusal>) -> JsValue {
    outcome_value(outcome.map_err(PlayRefusal::name))
}

fn outcome_value(outcome: Result<Game, &str>) -> JsValue {
    match outcome {
        Ok(game) => caught(
            try_accepted(OutcomeKind::Accepted.name(), game_value(&game)),
            "building a result",
        ),
        Err(reason) => refusal(OutcomeKind::Refused.name(), reason),
    }
}

fn game_value(game: &Game) -> JsValue {
    let mut history = Vec::with_capacity(game.history.len().saturating_mul(CHANGE_NUMBER_COUNT));
    for before in &game.history {
        history.push(u16::from(before.cell));
        history.push(u16::from(before.digit));
        history.push(before.notes);
    }
    let ticked_at_ms = match game.ticked_at_ms {
        Some(ticked_at_ms) => JsValue::from_f64(ticked_at_ms),
        None => JsValue::NULL,
    };
    caught(
        try_game(
            game.givens.to_vec(),
            game.digits.to_vec(),
            game.notes.to_vec(),
            history,
            game.elapsed_ms,
            ticked_at_ms,
        ),
        "building a game",
    )
}

// The game an earlier call returned, whose every field must be of the type it
// crossed as.
fn game_of(value: &JsValue) -> Game {
    let givens = byte_column(&property(value, "givens"), "givens");
    let digits = byte_column(&property(value, "digits"), "digits");
    let notes = half_column(&property(value, "notes"), "notes");
    let history = half_column(&property(value, "history"), "history");
    let ticked_at_ms = property(value, "tickedAtMs");
    Game {
        givens: board_column(givens, "givens"),
        digits: board_column(digits, "digits"),
        notes: board_column(notes, "notes"),
        history: changes_of(&history),
        elapsed_ms: number_property(value, "elapsedMs"),
        ticked_at_ms: if ticked_at_ms.is_null() {
            None
        } else {
            Some(number(&ticked_at_ms, "tickedAtMs"))
        },
    }
}

fn changes_of(history: &[u16]) -> Vec<Contents> {
    let (changes, rest) = history.as_chunks::<CHANGE_NUMBER_COUNT>();
    assert::condition(rest.is_empty(), || {
        format!(
            "binding: a history of {} numbers is cut inside a change",
            history.len()
        )
    });
    changes
        .iter()
        .map(|[cell, digit, notes]| Contents {
            cell: byte_of(*cell),
            digit: byte_of(*digit),
            notes: *notes,
        })
        .collect()
}

fn byte_of(number: u16) -> u8 {
    let Ok(byte) = u8::try_from(number) else {
        assert::unreachable(&number, "binding: a history's cell or digit fits a byte");
    };
    byte
}

fn entry_of(value: &JsValue) -> Entry {
    Entry {
        cell: count(number_property(value, "cell"), "cell"),
        digit: count(number_property(value, "digit"), "digit"),
        now_ms: number_property(value, "nowMs"),
    }
}

fn time_of(now_ms: &JsValue) -> f64 {
    number(now_ms, "nowMs")
}

// The names `Object.prototype.toString` gives the typed arrays of a game.
const BYTES_TYPE_NAME: &str = "[object Uint8Array]";
const HALVES_TYPE_NAME: &str = "[object Uint16Array]";

fn byte_column(value: &JsValue, name: &str) -> Vec<u8> {
    assert_type(value, name, BYTES_TYPE_NAME);
    caught(try_bytes(value), "reading a column")
}

fn half_column(value: &JsValue, name: &str) -> Vec<u16> {
    assert_type(value, name, HALVES_TYPE_NAME);
    caught(try_halves(value), "reading a column")
}

fn assert_type(value: &JsValue, name: &str, expected: &str) {
    let actual = type_name(value, "naming a column's type");
    assert::condition(actual == expected, || {
        format!("binding: the {name} are an {actual}, not an {expected}")
    });
}

fn stored_column(stored: &JsValue, key: &str) -> Vec<f64> {
    caught(try_stored_column(stored, key), "reading a stored column")
}

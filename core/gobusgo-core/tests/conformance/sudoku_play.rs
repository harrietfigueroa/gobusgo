// Checks the play of a Sudoku puzzle through its public functions alone. Each
// case of the shared fixture reads a stored game back, plays its steps, and
// compares the whole game with the cells, the time, and the phase the fixture
// gives. The check that a stored game's givens have one solution is also
// compared with this suite's own count of solutions, which shares nothing with
// the core.

use gobusgo_core::games::sudoku_play::{
    CHANGE_NUMBER_COUNT, ELAPSED_MS_MAX, Entry, Erasure, Game, HISTORY_COUNT_MAX, PlayRefusal,
    StoredGame, StoredRefusal, TICK_MS_MAX, board_column, enter_digit, erase, new_game, pause,
    phase, read_stored, repeated_cells, resume, tick, toggle_note, undo,
};
use gobusgo_core::games::sudoku_puzzle::{CELL_COUNT, EMPTY, Givens};

use crate::assert_fails;
use crate::byte_count;
use crate::failure_of;
use crate::fixture;
use crate::json::Value;
use crate::sudoku_puzzle::{SWEPT_PUZZLES, board_of, givens_of, name_of, solution_count};

// The bit of each note, by its digit.
const NOTE_BITS: [u16; 10] = [0, 1, 2, 4, 8, 16, 32, 64, 128, 256];

fn cases() -> Value {
    fixture(include_str!(
        "../../../../test/fixtures/games/sudoku_play.json"
    ))
}

fn small(value: &Value) -> u8 {
    byte_count(value).try_into().unwrap()
}

fn doubles(digits: &Givens) -> Vec<f64> {
    digits.iter().copied().map(f64::from).collect()
}

/// A stored game of `givens` that nothing was entered in.
fn untouched(givens: &Givens) -> StoredGame {
    StoredGame {
        givens: doubles(givens),
        digits: doubles(givens),
        notes: vec![0.0; givens.len()],
        history: Vec::new(),
        elapsed_ms: 0.0,
    }
}

fn stored_start(name: &str) -> StoredGame {
    let cases = cases();
    let start = cases.get("starts").get(name);
    StoredGame {
        digits: doubles(&board_of(start.get("digits"))),
        elapsed_ms: start.get("elapsedMs").number(),
        ..untouched(&givens_of(start))
    }
}

fn start_game(name: &str) -> Game {
    read_stored(&stored_start(name)).unwrap()
}

fn entry_of(step: &Value) -> Entry {
    Entry {
        cell: small(step.get("cell")),
        digit: small(step.get("digit")),
        now_ms: step.get("at").number(),
    }
}

fn stepped(game: &Game, step: &Value) -> Result<Game, PlayRefusal> {
    let now_ms = step.get("at").number();
    match step.get("do").text() {
        "resume" => resume(game, now_ms),
        "pause" => pause(game, now_ms),
        "tick" => tick(game, now_ms),
        "undo" => undo(game, now_ms),
        "digit" => enter_digit(game, entry_of(step)),
        "note" => toggle_note(game, entry_of(step)),
        "erase" => erase(
            game,
            Erasure {
                cell: small(step.get("cell")),
                now_ms,
            },
        ),
        unknown => panic!("no step is named {unknown}"),
    }
}

/// The game after a case's steps, each of which must be refused where the case
/// says so and nowhere else.
fn played(case: &Value) -> Game {
    let name = case.get("name").text();
    let mut game = start_game(case.member("start").map_or("fresh", Value::text));
    for (index, step) in case.get("steps").items().iter().enumerate() {
        let outcome = stepped(&game, step);
        let refusal = outcome.as_ref().err().map(|refusal| refusal.name());
        assert_eq!(
            refusal,
            step.member("refusal").map(Value::text),
            "{name}: step {index}"
        );
        if let Ok(next) = outcome {
            game = next;
        }
    }
    game
}

fn notes_of(digits: &Value) -> u16 {
    digits
        .items()
        .iter()
        .map(|digit| NOTE_BITS[byte_count(digit)])
        .sum()
}

fn assert_played(table: &str) {
    for case in cases().get(table).items() {
        let name = case.get("name").text();
        let expected = case.get("expected");
        let start = start_game(case.get("start").text());
        let mut digits = start.digits;
        let mut notes = start.notes;
        for cell in expected.get("cells").items() {
            let index = byte_count(cell.get("cell"));
            digits[index] = small(cell.get("digit"));
            notes[index] = notes_of(cell.get("notes"));
        }

        let game = played(case);
        assert_eq!(game.givens, start.givens, "givens: {name}");
        assert_eq!(game.digits, digits, "digits: {name}");
        assert_eq!(game.notes, notes, "notes: {name}");
        assert_eq!(
            game.elapsed_ms.to_string(),
            expected.get("elapsedMs").number().to_string(),
            "elapsed: {name}"
        );
        assert_eq!(
            phase(&game).name(),
            expected.get("phase").text(),
            "phase: {name}"
        );
    }
}

#[test]
fn digits() {
    assert_played("digits");
}

#[test]
fn notes() {
    assert_played("notes");
}

#[test]
fn erasures() {
    assert_played("erasures");
}

#[test]
fn undone_changes() {
    assert_played("undone");
}

#[test]
fn boards_with_repeats() {
    assert_played("repeats");
}

#[test]
fn solves() {
    assert_played("solves");
}

#[test]
fn clocks() {
    assert_played("clocks");
}

#[test]
fn repeated_digits() {
    for case in cases().get("repeats").items() {
        let repeated: Vec<u8> = case
            .get("expected")
            .get("repeated")
            .items()
            .iter()
            .map(small)
            .collect();
        assert_eq!(
            repeated_cells(&played(case)),
            repeated,
            "case: {}",
            case.get("name").text()
        );
    }
}

#[test]
fn a_solved_game_has_no_repeats() {
    for case in cases().get("solves").items() {
        let game = played(case);
        if phase(&game).name() == "solved" {
            assert_eq!(repeated_cells(&game), [], "{}", case.get("name").text());
        }
    }
}

#[test]
fn a_new_game_is_the_stored_game_nothing_was_entered_in() {
    for puzzle in SWEPT_PUZZLES.iter() {
        assert_eq!(
            read_stored(&untouched(&puzzle.givens)),
            Ok(new_game(&puzzle.givens)),
            "{}",
            name_of(puzzle)
        );
    }
}

#[test]
fn a_new_game_of_givens_with_a_repeat_is_refused() {
    let mut givens = start_game("fresh").givens;
    givens[0] = givens[1];
    assert_fails(|| new_game(&givens));
}

#[test]
fn the_bounds_of_a_game() {
    let cases = cases();
    assert_eq!(
        HISTORY_COUNT_MAX,
        byte_count(cases.get("historyCountMax")),
        "changes"
    );
    assert_eq!(
        TICK_MS_MAX.to_string(),
        cases.get("tickMsMax").number().to_string(),
        "a tick"
    );
    assert_eq!(
        ELAPSED_MS_MAX.to_string(),
        cases.get("elapsedMsMax").number().to_string(),
        "a game"
    );
}

/// A running game that had one note entered over and over, `count` times.
fn toggled(count: usize) -> Game {
    let mut game = resume(&start_game("fresh"), 0.0).unwrap();
    for _ in 0..count {
        let entry = Entry {
            cell: 0,
            digit: 1,
            now_ms: 0.0,
        };
        game = toggle_note(&game, entry).unwrap();
    }
    game
}

#[test]
fn a_history_at_its_bound_drops_its_oldest_change() {
    let full = toggled(HISTORY_COUNT_MAX);
    let past = toggled(HISTORY_COUNT_MAX + 1);
    assert_eq!(past.history.len(), HISTORY_COUNT_MAX);
    assert_eq!(past.history[..HISTORY_COUNT_MAX - 1], full.history[1..]);
}

#[test]
fn undoing_every_change_leads_back_to_the_start() {
    let mut game = toggled(HISTORY_COUNT_MAX);
    for _ in 0..HISTORY_COUNT_MAX {
        game = undo(&game, 0.0).unwrap();
    }
    assert_eq!(game, resume(&start_game("fresh"), 0.0).unwrap());
}

/// `game` as its caller stores it.
fn stored(game: &Game) -> StoredGame {
    StoredGame {
        givens: doubles(&game.givens),
        digits: doubles(&game.digits),
        notes: game.notes.iter().copied().map(f64::from).collect(),
        history: game
            .history
            .iter()
            .flat_map(|change| {
                [
                    f64::from(change.cell),
                    f64::from(change.digit),
                    f64::from(change.notes),
                ]
            })
            .collect(),
        elapsed_ms: game.elapsed_ms,
    }
}

#[test]
fn a_stored_game_reads_back_as_the_game_it_was_with_its_clock_stopped() {
    for table in ["digits", "notes", "erasures", "undone", "solves", "clocks"] {
        for case in cases().get(table).items() {
            let game = played(case);
            let stopped = Game {
                ticked_at_ms: None,
                ..game.clone()
            };
            assert_eq!(
                read_stored(&stored(&game)),
                Ok(stopped),
                "case: {}",
                case.get("name").text()
            );
        }
    }
}

#[test]
fn a_stored_game_with_a_full_history_reads_back() {
    let game = toggled(HISTORY_COUNT_MAX);
    let read = read_stored(&stored(&game)).unwrap();
    assert_eq!(read.history, game.history);
}

#[test]
fn an_undo_that_a_stored_history_solves_the_puzzle_with_stops_the_clock() {
    let start = stored_start("oneCellLeft");
    let solving = StoredGame {
        history: vec![0.0, 1.0, 0.0],
        ..start
    };
    let running = resume(&read_stored(&solving).unwrap(), 0.0).unwrap();
    let solved = undo(&running, 100.0).unwrap();
    assert_eq!(phase(&solved).name(), "solved");
}

fn edited(edit: &Value, stored: &mut StoredGame) {
    let field = edit.get("field").text();
    if field == "elapsedMs" {
        stored.elapsed_ms = edit.get("value").number();
        return;
    }
    let column = match field {
        "givens" => &mut stored.givens,
        "digits" => &mut stored.digits,
        "notes" => &mut stored.notes,
        "history" => &mut stored.history,
        unknown => panic!("no field is named {unknown}"),
    };
    if let Some(length) = edit.member("length") {
        column.resize(byte_count(length), 0.0);
    } else if let Some(change) = edit.member("change") {
        *column = change.numbers().repeat(byte_count(edit.get("times")));
    } else {
        column[byte_count(edit.get("index"))] = edit.get("value").number();
    }
}

#[test]
fn refused_stored_games() {
    for case in cases().get("storedRefusals").items() {
        let mut stored = stored_start("fresh");
        for edit in case.get("edits").items() {
            edited(edit, &mut stored);
        }
        assert_eq!(
            read_stored(&stored).map_err(StoredRefusal::name),
            Err(case.get("refusal").text()),
            "case: {}",
            case.get("name").text()
        );
    }
}

#[test]
fn stored_givens_are_read_back_only_with_one_solution() {
    for case in cases().get("storedBoards").items() {
        let givens = givens_of(case);
        let expected = match case.get("refusal") {
            Value::Null => None,
            refusal => Some(refusal.text()),
        };
        assert_eq!(
            read_stored(&untouched(&givens))
                .err()
                .map(StoredRefusal::name),
            expected,
            "case: {}",
            case.get("name").text()
        );
    }
}

/// `givens` with its first given taken away.
fn sparser(givens: &Givens) -> Givens {
    let first = givens.iter().position(|digit| *digit != EMPTY).unwrap();
    let mut sparser = *givens;
    sparser[first] = EMPTY;
    sparser
}

#[test]
fn givens_with_one_given_fewer_are_read_back_only_with_one_solution() {
    for puzzle in SWEPT_PUZZLES.iter() {
        let givens = sparser(&puzzle.givens);
        assert_eq!(
            read_stored(&untouched(&givens)).is_ok(),
            solution_count(&givens) == 1,
            "{}",
            name_of(puzzle)
        );
    }
}

#[test]
fn one_digit_alone_can_be_added_to_the_givens() {
    for puzzle in SWEPT_PUZZLES.iter() {
        let mut givens = puzzle.givens;
        let first = givens.iter().position(|digit| *digit == EMPTY).unwrap();
        let mut admitted = Vec::new();
        for digit in 1..=9 {
            givens[first] = digit;
            if read_stored(&untouched(&givens)).is_ok() {
                admitted.push(digit);
            }
        }
        assert_eq!(admitted.len(), 1, "{}: {admitted:?}", name_of(puzzle));
    }
}

#[test]
fn a_change_takes_the_numbers_of_its_fields() {
    let game = toggled(1);
    assert_eq!(stored(&game).history.len(), CHANGE_NUMBER_COUNT);
}

#[test]
fn a_column_of_the_board_keeps_its_numbers() {
    let givens = start_game("fresh").givens;
    assert_eq!(board_column(givens.to_vec(), "givens"), givens);
}

#[test]
fn a_column_one_cell_short_of_the_board_is_refused() {
    assert_eq!(
        failure_of(|| board_column(vec![0; CELL_COUNT - 1], "givens")).message(),
        "sudoku play: the givens hold a number for each of 81 cells: 80"
    );
}

#[test]
fn refused_calls() {
    for case in cases().get("failures").items() {
        let game = played(case);
        let failing = case.get("failing");
        assert_eq!(
            failure_of(|| stepped(&game, failing)).message(),
            case.get("failure").text(),
            "case: {}",
            case.get("name").text()
        );
    }
}

#[test]
fn a_game_whose_digits_differ_from_a_given_is_refused() {
    let mut game = start_game("fresh");
    game.digits[1] = EMPTY;
    assert_fails(|| resume(&game, 0.0));
}

#[test]
fn a_solved_game_with_a_running_clock_is_refused() {
    let mut game = start_game("oneCellLeft");
    game.digits[0] = 1;
    game.ticked_at_ms = Some(0.0);
    assert_fails(|| tick(&game, 0.0));
}

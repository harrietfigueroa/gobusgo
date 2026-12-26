// Checks the daily Sudoku puzzles: a few of them against puzzles the shared
// fixture writes out in full, and every puzzle of a run of dates against two
// solvers of this module's own, which share nothing with the core: a search
// that counts a puzzle's solutions, and a solver that knows singles alone. It
// also covers the outcomes of an attempt and the input the core refuses.

use std::collections::BTreeSet;
use std::sync::LazyLock;

use gobusgo_core::games::sudoku_puzzle::{
    ATTEMPT_COUNT_MAX, Attempt, CELL_COUNT, EMPTY, Givens, Level, PUZZLE_VERSION, Puzzle, SIDE,
    Search, Technique, attempt_puzzle, level_named, start_search,
};

use crate::byte_count;
use crate::failure_of;
use crate::fixture;
use crate::json::Value;

const BOX_SIDE: usize = 3;
const DIGITS: [u8; SIDE] = [1, 2, 3, 4, 5, 6, 7, 8, 9];
// A second solution refutes a puzzle, so the search looks no further.
const SOLUTION_COUNT_MAX: usize = 2;
const LEVELS: [Level; 3] = [Level::Easy, Level::Medium, Level::Hard];
// The dates swept are these days of each month of 2027.
const SWEPT_DAYS: [&str; 3] = ["01", "14", "28"];
const MONTH_COUNT: usize = 12;

pub static SWEPT_PUZZLES: LazyLock<Vec<Puzzle>> = LazyLock::new(|| {
    let mut puzzles = Vec::new();
    for level in LEVELS {
        for date in swept_dates() {
            puzzles.push(puzzle_of(&date, level));
        }
    }
    puzzles
});

fn cases() -> Value {
    fixture(include_str!(
        "../../../../test/fixtures/games/sudoku_puzzles.json"
    ))
}

fn swept_dates() -> Vec<String> {
    let mut dates = Vec::new();
    for month in 1..=MONTH_COUNT {
        for day in SWEPT_DAYS {
            dates.push(format!("2027-{month:02}-{day}"));
        }
    }
    dates
}

/// The outcomes of every attempt from `search` on, the last one a puzzle or
/// the end of the attempts.
fn attempts_from(search: Search) -> Vec<Attempt> {
    let mut outcomes = Vec::new();
    let mut next = search;
    for _ in 0..ATTEMPT_COUNT_MAX {
        let outcome = attempt_puzzle(&next);
        outcomes.push(outcome.clone());
        let Attempt::Missed(following) = outcome else {
            return outcomes;
        };
        next = following;
    }
    panic!("the attempts went past their bound");
}

fn puzzle_of(date: &str, level: Level) -> Puzzle {
    let outcomes = attempts_from(start_search(date, level));
    let Some(Attempt::Found(puzzle)) = outcomes.last() else {
        panic!("{date} {level:?} has no puzzle");
    };
    puzzle.clone()
}

pub fn name_of(puzzle: &Puzzle) -> String {
    format!("{} {:?}", puzzle.date, puzzle.level)
}

fn digits_text(givens: &Givens) -> String {
    givens.iter().map(u8::to_string).collect()
}

fn texts(value: &Value) -> Vec<&str> {
    value.items().iter().map(Value::text).collect()
}

const fn row_of(cell: usize) -> usize {
    cell / SIDE
}

const fn column_of(cell: usize) -> usize {
    cell % SIDE
}

const fn box_of(cell: usize) -> (usize, usize) {
    (row_of(cell) / BOX_SIDE, column_of(cell) / BOX_SIDE)
}

/// Whether two cells share a row, a column, or a box.
fn sees(cell: usize, other: usize) -> bool {
    row_of(cell) == row_of(other)
        || column_of(cell) == column_of(other)
        || box_of(cell) == box_of(other)
}

/// An empty cell, and the digits that no cell it sees holds.
struct Gap {
    cell: usize,
    left: Vec<u8>,
}

fn gaps(grid: &Givens) -> Vec<Gap> {
    (0..CELL_COUNT)
        .filter(|cell| grid[*cell] == EMPTY)
        .map(|cell| Gap {
            cell,
            left: digits_left(grid, cell),
        })
        .collect()
}

fn digits_left(grid: &Givens, cell: usize) -> Vec<u8> {
    let mut is_taken = [false; SIDE + 1];
    for (other, digit) in grid.iter().enumerate() {
        if *digit != EMPTY && sees(cell, other) {
            is_taken[usize::from(*digit)] = true;
        }
    }
    DIGITS
        .into_iter()
        .filter(|digit| !is_taken[usize::from(*digit)])
        .collect()
}

/// How many ways `grid` can be filled, up to `SOLUTION_COUNT_MAX`, by trying
/// every digit of the empty cell with the fewest left. The search ends because
/// each grid put on the list has one more cell filled than the one taken off.
pub fn solution_count(grid: &Givens) -> usize {
    let mut untried = vec![*grid];
    let mut solutions = BTreeSet::new();
    while let Some(tried) = untried.pop() {
        let fewest = gaps(&tried).into_iter().min_by_key(|gap| gap.left.len());
        if let Some(Gap { cell, left }) = fewest {
            for digit in left {
                let mut filled = tried;
                filled[cell] = digit;
                untried.push(filled);
            }
        } else {
            solutions.insert(tried);
        }
        if solutions.len() == SOLUTION_COUNT_MAX {
            break;
        }
    }
    solutions.len()
}

/// Whether `cell` is the only one of its row, its column, or its box among
/// `gaps` that can hold `digit`.
fn is_only_place(gaps: &[Gap], cell: usize, digit: u8) -> bool {
    let others: Vec<usize> = gaps
        .iter()
        .filter(|gap| gap.cell != cell && gap.left.contains(&digit))
        .map(|gap| gap.cell)
        .collect();
    let is_only_in_row = others.iter().all(|other| row_of(*other) != row_of(cell));
    let is_only_in_column = others
        .iter()
        .all(|other| column_of(*other) != column_of(cell));
    let is_only_in_box = others.iter().all(|other| box_of(*other) != box_of(cell));
    is_only_in_row || is_only_in_column || is_only_in_box
}

fn next_single(grid: &Givens) -> Option<(usize, u8)> {
    let gaps = gaps(grid);
    for gap in &gaps {
        for digit in &gap.left {
            if gap.left.len() == 1 || is_only_place(&gaps, gap.cell, *digit) {
                return Some((gap.cell, *digit));
            }
        }
    }
    None
}

fn is_solved_by_singles(givens: &Givens) -> bool {
    let mut grid = *givens;
    for _ in 0..CELL_COUNT {
        let Some((cell, digit)) = next_single(&grid) else {
            break;
        };
        grid[cell] = digit;
    }
    !grid.contains(&EMPTY)
}

// The count of solutions decides the sweep, so it is shown a grid with more
// than one solution and one with none.
#[test]
fn an_empty_grid_has_more_than_one_solution() {
    assert_eq!(solution_count(&[EMPTY; CELL_COUNT]), SOLUTION_COUNT_MAX);
}

#[test]
fn a_grid_whose_first_row_has_no_place_for_a_nine_has_no_solution() {
    let mut grid = [EMPTY; CELL_COUNT];
    grid[..8].copy_from_slice(&[1, 2, 3, 4, 5, 6, 7, 8]);
    grid[17] = 9;
    assert_eq!(solution_count(&grid), 0);
}

#[test]
fn the_version_of_the_written_out_puzzles() {
    let version: usize = PUZZLE_VERSION.try_into().unwrap();
    assert_eq!(version, byte_count(cases().get("version")));
}

#[test]
fn the_bound_on_attempts() {
    let bound: usize = ATTEMPT_COUNT_MAX.try_into().unwrap();
    assert_eq!(bound, byte_count(cases().get("attemptCountMax")));
}

#[test]
fn written_out_puzzles() {
    for case in cases().get("puzzles").items() {
        let expected = Puzzle {
            date: case.get("date").text().to_owned(),
            level: level_named(case.get("level").text()),
            givens: givens_of(case),
            technique: technique_named(case.get("technique").text()),
        };
        let puzzle = puzzle_of(&expected.date, expected.level);
        let name = name_of(&expected);
        assert_eq!(
            digits_text(&puzzle.givens),
            digits_text(&expected.givens),
            "givens: {name}"
        );
        assert_eq!(puzzle, expected, "puzzle: {name}");
    }
}

/// The givens a case writes as nine rows of nine digits.
pub fn givens_of(case: &Value) -> Givens {
    board_of(case.get("givens"))
}

/// The board `rows` writes as nine rows of nine digits.
pub fn board_of(rows: &Value) -> Givens {
    let text = texts(rows).concat();
    let digits: Vec<u8> = text
        .chars()
        .map(|digit| digit.to_string().parse().unwrap())
        .collect();
    digits.try_into().unwrap()
}

fn technique_named(name: &str) -> Technique {
    [Technique::Single, Technique::Pair, Technique::Triple]
        .into_iter()
        .find(|technique| technique.name() == name)
        .unwrap()
}

#[test]
fn the_attempts_of_written_out_puzzles() {
    for case in cases().get("puzzles").items() {
        let date = case.get("date").text();
        let level = level_named(case.get("level").text());
        assert_eq!(
            attempts_from(start_search(date, level)).len(),
            byte_count(case.get("attempts")),
            "{date} {level:?}"
        );
    }
}

#[test]
fn swept_puzzles_keep_their_levels_clue_counts() {
    let cases = cases();
    for case in cases.get("levels").items() {
        let level = level_named(case.get("level").text());
        let least = byte_count(case.get("clueCountMin"));
        let most = byte_count(case.get("clueCountMax"));
        for puzzle in SWEPT_PUZZLES.iter().filter(|puzzle| puzzle.level == level) {
            let clues = puzzle.givens.iter().filter(|digit| **digit != EMPTY);
            let clue_count = clues.count();
            assert!(
                (least..=most).contains(&clue_count),
                "{}: {clue_count} clues",
                name_of(puzzle)
            );
        }
    }
}

#[test]
fn swept_puzzles_keep_their_levels_techniques() {
    let cases = cases();
    for case in cases.get("levels").items() {
        let level = level_named(case.get("level").text());
        let techniques = texts(case.get("techniques"));
        for puzzle in SWEPT_PUZZLES.iter().filter(|puzzle| puzzle.level == level) {
            let technique = puzzle.technique.name();
            assert!(
                techniques.contains(&technique),
                "{}: {technique}",
                name_of(puzzle)
            );
        }
    }
}

#[test]
fn swept_puzzles_have_one_solution() {
    for puzzle in SWEPT_PUZZLES.iter() {
        assert_eq!(solution_count(&puzzle.givens), 1, "{}", name_of(puzzle));
    }
}

#[test]
fn swept_puzzles_are_solved_by_singles_alone_only_where_they_say_so() {
    for puzzle in SWEPT_PUZZLES.iter() {
        assert_eq!(
            is_solved_by_singles(&puzzle.givens),
            puzzle.technique == Technique::Single,
            "{}",
            name_of(puzzle)
        );
    }
}

#[test]
fn every_swept_date_and_level_has_a_puzzle_of_its_own() {
    let grids: BTreeSet<Givens> = SWEPT_PUZZLES.iter().map(|puzzle| puzzle.givens).collect();
    assert_eq!(grids.len(), SWEPT_PUZZLES.len());
}

/// The search for the hard puzzle of 2026-12-28, whose first attempt misses.
fn missing_search() -> Search {
    start_search("2026-12-28", Level::Hard)
}

#[test]
fn the_same_date_and_level_give_the_same_attempts() {
    assert_eq!(
        attempts_from(missing_search()),
        attempts_from(missing_search())
    );
}

#[test]
fn a_missed_attempt_hands_on_the_search_with_itself_counted() {
    let search = missing_search();
    let Attempt::Missed(next) = attempt_puzzle(&search) else {
        panic!("the first attempt does not miss");
    };
    let counted = Search {
        attempt_count: 1,
        random_state: next.random_state,
        ..search
    };
    assert_eq!(next, counted);
}

#[test]
fn a_miss_on_the_last_attempt_ends_the_search() {
    let last = Search {
        attempt_count: ATTEMPT_COUNT_MAX - 1,
        ..missing_search()
    };
    assert_eq!(attempt_puzzle(&last), Attempt::Exhausted);
}

#[test]
fn a_puzzle_found_on_the_last_attempt_is_kept() {
    let last = Search {
        attempt_count: ATTEMPT_COUNT_MAX - 1,
        ..start_search("2026-12-25", Level::Easy)
    };
    assert_eq!(
        attempt_puzzle(&last),
        Attempt::Found(puzzle_of("2026-12-25", Level::Easy))
    );
}

#[test]
fn a_search_past_its_last_attempt_is_refused() {
    let spent = Search {
        attempt_count: ATTEMPT_COUNT_MAX,
        ..missing_search()
    };
    assert_eq!(
        failure_of(|| attempt_puzzle(&spent)).message(),
        "sudoku puzzle: 60 attempts are already made"
    );
}

#[test]
fn a_search_of_a_malformed_date_is_refused() {
    let malformed = Search {
        date: "today".to_owned(),
        ..missing_search()
    };
    assert_eq!(
        failure_of(|| attempt_puzzle(&malformed)).message(),
        "sudoku puzzle: the date today is not written YYYY-MM-DD"
    );
}

#[test]
fn calendar_dates_start_a_search() {
    for case in cases().get("calendarDates").items() {
        let date = case.get("date").text();
        let search = start_search(date, Level::Easy);
        assert_eq!(search.date, date, "case: {}", case.get("name").text());
    }
}

#[test]
fn refused_dates() {
    for case in cases().get("refusedDates").items() {
        let date = case.get("date").text();
        assert_eq!(
            failure_of(|| start_search(date, Level::Easy)).message(),
            case.get("failure").text(),
            "case: {}",
            case.get("name").text()
        );
    }
}

#[test]
fn level_names_read_back() {
    for level in LEVELS {
        assert_eq!(level_named(level.name()), level);
    }
}

#[test]
fn refused_levels() {
    for case in cases().get("refusedLevels").items() {
        let name = case.get("level").text();
        assert_eq!(
            failure_of(|| level_named(name)).message(),
            case.get("failure").text(),
            "case: {}",
            case.get("name").text()
        );
    }
}

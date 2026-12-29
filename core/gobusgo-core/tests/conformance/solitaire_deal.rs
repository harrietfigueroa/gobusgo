// Checks the deals of Solitaire. The shared fixture writes out the decks of a few
// seeds, computed by a generator and a shuffle written apart from the core, and
// pins the outcome of single attempts with the states their searches visited,
// which every platform must repeat. Every deal of a run of seeds that an attempt
// proves is won again here by the rules alone, and a deal an attempt gives up on
// is shown lost by playing every legal move from it.

use std::collections::BTreeSet;
use std::sync::LazyLock;
use std::thread;

use gobusgo_core::games::solitaire::{Deal, MOVE_COUNT_MAX, Table};
use gobusgo_core::games::solitaire_deal::{
    ATTEMPT_COUNT_MAX, Attempt, AttemptKind, DEPTH_MAX, Miss, ProvedDeal, STATE_COUNT_MAX,
    attempt_deal, deal_of,
};

use crate::byte_count;
use crate::fixture;
use crate::json::Value;
use crate::solitaire::{cards_of, every_move, numbered_deal};

/// How many threads share the seeds of the sweep.
const THREAD_COUNT: usize = 8;
/// The most tables the moves of a lost deal reach before the test gives up.
const REACHED_COUNT_MAX: usize = 1_000;

/// The attempt of each seed from 0 up to the fixture's count.
static SWEPT_ATTEMPTS: LazyLock<Vec<Attempt>> = LazyLock::new(|| {
    let seed_count: u32 = whole(cases().get("sweep").get("seedCount"));
    let seeds: Vec<u32> = (0..seed_count).collect();
    let share = seeds.len().div_ceil(THREAD_COUNT);
    thread::scope(|scope| {
        let mut runs = Vec::new();
        for chunk in seeds.chunks(share) {
            runs.push(scope.spawn(|| chunk.iter().copied().map(attempt_deal).collect::<Vec<_>>()));
        }
        let mut attempts = Vec::new();
        for run in runs {
            attempts.extend(run.join().unwrap());
        }
        attempts
    })
});

fn cases() -> Value {
    fixture(include_str!(
        "../../../../test/fixtures/games/solitaire_deals.json"
    ))
}

fn whole(value: &Value) -> u32 {
    byte_count(value).try_into().unwrap()
}

fn seed_of(case: &Value) -> u32 {
    whole(case.get("seed"))
}

fn proved_of(attempt: &Attempt) -> &ProvedDeal {
    let Attempt::Proved(proved) = attempt else {
        panic!("the attempt proved no deal: {attempt:?}");
    };
    proved
}

fn swept_proofs() -> Vec<(u32, &'static ProvedDeal)> {
    (0..)
        .zip(SWEPT_ATTEMPTS.iter())
        .filter(|(_, attempt)| matches!(attempt, Attempt::Proved(_)))
        .map(|(seed, attempt)| (seed, proved_of(attempt)))
        .collect()
}

#[test]
fn the_bounds_of_a_search() {
    let cases = cases();
    assert_eq!(ATTEMPT_COUNT_MAX, whole(cases.get("attemptCountMax")));
    assert_eq!(STATE_COUNT_MAX, whole(cases.get("stateCountMax")));
    assert_eq!(DEPTH_MAX, byte_count(cases.get("depthMax")));
}

#[test]
fn the_decks_of_written_out_seeds() {
    for case in cases().get("decks").items() {
        let seed = seed_of(case);
        assert_eq!(
            deal_of(seed).to_vec(),
            cards_of(case.get("deck").text()),
            "seed {seed}"
        );
    }
}

#[test]
fn every_swept_deck_holds_each_card_once() {
    for seed in (0..).take(SWEPT_ATTEMPTS.len()) {
        let mut cards = deal_of(seed);
        cards.sort_unstable();
        assert_eq!(cards, numbered_deal(), "seed {seed}");
    }
}

#[test]
fn every_swept_seed_has_a_deck_of_its_own() {
    let seed_count = SWEPT_ATTEMPTS.len();
    let decks: BTreeSet<Deal> = (0..).take(seed_count).map(deal_of).collect();
    assert_eq!(decks.len(), seed_count);
}

#[test]
fn the_attempts_that_prove_a_deal() {
    for case in cases().get("proved").items() {
        let seed = seed_of(case);
        println!("case: {} (seed {seed})", case.get("name").text());
        let attempt = attempt_deal(seed);
        let proved = proved_of(&attempt);
        assert_eq!(attempt.kind(), AttemptKind::Proved);
        assert_eq!(
            proved.deal.to_vec(),
            cards_of(case.get("deck").text()),
            "the deal of the seed"
        );
        assert_eq!(proved.state_count, whole(case.get("states")), "states");
        assert_eq!(
            proved.solution.len(),
            byte_count(case.get("moves")),
            "moves"
        );
    }
}

#[test]
fn the_attempts_that_prove_none() {
    for case in cases().get("missed").items() {
        let seed = seed_of(case);
        println!("case: {} (seed {seed})", case.get("name").text());
        let missed = Attempt::Missed(Miss {
            next_seed: whole(case.get("nextSeed")),
            state_count: whole(case.get("states")),
        });
        assert_eq!(attempt_deal(seed), missed);
        assert_eq!(missed.kind(), AttemptKind::Missed);
    }
}

#[test]
fn the_names_of_the_kinds_of_an_attempt() {
    assert_eq!(
        AttemptKind::ALL.map(AttemptKind::name),
        ["proved", "missed"]
    );
}

/// Every table that legal moves reach from `deal`.
fn reached_tables(deal: &Deal) -> Vec<Table> {
    let moves = every_move();
    let mut tables = vec![Table::dealt(deal)];
    let mut index = 0;
    while let Some(table) = tables.get(index).copied() {
        for made in &moves {
            if let Ok(next) = table.played(*made) {
                if !tables.contains(&next) {
                    tables.push(next);
                }
            }
        }
        assert!(tables.len() <= REACHED_COUNT_MAX, "too many tables to try");
        index = index.checked_add(1).unwrap();
    }
    tables
}

#[test]
fn a_lost_deal_is_answered_with_the_next_seed() {
    let seed = seed_of(cases().get("lost"));
    let tables = reached_tables(&deal_of(seed));
    println!("the moves reach {} tables", tables.len());
    assert!(!tables.iter().any(Table::is_won), "the deal can be won");
    assert!(matches!(attempt_deal(seed), Attempt::Missed(_)));
}

#[test]
fn every_swept_solution_wins_its_deal_by_the_rules() {
    for (seed, proved) in swept_proofs() {
        let mut table = Table::dealt(&deal_of(seed));
        for (index, made) in proved.solution.iter().enumerate() {
            assert!(!table.is_won(), "seed {seed}: won before move {index}");
            table = match table.played(*made) {
                Ok(next) => next,
                Err(refusal) => panic!("seed {seed}, move {index}, {made:?}: {refusal:?}"),
            };
        }
        assert!(table.is_won(), "seed {seed}: the moves do not win");
    }
}

#[test]
fn every_swept_solution_fits_a_games_history() {
    for (seed, proved) in swept_proofs() {
        let move_count = proved.solution.len();
        assert!(move_count <= MOVE_COUNT_MAX, "seed {seed}: {move_count}");
    }
}

#[test]
fn every_swept_search_stays_within_its_bound_on_states() {
    for (seed, attempt) in SWEPT_ATTEMPTS.iter().enumerate() {
        let (Attempt::Proved(ProvedDeal { state_count, .. })
        | Attempt::Missed(Miss { state_count, .. })) = attempt;
        assert!(
            *state_count <= STATE_COUNT_MAX,
            "seed {seed}: {state_count}"
        );
    }
}

#[test]
fn the_count_of_swept_seeds_an_attempt_proves() {
    let proved_count = byte_count(cases().get("sweep").get("proved"));
    assert_eq!(swept_proofs().len(), proved_count);
}

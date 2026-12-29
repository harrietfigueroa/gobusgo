// Checks the rules of Blackjack through its public functions alone. Each hand of
// the shared fixture is a stored one, read back up to its last action, and its
// table is compared with the one the fixture writes out. A card is written as its
// rank and suit, and a hand's cards are in the order they leave the shoe: the
// rider's first, the dealer's face up, the rider's second, the dealer's face
// down, then each card drawn. The cards of the shoe past those a case writes are
// `undrawn`, and no case draws one. Random runs, played by this suite's own
// player, check after every action what no single case can: that a run reads back
// as it is, that no chip appears or is lost, and that a table tells nothing of
// the hidden card or the shoe. A search of the longest hands works out the bounds.

use std::collections::BTreeSet;

use gobusgo_core::games::blackjack::{
    ACTION_COUNT_MAX, Action, BETS, CHIPS_FIRST, CHIPS_MAX, DEALER_CARD_COUNT_MAX, HAND_COUNT_MAX,
    HandRecord, HandResult, Phase, PlayRefusal, RIDER_CARD_COUNT_MAX, ResultKind, Run, RunRecord,
    SHOE_CARD_COUNT, StoredHand, StoredRefusal, StoredRun, Table, Wager, action_named, deal,
    new_run, play, read_stored, record_of, run_of, stored_of, table,
};

use crate::assert_fails;
use crate::byte_count;
use crate::failure_of;
use crate::fixture;
use crate::json::Value;
use crate::solitaire::cards_of;

const RANDOM_RUN_COUNT: u32 = 300;
/// The hidden card is tried as every other in one run of this many.
const UNSEEN_RUN_PERIOD: u32 = 10;
/// The deal of each hand and the most actions it takes.
const STEP_COUNT_MAX: usize = 20 * 34;
/// The most cards of one rank that six decks hold.
const ACE_COUNT_MAX: u8 = 24;
const KING_OF_DIAMONDS: u8 = 51;

fn cases() -> Value {
    fixture(include_str!(
        "../../../../test/fixtures/games/blackjack.json"
    ))
}

fn small(value: &Value) -> u16 {
    byte_count(value).try_into().unwrap()
}

fn actions_of(text: &str) -> Vec<Action> {
    text.split_whitespace().map(action_named).collect()
}

/// A whole shoe that begins with the cards of `text`.
fn shoe_of(text: &str) -> Vec<u8> {
    let mut shoe = cards_of(text);
    shoe.extend(cards_of(cases().get("undrawn").text()));
    shoe.truncate(SHOE_CARD_COUNT);
    shoe
}

/// The record a case writes out, or a new run's where it names no cards.
fn record(case: &Value) -> RunRecord {
    let Some(cards) = case.member("cards") else {
        return record_of(&new_run());
    };
    RunRecord {
        hand_number: small(case.get("hand")),
        chips: small(case.get("chips")),
        hand: Some(HandRecord {
            bet: small(case.get("bet")),
            shoe: shoe_of(cards.text()),
            actions: actions_of(case.get("actions").text())
                .into_iter()
                .map(Action::code)
                .collect(),
        }),
    }
}

fn read(record: &RunRecord) -> Result<Run, StoredRefusal> {
    read_stored(&stored_of(record))
}

fn run_at(case: &Value) -> Run {
    let read = read(&record(case));
    let Ok(run) = read else {
        panic!("{}: {read:?}", case.get("name").text());
    };
    run
}

fn assert_table(table: &Table, expected: &Value, name: &str) {
    assert_eq!(
        table.phase.name(),
        expected.get("phase").text(),
        "phase: {name}"
    );
    assert_eq!(
        table.hand_number,
        small(expected.get("hand")),
        "hand: {name}"
    );
    assert_eq!(table.chips, small(expected.get("chips")), "chips: {name}");
    let rider = expected.get("rider").items();
    assert_eq!(table.rider_hands.len(), rider.len(), "hands: {name}");
    for (hand, expected) in table.rider_hands.iter().zip(rider) {
        assert_eq!(
            hand.cards,
            cards_of(expected.get("cards").text()),
            "cards: {name}"
        );
        assert_eq!(
            hand.total,
            byte_count(expected.get("total")).try_into().unwrap(),
            "total: {name}"
        );
        assert_eq!(hand.bet, small(expected.get("bet")), "bet: {name}");
        assert_eq!(
            hand.result.map(|result| result.kind.name()),
            expected.member("result").map(Value::text),
            "result: {name}"
        );
        assert_eq!(
            hand.result.map(|result| f64::from(result.net_chips)),
            expected.member("net").map(Value::number),
            "net: {name}"
        );
    }
    assert_eq!(
        table.hand_in_play.map(usize::from),
        expected.member("inPlay").map(byte_count),
        "in play: {name}"
    );
    let dealer = expected.get("dealer");
    assert_eq!(
        table.dealer.face_up_cards,
        cards_of(dealer.get("cards").text()),
        "dealer: {name}"
    );
    assert_eq!(
        usize::from(table.dealer.total),
        byte_count(dealer.get("total")),
        "the dealer's total: {name}"
    );
    assert_eq!(
        Value::Bool(table.dealer.has_face_down_card),
        *dealer.get("hidden"),
        "hidden: {name}"
    );
    let bets: Vec<u16> = expected.get("bets").items().iter().map(small).collect();
    assert_eq!(table.bets, bets, "bets: {name}");
    assert_eq!(
        table.actions,
        actions_of(expected.get("actions").text()),
        "actions: {name}"
    );
}

#[test]
fn a_new_run_waits_for_its_first_bet() {
    assert_table(&table(&new_run()), cases().get("newRun"), "a new run");
}

#[test]
fn the_tables_of_written_out_hands() {
    for case in cases().get("hands").items() {
        let name = case.get("name").text();
        assert_table(&table(&run_at(case)), case.get("expected"), name);
    }
}

/// Reading a hand whole and playing it action by action come to the same run.
#[test]
fn a_hand_played_action_by_action_is_the_hand_read_whole() {
    for case in cases().get("hands").items() {
        let name = case.get("name").text();
        let whole = record(case);
        let hand = whole.hand.clone().unwrap();
        let undealt = RunRecord {
            hand: Some(HandRecord {
                actions: Vec::new(),
                ..hand
            }),
            ..whole
        };
        let mut run = read(&undealt).unwrap();
        for action in actions_of(case.get("actions").text()) {
            run = play(&run, action).unwrap();
        }
        assert_eq!(record_of(&run), whole, "case: {name}");
    }
}

#[test]
fn refused_actions() {
    for case in cases().get("refusals").items() {
        let run = run_at(case);
        let outcome = match case.get("act") {
            Value::Text(action) => play(&run, action_named(action)),
            bet => deal(
                &run,
                Wager {
                    bet: small(bet),
                    seed: 0,
                },
            ),
        };
        assert_eq!(
            outcome.map_err(PlayRefusal::name).err(),
            Some(case.get("refusal").text()),
            "case: {}",
            case.get("name").text()
        );
    }
}

#[test]
fn an_action_not_offered_is_refused_and_an_offered_one_is_not() {
    for case in cases().get("hands").items() {
        let run = run_at(case);
        for action in Action::ALL {
            assert_eq!(
                play(&run, action).is_ok(),
                table(&run).actions.contains(&action),
                "{action:?}: {}",
                case.get("name").text()
            );
        }
        for bet in BETS {
            assert_eq!(
                deal(&run, Wager { bet, seed: 0 }).is_ok(),
                table(&run).bets.contains(&bet),
                "{bet}: {}",
                case.get("name").text()
            );
        }
    }
}

#[test]
fn the_shoes_of_written_out_seeds() {
    for case in cases().get("shoes").items() {
        let seed = case.get("seed").number().to_string().parse().unwrap();
        let run = deal(&new_run(), Wager { bet: 50, seed }).unwrap();
        let expected = RunRecord {
            hand_number: 1,
            chips: 100,
            hand: Some(HandRecord {
                bet: 50,
                shoe: cards_of(case.get("cards").text()),
                actions: Vec::new(),
            }),
        };
        assert_eq!(record_of(&run), expected, "seed {seed}");
    }
}

#[test]
fn a_deal_after_a_hand_takes_its_chips_to_the_next() {
    let cases = cases();
    let won = run_at(&cases.get("hands").items()[0]);
    let dealt = record_of(&deal(&won, Wager { bet: 100, seed: 1 }).unwrap());
    let hand = dealt.hand.unwrap();
    assert_eq!(
        (dealt.hand_number, dealt.chips, hand.bet),
        (2, 110, 100),
        "the hand, its chips, and its bet"
    );
    assert_eq!(hand.actions, [], "no action is made yet");
}

#[test]
fn the_constants() {
    let cases = cases();
    assert_eq!(HAND_COUNT_MAX, small(cases.get("handCountMax")), "hands");
    assert_eq!(CHIPS_FIRST, small(cases.get("chipsFirst")), "first chips");
    assert_eq!(CHIPS_MAX, small(cases.get("chipsMax")), "chips");
    let bets: Vec<u16> = cases.get("bets").items().iter().map(small).collect();
    assert_eq!(BETS.to_vec(), bets, "bets");
    for (count, field) in [
        (SHOE_CARD_COUNT, "shoeCardCount"),
        (RIDER_CARD_COUNT_MAX, "riderCardCountMax"),
        (DEALER_CARD_COUNT_MAX, "dealerCardCountMax"),
        (ACTION_COUNT_MAX, "actionCountMax"),
    ] {
        assert_eq!(count, byte_count(cases.get(field)), "{field}");
    }
}

/// Where a search of hands starts and ends: from `card_count` cards that total
/// `low`, each ace as 1, to `total_end`, or to any total of two cards or more
/// where `may_stop`.
struct Start {
    low: u8,
    card_count: usize,
    total_end: u8,
    may_stop: bool,
}

fn longest_hands(start: &Start) -> Vec<(u8, usize)> {
    // No rank but the ace runs out here, so the most cards found are at least as
    // many as six decks can deal.
    let mut seen = BTreeSet::new();
    let mut ended = BTreeSet::new();
    let mut open = vec![(start.low, 0_u8, start.card_count)];
    while let Some(hand) = open.pop() {
        if !seen.insert(hand) {
            continue;
        }
        let (low, ace_count, card_count) = hand;
        let is_soft = ace_count > 0 && low <= 11;
        let total = if is_soft { low.saturating_add(10) } else { low };
        let is_ended = total >= start.total_end;
        let is_whole = card_count >= 2;
        if is_whole && (is_ended || start.may_stop) {
            ended.insert((ace_count, card_count));
        }
        if !is_ended {
            let next_count = card_count.saturating_add(1);
            open.push((
                low.saturating_add(1),
                ace_count.saturating_add(1),
                next_count,
            ));
            open.extend((2..=10).map(|value| (low.saturating_add(value), ace_count, next_count)));
        }
    }
    ended.into_iter().collect()
}

/// Every pair of the two lists' hands that six decks have the aces for, as one.
fn together(first: &[(u8, usize)], second: &[(u8, usize)]) -> Vec<(u8, usize)> {
    let pairs = first.iter().flat_map(|(aces, cards)| {
        second.iter().map(move |(more_aces, more_cards)| {
            (
                aces.saturating_add(*more_aces),
                cards.saturating_add(*more_cards),
            )
        })
    });
    let held: BTreeSet<_> = pairs.filter(|(aces, _)| *aces <= ACE_COUNT_MAX).collect();
    held.into_iter().collect()
}

fn most_cards(hands: &[(u8, usize)]) -> usize {
    hands.iter().map(|(_, cards)| *cards).max().unwrap()
}

/// The rider's hands from two cards each, or from one card of each value a split
/// leaves. Split aces take one card, so they are left out.
fn rider_hands(low: u8, card_count: usize) -> Vec<(u8, usize)> {
    longest_hands(&Start {
        low,
        card_count,
        total_end: 21,
        may_stop: true,
    })
}

fn dealer_hands() -> Vec<(u8, usize)> {
    longest_hands(&Start {
        low: 0,
        card_count: 0,
        total_end: 17,
        may_stop: false,
    })
}

fn split_hands() -> Vec<Vec<(u8, usize)>> {
    (2..=10)
        .map(|value| {
            let hands = rider_hands(value, 1);
            together(&hands, &hands)
        })
        .collect()
}

#[test]
fn the_longest_hands_of_the_rider_and_the_dealer() {
    assert_eq!(most_cards(&rider_hands(0, 0)), RIDER_CARD_COUNT_MAX);
    assert_eq!(most_cards(&dealer_hands()), DEALER_CARD_COUNT_MAX);
}

#[test]
fn a_shoe_holds_the_cards_of_the_longest_hand() {
    let dealer = dealer_hands();
    let split = split_hands()
        .iter()
        .map(|hands| most_cards(&together(hands, &dealer)))
        .max();
    let whole = most_cards(&together(&rider_hands(0, 0), &dealer));
    assert_eq!(split, Some(SHOE_CARD_COUNT), "with a split");
    assert!(whole < SHOE_CARD_COUNT, "with no split: {whole}");
}

/// Two of the rider's cards are dealt, a split draws two, and each other one is
/// an action, as are the split itself and a stand on each hand.
#[test]
fn the_most_actions_of_a_hand() {
    let rider = split_hands()
        .iter()
        .map(|hands| most_cards(hands))
        .max()
        .unwrap();
    let undrawn_count = 4;
    let split_and_stand_count = 3;
    let drawn_count = rider.checked_sub(undrawn_count).unwrap();
    assert_eq!(
        drawn_count.checked_add(split_and_stand_count),
        Some(ACTION_COUNT_MAX)
    );
}

/// The most chips a run reaches, by a natural at 100, a double at 100, and then
/// two doubled hands at 100 each time, lie within the bound.
#[test]
fn the_most_chips_of_a_run() {
    let most: u16 = 100 + 150 + 200 + 18 * 400;
    let hands: u16 = 100 + 20 * 400;
    assert_eq!(hands, CHIPS_MAX);
    assert!(most <= CHIPS_MAX);
    let mut chips = CHIPS_FIRST;
    for _ in 0..HAND_COUNT_MAX {
        chips = chips_after(chips).last().copied().unwrap();
    }
    assert_eq!(chips, most);
}

/// Every count of chips a hand can leave of `chips`: after a natural, and after
/// one hand or two, each doubled or not, and each lost, pushed, or won, which
/// returns none, one, or two of its stakes.
fn chips_after(chips: u16) -> BTreeSet<u16> {
    let mut left = BTreeSet::new();
    for bet in BETS {
        if bet > chips {
            continue;
        }
        let natural_chips = bet.saturating_add(bet / 2);
        left.insert(chips.checked_add(natural_chips).unwrap());
        for (first, second) in [(1, 0), (2, 0), (1, 1), (1, 2), (2, 2)] {
            let first_stake = bet.saturating_mul(first);
            let second_stake = bet.saturating_mul(second);
            let staked = first_stake.saturating_add(second_stake);
            let Some(kept) = chips.checked_sub(staked) else {
                continue;
            };
            for first_returned in 0..=2 {
                for second_returned in 0..=2 {
                    let returned = first_stake
                        .saturating_mul(first_returned)
                        .saturating_add(second_stake.saturating_mul(second_returned));
                    left.insert(kept.checked_add(returned).unwrap());
                }
            }
        }
    }
    left
}

/// A stored hand of `chips` before hand `hand_number`, at the least bet.
fn stored_with(hand_number: u16, chips: u16) -> StoredRun {
    let case = cases();
    stored_of(&RunRecord {
        hand_number,
        chips,
        ..record(case.get("stored"))
    })
}

#[test]
fn the_chips_a_second_hand_begins_with() {
    let expected: Vec<u16> = cases()
        .get("chipsBeforeHand2")
        .items()
        .iter()
        .map(small)
        .collect();
    let read: Vec<u16> = (10..=600)
        .filter(|chips| read_stored(&stored_with(2, *chips)).is_ok())
        .collect();
    assert_eq!(read, expected);
}

/// Follows the chips of every run from hand to hand, and tries each count near the
/// most of the first hands and of the last, where the counts no run holds lie
/// closest together.
#[test]
fn the_chips_each_hand_begins_with() {
    let mut held = BTreeSet::from([CHIPS_FIRST]);
    for hand_number in 1..=HAND_COUNT_MAX {
        let most = *held.last().unwrap();
        let is_tried = hand_number <= 5 || hand_number == HAND_COUNT_MAX;
        let chips_first = most.saturating_sub(200).max(10);
        let chips_last = most.saturating_add(10);
        for chips in (chips_first..=chips_last).step_by(5).filter(|_| is_tried) {
            let read = read_stored(&stored_with(hand_number, chips));
            let expected = if held.contains(&chips) {
                Ok(())
            } else {
                Err(StoredRefusal::ImpossibleChips)
            };
            assert_eq!(
                read.map(|_| ()),
                expected,
                "hand {hand_number}, chips {chips}"
            );
        }
        held = held.into_iter().flat_map(chips_after).collect();
    }
}

#[test]
fn a_stored_run_reads_back_as_the_run_it_was() {
    for case in cases().get("hands").items() {
        let run = run_at(case);
        let name = case.get("name").text();
        assert_eq!(record_of(&run), record(case), "record: {name}");
        assert_eq!(run_of(&record_of(&run)), run, "held: {name}");
    }
    assert_eq!(read(&record_of(&new_run())), Ok(new_run()), "a new run");
}

fn edited(edit: &Value, stored: &mut StoredRun) {
    let field = edit.get("field").text();
    if field == "dealt" {
        stored.hand = None;
        return;
    }
    if field == "hand" {
        stored.hand_number = edit.get("value").number();
        return;
    }
    if field == "chips" {
        stored.chips = edit.get("value").number();
        return;
    }
    let hand = stored.hand.as_mut().unwrap();
    let column = match field {
        "bet" => {
            hand.bet = edit.get("value").number();
            return;
        }
        "shoe" => &mut hand.shoe,
        "actions" => &mut hand.actions,
        unknown => panic!("no field is named {unknown}"),
    };
    if let Some(length) = edit.member("length") {
        column.resize(byte_count(length), 0.0);
    } else {
        column[byte_count(edit.get("index"))] = edit.get("value").number();
    }
}

#[test]
fn refused_stored_runs() {
    let cases = cases();
    let whole = stored_of(&record(cases.get("stored")));
    assert!(read_stored(&whole).is_ok(), "the run before its edits");
    for case in cases.get("storedRefusals").items() {
        let mut stored = whole.clone();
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

/// Puts each of a few numbers in each place of a stored run. The answer is a run
/// or a refusal, and never a failure.
#[test]
fn a_stored_run_of_any_numbers_is_read_or_refused() {
    let numbers = [
        f64::NAN,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::MAX,
        f64::MIN_POSITIVE,
        -0.0,
        -1.0,
        0.0,
        1.0,
        3.0,
        51.0,
        255.0,
        256.0,
        65_535.0,
    ];
    let whole = stored_with(2, 100);
    for number in numbers {
        let hand = whole.hand.clone().unwrap();
        let columns = [vec![number; 43], vec![number; 5], vec![], hand.shoe.clone()];
        let mut runs = vec![
            StoredRun {
                hand_number: number,
                ..whole.clone()
            },
            StoredRun {
                chips: number,
                ..whole.clone()
            },
            StoredRun {
                hand: None,
                chips: number,
                hand_number: number,
            },
        ];
        for column in columns {
            for stored in [
                StoredHand {
                    bet: number,
                    ..hand.clone()
                },
                StoredHand {
                    shoe: column.clone(),
                    ..hand.clone()
                },
                StoredHand {
                    actions: column,
                    ..hand.clone()
                },
            ] {
                runs.push(StoredRun {
                    hand: Some(stored),
                    ..whole.clone()
                });
            }
        }
        for stored in runs {
            if let Ok(run) = read_stored(&stored) {
                assert_eq!(read(&record_of(&run)), Ok(run), "read twice");
            }
        }
    }
}

#[test]
fn a_record_of_no_run_is_refused() {
    let whole = record(cases().get("stored"));
    let hand = whole.hand.clone().unwrap();
    let failure = failure_of(|| {
        run_of(&RunRecord {
            chips: 105,
            ..whole.clone()
        })
    });
    assert_eq!(
        failure.message(),
        "blackjack: the record is no run's: impossibleChips"
    );
    assert_fails(|| {
        run_of(&RunRecord {
            hand: Some(HandRecord {
                shoe: hand.shoe[..42].to_vec(),
                ..hand.clone()
            }),
            ..whole.clone()
        })
    });
}

#[test]
fn refused_bets() {
    for case in cases().get("failures").items() {
        let bet = small(case.get("bet"));
        assert_eq!(
            failure_of(|| deal(&new_run(), Wager { bet, seed: 0 })).message(),
            case.get("failure").text(),
            "case: {}",
            case.get("name").text()
        );
    }
}

#[test]
fn the_names_of_the_phases_and_the_results() {
    assert_eq!(Phase::ALL.map(Phase::name), ["betting", "playing", "over"]);
    assert_eq!(
        ResultKind::ALL.map(ResultKind::name),
        ["blackjack", "won", "pushed", "lost", "bust"]
    );
}

#[test]
fn the_names_and_the_codes_of_the_actions() {
    let codes = cases();
    for action in Action::ALL {
        assert_eq!(action_named(action.name()), action);
        assert_eq!(Action::of_code(action.code()), Some(action));
        let code = codes.get("actionCodes").get(action.name());
        assert_eq!(usize::from(action.code()), byte_count(code), "{action:?}");
    }
    assert_eq!(Action::of_code(4), None);
    assert_eq!(
        failure_of(|| action_named("surrender")).message(),
        "blackjack: an unknown action: surrender"
    );
}

#[test]
fn the_names_of_the_refusals() {
    assert_eq!(
        PlayRefusal::ALL.map(PlayRefusal::name),
        [
            "betting",
            "playing",
            "over",
            "notCovered",
            "notFirstCards",
            "notPair",
            "alreadySplit"
        ]
    );
    assert_eq!(
        StoredRefusal::ALL.map(StoredRefusal::name),
        [
            "invalidShape",
            "outOfBounds",
            "handMissing",
            "impossibleChips",
            "notCovered",
            "repeatedCard",
            "tooManyActions",
            "illegalAction"
        ]
    );
}

/// `run` with `card` as its hidden card, where a run holds that with no natural
/// of the dealer's, and with the cards it has not drawn in another order.
fn with_other_unseen_cards(run: &Run, card: u8) -> Option<Run> {
    let record = record_of(run);
    let mut hand = record.hand.unwrap();
    let rider: usize = table(run)
        .rider_hands
        .iter()
        .map(|hand| hand.cards.len())
        .sum();
    hand.shoe[3] = card;
    let drawn = rider.checked_add(2).unwrap();
    hand.shoe[drawn..].reverse();
    let changed = read(&RunRecord {
        hand: Some(hand),
        ..record
    });
    changed
        .ok()
        .filter(|other| table(other).phase == Phase::Playing)
}

/// Checks that nothing a page may see changes with the cards it may not, and
/// returns how many other hidden cards were tried.
fn assert_unseen_cards_are_untold(run: &Run) -> usize {
    let seen = table(run);
    if seen.phase != Phase::Playing {
        return 0;
    }
    let others: Vec<(u8, Run)> = (0..=KING_OF_DIAMONDS)
        .filter_map(|card| Some((card, with_other_unseen_cards(run, card)?)))
        .collect();
    for (card, other) in &others {
        assert_eq!(table(other), seen, "hidden card {card}");
        for action in Action::ALL {
            assert_eq!(
                play(other, action).err(),
                play(run, action).err(),
                "hidden card {card}, {action:?}"
            );
        }
        assert_eq!(
            deal(other, Wager { bet: 10, seed: 0 }),
            deal(run, Wager { bet: 10, seed: 0 })
        );
    }
    // An ace face up makes a natural of the 16 cards that count 10.
    assert!(others.len() > 30, "{} other hidden cards", others.len());
    others.len()
}

#[test]
fn a_table_in_play_tells_nothing_of_the_hidden_card_or_the_shoe() {
    let tried: usize = cases()
        .get("hands")
        .items()
        .iter()
        .map(|case| assert_unseen_cards_are_untold(&run_at(case)))
        .sum();
    assert!(tried > 500, "{tried} other hidden cards");
}

/// The numbers of a random run: a linear congruential generator's, with the
/// factors of Numerical Recipes.
struct Player {
    state: u32,
    style: Style,
}

/// How a random run is played.
#[derive(Debug, Clone, Copy)]
enum Style {
    /// The highest bet, with a double and a split wherever one is offered.
    Bold,
    /// The lowest bet, which leads to the last hand, and any action.
    Careful,
    /// Any bet and any action.
    Careless,
}

impl Style {
    const ALL: [Self; 3] = [Self::Bold, Self::Careful, Self::Careless];
}

impl Player {
    fn draw(&mut self) -> u32 {
        self.state = self
            .state
            .wrapping_mul(1_664_525)
            .wrapping_add(1_013_904_223);
        self.state >> 8
    }

    fn any<Item: Copy>(&mut self, items: &[Item]) -> Item {
        let drawn = usize::try_from(self.draw()).unwrap();
        items[drawn.checked_rem(items.len()).unwrap()]
    }

    fn bet(&mut self, bets: &[u16]) -> u16 {
        match self.style {
            Style::Bold => *bets.last().unwrap(),
            Style::Careful => bets[0],
            Style::Careless => self.any(bets),
        }
    }

    fn action(&mut self, actions: &[Action]) -> Action {
        match self.style {
            Style::Bold => *actions.last().unwrap(),
            Style::Careful | Style::Careless => self.any(actions),
        }
    }
}

fn net_chips(result: Option<HandResult>) -> i32 {
    result.map_or(0, |result| i32::from(result.net_chips))
}

/// Checks what every table holds, whatever was played.
fn assert_run(run: &Run) {
    let seen = table(run);
    let record = record_of(run);
    assert_eq!(run_of(&record), *run, "a run reads back");
    assert!(seen.chips.is_multiple_of(5), "chips: {}", seen.chips);
    let stakes: u16 = seen.rider_hands.iter().map(|hand| hand.bet).sum();
    let net: i32 = seen
        .rider_hands
        .iter()
        .map(|hand| net_chips(hand.result))
        .sum();
    if seen.phase == Phase::Playing {
        assert_eq!(
            seen.chips.checked_add(stakes),
            Some(record.chips),
            "stakes on the table"
        );
        assert_eq!(seen.dealer.face_up_cards.len(), 1, "one card face up");
        assert!(seen.dealer.has_face_down_card, "one card face down");
        assert!(seen.hand_in_play.is_some(), "a hand in play");
        assert_eq!(seen.bets, [], "no bets");
        return;
    }
    assert_eq!(
        i32::from(seen.chips).checked_sub(net),
        Some(record.chips.into()),
        "chips after a hand"
    );
    assert!(
        seen.rider_hands.iter().all(|hand| hand.result.is_some()),
        "every hand has its result"
    );
    assert!(!seen.dealer.has_face_down_card, "every card face up");
    assert_eq!(seen.actions, [], "no actions");
    let is_last = seen.hand_number == HAND_COUNT_MAX;
    let is_over = is_last || seen.chips < 10;
    assert_eq!(seen.phase == Phase::Over, is_over, "the end of a run");
    assert_eq!(seen.bets.is_empty(), is_over, "bets while the run goes on");
}

/// Plays one random run to its end and returns what its tables showed.
fn random_run(seed: u32, style: Style) -> Vec<Table> {
    let mut player = Player { state: seed, style };
    let mut run = new_run();
    let mut tables = Vec::new();
    for _ in 0..STEP_COUNT_MAX {
        let before = table(&run);
        run = match before.phase {
            Phase::Over => break,
            Phase::Betting => {
                let wager = Wager {
                    bet: player.bet(&before.bets),
                    seed: player.draw(),
                };
                deal(&run, wager).unwrap()
            }
            Phase::Playing => play(&run, player.action(&before.actions)).unwrap(),
        };
        assert_run(&run);
        if seed.is_multiple_of(UNSEEN_RUN_PERIOD) {
            assert_unseen_cards_are_untold(&run);
        }
        tables.push(table(&run));
    }
    assert_eq!(table(&run).phase, Phase::Over, "a run ends");
    tables
}

#[test]
fn random_runs_keep_the_rules_after_every_action() {
    let tables: Vec<Table> = (0..RANDOM_RUN_COUNT)
        .zip(Style::ALL.into_iter().cycle())
        .flat_map(|(seed, style)| random_run(seed, style))
        .collect();
    for kind in ResultKind::ALL {
        let count = tables
            .iter()
            .flat_map(|table| &table.rider_hands)
            .filter(|hand| hand.result.is_some_and(|result| result.kind == kind))
            .count();
        assert!(count > 50, "{count} hands end as {kind:?}");
    }
    let is_split = |table: &&Table| table.rider_hands.len() == 2;
    let split_count = tables.iter().filter(is_split).count();
    assert!(split_count > 50, "{split_count} tables hold a split");
    let is_last = |table: &&Table| table.hand_number == HAND_COUNT_MAX;
    let last_count = tables.iter().filter(is_last).count();
    assert!(last_count > 50, "{last_count} tables of the last hand");
}

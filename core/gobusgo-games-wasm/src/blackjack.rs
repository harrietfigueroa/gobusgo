//! Blackjack for the web. Two values cross, and share no field but the number of
//! the hand.
//!
//! A run is a frozen object of the hand's number, the chips before its bet, and
//! the hand: the bet, the cards of its shoe, and the codes of its actions, each
//! column a `Uint8Array`. It holds the dealer's hidden card and the cards not
//! drawn yet, so a page may store it and never show it. A table is a frozen
//! object of all that a page may show, and holds neither while a hand is in
//! play. No call takes a table: it has no `chipsBefore`, so one handed over as a
//! run fails.

use std::str::FromStr;

use gobusgo_core::games::blackjack::{
    self, Action, BETS, HAND_COUNT_MAX, HandRecord, HandResult, Phase, PlayRefusal, ResultKind,
    Run, RunRecord, StoredHand, StoredRefusal, StoredRun, Table, TableDealer, TableHand, Wager,
    action_named,
};
use gobusgo_core::games::outcome::OutcomeKind;
use gobusgo_wasm_values::{caught, count, names, number_property, property, refusal, text};
use wasm_bindgen::prelude::{JsValue, wasm_bindgen};

use crate::columns::{byte_column, stored_column, stored_number, stored_value};

// The objects a result crosses as, built from copies.
#[wasm_bindgen(inline_js = "
export function hand(bet, shoe, actions) { return Object.freeze({bet, shoe, actions}) }
export function run(handNumber, chipsBefore, hand) { return Object.freeze({handNumber, chipsBefore, hand}) }
export function accepted(kind, run) { return {kind, run} }
export function result(kind, netChips) { return Object.freeze({kind, netChips}) }
export function riderHand(cards, total, bet, result) { return Object.freeze({cards, total, bet, result}) }
export function dealer(faceUpCards, total, hasFaceDownCard) {
  return Object.freeze({faceUpCards, total, hasFaceDownCard})
}
export function table(phase, handNumber, chips, riderHands, handInPlay, dealer, bets, actions) {
  return Object.freeze({
    phase, handNumber, chips, riderHands: Object.freeze(riderHands), handInPlay, dealer, bets,
    actions: Object.freeze(actions)
  })
}
")]
extern "C" {
    #[wasm_bindgen(catch, js_name = hand)]
    fn try_hand(bet: u16, shoe: Vec<u8>, actions: Vec<u8>) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = run)]
    fn try_run(hand_number: u16, chips_before: u16, hand: JsValue) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = accepted)]
    fn try_accepted(kind: &str, run: JsValue) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = result)]
    fn try_result(kind: &str, net_chips: i16) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = riderHand)]
    fn try_rider_hand(
        cards: Vec<u8>,
        total: u8,
        bet: u16,
        result: JsValue,
    ) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = dealer)]
    fn try_dealer(
        face_up_cards: Vec<u8>,
        total: u8,
        has_face_down_card: bool,
    ) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = table)]
    fn try_table(
        phase: &str,
        hand_number: u16,
        chips: u16,
        rider_hands: Vec<JsValue>,
        hand_in_play: JsValue,
        dealer: JsValue,
        bets: Vec<u16>,
        actions: Vec<String>,
    ) -> Result<JsValue, JsValue>;
}

/// The bets a hand takes, the lowest first, a `Uint16Array`.
#[wasm_bindgen(js_name = blackjackBets)]
#[must_use]
pub fn bets() -> Vec<u16> {
    BETS.to_vec()
}

/// How many hands a run has.
#[wasm_bindgen(js_name = blackjackHandCountMax)]
#[must_use]
// wasm-bindgen exports no const fn.
#[expect(clippy::missing_const_for_fn)]
pub fn hand_count_max() -> u16 {
    HAND_COUNT_MAX
}

/// The names of the actions in the order of their codes, from 0, a frozen object
/// of each under itself, as every export ending in `Names` returns.
#[wasm_bindgen(js_name = blackjackActionNames)]
#[must_use]
pub fn action_names() -> JsValue {
    names(Action::ALL.map(|action| action.name().to_owned()).to_vec())
}

/// The names of the kinds a change of a run and `blackjackReadStored` return.
#[wasm_bindgen(js_name = blackjackOutcomeKindNames)]
#[must_use]
pub fn outcome_kind_names() -> JsValue {
    names(OutcomeKind::ALL.map(|kind| kind.name().to_owned()).to_vec())
}

/// The names of the phases of a table.
#[wasm_bindgen(js_name = blackjackPhaseNames)]
#[must_use]
pub fn phase_names() -> JsValue {
    names(Phase::ALL.map(|phase| phase.name().to_owned()).to_vec())
}

/// The names of the kinds of a hand's result.
#[wasm_bindgen(js_name = blackjackResultKindNames)]
#[must_use]
pub fn result_kind_names() -> JsValue {
    names(ResultKind::ALL.map(|kind| kind.name().to_owned()).to_vec())
}

/// The names of the reasons a change of a run is refused.
#[wasm_bindgen(js_name = blackjackPlayRefusalNames)]
#[must_use]
pub fn play_refusal_names() -> JsValue {
    names(
        PlayRefusal::ALL
            .map(|reason| reason.name().to_owned())
            .to_vec(),
    )
}

/// The names of the reasons `blackjackReadStored` refuses a stored run.
#[wasm_bindgen(js_name = blackjackStoredRefusalNames)]
#[must_use]
pub fn stored_refusal_names() -> JsValue {
    names(
        StoredRefusal::ALL
            .map(|reason| reason.name().to_owned())
            .to_vec(),
    )
}

/// A run before its first deal, whose `hand` is `null`.
#[wasm_bindgen(js_name = blackjackNewRun)]
#[must_use]
pub fn new_run() -> JsValue {
    run_value(&blackjack::new_run())
}

/// The run `stored` holds, as `{kind: "accepted", run}` or `{kind: "refused",
/// reason}`. `stored` is any value JSON can hold: a stored run is an object of a
/// run's fields, with the `shoe` and the `actions` of its hand as plain arrays,
/// or with a `hand` of `null` before the first deal.
#[wasm_bindgen(js_name = blackjackReadStored)]
#[must_use]
pub fn read_stored(stored: &JsValue) -> JsValue {
    let read = blackjack::read_stored(&StoredRun {
        hand_number: stored_number(stored, "handNumber"),
        chips: stored_number(stored, "chipsBefore"),
        hand: stored_hand(&stored_value(stored, "hand")),
    });
    outcome_value(read.map_err(StoredRefusal::name))
}

/// Takes the bet of `{bet, seed}`, one of `blackjackBets()`, and deals the next
/// hand of `run` from the shoe of the seed, a whole number under 2^32. This and
/// `blackjackPlay` return `{kind: "accepted", run}` with the next run, or `{kind:
/// "refused", reason}`, which leaves the run as it is. One seed always gives one
/// shoe.
#[wasm_bindgen(js_name = blackjackDeal)]
#[must_use]
pub fn deal(run: &JsValue, wager: &JsValue) -> JsValue {
    let wager = Wager {
        bet: count_property(wager, "bet"),
        seed: count_property(wager, "seed"),
    };
    play_value(blackjack::deal(&run_of(run), wager))
}

/// Makes the action named `action`, one of `blackjackActionNames()`, on the hand
/// in play.
#[wasm_bindgen(js_name = blackjackPlay)]
#[must_use]
pub fn play(run: &JsValue, action: &JsValue) -> JsValue {
    play_value(blackjack::play(&run_of(run), action_named(&text(action))))
}

/// All that a page may show of `run`: its `phase`, the `handNumber` of the hand
/// on the table, the `chips` the rider holds without those on the table, the
/// `riderHands`, the index of the `handInPlay` or `null`, the `dealer`, and the
/// `bets` and the names of the `actions` offered. A rider's hand is `{cards,
/// total, bet, result}`, whose `result` is `{kind, netChips}`, or `null` while the
/// hand is open. The dealer is `{faceUpCards, total, hasFaceDownCard}`, the total
/// that of the cards face up. Cards are `Uint8Array`s, and bets a `Uint16Array`.
#[wasm_bindgen(js_name = blackjackTable)]
#[must_use]
pub fn table(run: &JsValue) -> JsValue {
    table_value(blackjack::table(&run_of(run)))
}

fn play_value(outcome: Result<Run, PlayRefusal>) -> JsValue {
    outcome_value(outcome.map_err(PlayRefusal::name))
}

fn outcome_value(outcome: Result<Run, &str>) -> JsValue {
    match outcome {
        Ok(run) => caught(
            try_accepted(OutcomeKind::Accepted.name(), run_value(&run)),
            "building a result",
        ),
        Err(reason) => refusal(OutcomeKind::Refused.name(), reason),
    }
}

fn run_value(run: &Run) -> JsValue {
    let record = blackjack::record_of(run);
    let hand = match record.hand {
        Some(hand) => caught(
            try_hand(hand.bet, hand.shoe, hand.actions),
            "building a run's hand",
        ),
        None => JsValue::NULL,
    };
    caught(
        try_run(record.hand_number, record.chips, hand),
        "building a run",
    )
}

fn table_value(table: Table) -> JsValue {
    let hand_in_play = match table.hand_in_play {
        Some(index) => JsValue::from(index),
        None => JsValue::NULL,
    };
    let actions = table.actions.iter().map(|action| action.name().to_owned());
    caught(
        try_table(
            table.phase.name(),
            table.hand_number,
            table.chips,
            table.rider_hands.into_iter().map(hand_value).collect(),
            hand_in_play,
            dealer_value(table.dealer),
            table.bets,
            actions.collect(),
        ),
        "building a table",
    )
}

fn hand_value(hand: TableHand) -> JsValue {
    let result = match hand.result {
        Some(HandResult { kind, net_chips }) => {
            caught(try_result(kind.name(), net_chips), "building a result")
        }
        None => JsValue::NULL,
    };
    caught(
        try_rider_hand(hand.cards, hand.total, hand.bet, result),
        "building a rider's hand",
    )
}

fn dealer_value(dealer: TableDealer) -> JsValue {
    caught(
        try_dealer(
            dealer.face_up_cards,
            dealer.total,
            dealer.has_face_down_card,
        ),
        "building the dealer's cards",
    )
}

// The run an earlier call returned, or a copy of it from another thread, whose
// every field must be of the type it crossed as.
fn run_of(value: &JsValue) -> Run {
    blackjack::run_of(&RunRecord {
        hand_number: count_property(value, "handNumber"),
        chips: count_property(value, "chipsBefore"),
        hand: hand_of(&property(value, "hand")),
    })
}

fn hand_of(value: &JsValue) -> Option<HandRecord> {
    if value.is_null() {
        return None;
    }
    Some(HandRecord {
        bet: count_property(value, "bet"),
        shoe: byte_column(&property(value, "shoe"), "shoe's cards"),
        actions: byte_column(&property(value, "actions"), "actions"),
    })
}

fn stored_hand(value: &JsValue) -> Option<StoredHand> {
    if value.is_null() {
        return None;
    }
    Some(StoredHand {
        bet: stored_number(value, "bet"),
        shoe: stored_column(value, "shoe"),
        actions: stored_column(value, "actions"),
    })
}

fn count_property<Count: FromStr + Default>(options: &JsValue, key: &str) -> Count {
    count(number_property(options, key), key)
}

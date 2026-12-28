//! Solitaire for the web. A game crosses as a frozen object of its deal, a
//! `Uint8Array` of card numbers, the codes of its moves, a `Uint16Array`, and its
//! clock. Its piles follow from those, so they cross apart from it, in an object
//! that counts the cards face down and names none of them.

use gobusgo_core::assert;
use gobusgo_core::games::outcome::OutcomeKind;
use gobusgo_core::games::solitaire::{
    self, ColumnPile, Game, GameRecord, Move, MoveKind, Phase, PileKind, Play, PlayRefusal, Source,
    StoredGame, StoredRefusal, Suit, Target, move_kind_named, pile_kind_named, suit_named,
};
use gobusgo_core::games::solitaire_deal::{self, Attempt, AttemptKind};
use gobusgo_wasm_values::{caught, count, names, number, number_property, property, refusal, text};
use wasm_bindgen::prelude::{JsValue, wasm_bindgen};

use crate::columns::{byte_column, half_column, stored_column, stored_number};

// The objects a result crosses as, built from copies.
#[wasm_bindgen(inline_js = "
export function proved(kind, deal, solution, stateCount) { return {kind, deal, solution, stateCount} }
export function missed(kind, nextSeed, stateCount) { return {kind, nextSeed, stateCount} }
export function game(deal, moves, elapsedMs, tickedAtMs) {
  return Object.freeze({deal, moves, elapsedMs, tickedAtMs})
}
export function column(faceDownCount, faceUpCards) { return Object.freeze({faceDownCount, faceUpCards}) }
export function piles(columns, waste, stockCount, foundationCounts) {
  return Object.freeze({columns: Object.freeze(columns), waste, stockCount, foundationCounts})
}
export function accepted(kind, game) { return {kind, game} }
")]
extern "C" {
    #[wasm_bindgen(catch, js_name = proved)]
    fn try_proved(
        kind: &str,
        deal: Vec<u8>,
        solution: Vec<u16>,
        state_count: u32,
    ) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = missed)]
    fn try_missed(kind: &str, next_seed: u32, state_count: u32) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = game)]
    fn try_game(
        deal: Vec<u8>,
        moves: Vec<u16>,
        elapsed_ms: f64,
        ticked_at_ms: JsValue,
    ) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = column)]
    fn try_column(face_down_count: u8, face_up_cards: Vec<u8>) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = piles)]
    fn try_piles(
        columns: Vec<JsValue>,
        waste: Vec<u8>,
        stock_count: u8,
        foundation_counts: Vec<u8>,
    ) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = accepted)]
    fn try_accepted(kind: &str, game: JsValue) -> Result<JsValue, JsValue>;
}

/// The most attempts a caller makes for one deal.
#[wasm_bindgen(js_name = solitaireAttemptCountMax)]
#[must_use]
// wasm-bindgen exports no const fn.
#[expect(clippy::missing_const_for_fn)]
pub fn attempt_count_max() -> u32 {
    solitaire_deal::ATTEMPT_COUNT_MAX
}

/// How many cards a suit has. A card's number is its suit's place in
/// `solitaireSuitNames()` times this, plus its rank, from 0 for the ace.
#[wasm_bindgen(js_name = solitaireRankCount)]
#[must_use]
// wasm-bindgen exports no const fn.
#[expect(clippy::missing_const_for_fn)]
pub fn rank_count() -> u8 {
    solitaire::RANK_COUNT
}

/// The most a clock moves in one call, in milliseconds.
#[wasm_bindgen(js_name = solitaireTickMsMax)]
#[must_use]
// wasm-bindgen exports no const fn.
#[expect(clippy::missing_const_for_fn)]
pub fn tick_ms_max() -> f64 {
    solitaire::TICK_MS_MAX
}

/// The suits' names in the order of their cards' numbers, a frozen object of
/// each under itself, as every export ending in `Names` returns.
#[wasm_bindgen(js_name = solitaireSuitNames)]
#[must_use]
pub fn suit_names() -> JsValue {
    names(Suit::ALL.map(|suit| suit.name().to_owned()).to_vec())
}

/// The names of the kinds of a move: a `carry` one holds its `source` and its
/// `target`, each a pile.
#[wasm_bindgen(js_name = solitaireMoveKindNames)]
#[must_use]
pub fn move_kind_names() -> JsValue {
    names(MoveKind::ALL.map(|kind| kind.name().to_owned()).to_vec())
}

/// The names of the kinds of a pile that cards are carried from or to: a
/// `foundation` one holds its `suit`, and a `column` one its index as `column`
/// and, where cards come from it, how many as `cardCount`.
#[wasm_bindgen(js_name = solitairePileKindNames)]
#[must_use]
pub fn pile_kind_names() -> JsValue {
    names(PileKind::ALL.map(|kind| kind.name().to_owned()).to_vec())
}

/// The names of the kinds `solitaireAttemptDeal` returns.
#[wasm_bindgen(js_name = solitaireAttemptKindNames)]
#[must_use]
pub fn attempt_kind_names() -> JsValue {
    names(AttemptKind::ALL.map(|kind| kind.name().to_owned()).to_vec())
}

/// The names of the kinds a change of a game and `solitaireReadStored` return.
#[wasm_bindgen(js_name = solitaireOutcomeKindNames)]
#[must_use]
pub fn outcome_kind_names() -> JsValue {
    names(OutcomeKind::ALL.map(|kind| kind.name().to_owned()).to_vec())
}

/// The names of the phases `solitairePhase` returns.
#[wasm_bindgen(js_name = solitairePhaseNames)]
#[must_use]
pub fn phase_names() -> JsValue {
    names(Phase::ALL.map(|phase| phase.name().to_owned()).to_vec())
}

/// The names of the reasons a change of a game is refused.
#[wasm_bindgen(js_name = solitairePlayRefusalNames)]
#[must_use]
pub fn play_refusal_names() -> JsValue {
    names(
        PlayRefusal::ALL
            .map(|reason| reason.name().to_owned())
            .to_vec(),
    )
}

/// The names of the reasons `solitaireReadStored` refuses a stored game.
#[wasm_bindgen(js_name = solitaireStoredRefusalNames)]
#[must_use]
pub fn stored_refusal_names() -> JsValue {
    names(
        StoredRefusal::ALL
            .map(|reason| reason.name().to_owned())
            .to_vec(),
    )
}

/// Makes one attempt at a deal that can be won, from `seed`, a whole number under
/// 2^32: `{kind: "proved", deal, solution, stateCount}`, whose `solution` is the
/// moves that win the deal as a game's `moves` holds them, or `{kind: "missed",
/// nextSeed, stateCount}` with the seed to make the next attempt from. One seed
/// always gives one outcome.
#[wasm_bindgen(js_name = solitaireAttemptDeal)]
#[must_use]
pub fn attempt_deal(seed: &JsValue) -> JsValue {
    let attempt = solitaire_deal::attempt_deal(count(number(seed, "seed"), "seed"));
    let kind = attempt.kind().name();
    match attempt {
        Attempt::Proved(proved) => {
            let solution = proved.solution.iter().map(|made| made.code()).collect();
            caught(
                try_proved(kind, proved.deal.to_vec(), solution, proved.state_count),
                "building a proved deal",
            )
        }
        Attempt::Missed(miss) => caught(
            try_missed(kind, miss.next_seed, miss.state_count),
            "building a miss",
        ),
    }
}

/// The game of a `deal`, a `Uint8Array` of each card once, before its first
/// change.
#[wasm_bindgen(js_name = solitaireNewGame)]
#[must_use]
pub fn new_game(deal: &JsValue) -> JsValue {
    let deal = solitaire::whole_deal(&deal_column(deal));
    game_value(&solitaire::new_game(&deal))
}

/// The game `stored` holds, its clock stopped, as `{kind: "accepted", game}` or
/// `{kind: "refused", reason}`. `stored` is any value JSON can hold: a stored
/// game is an object of a game's `deal` and `moves` as plain arrays, with its
/// `elapsedMs`.
#[wasm_bindgen(js_name = solitaireReadStored)]
#[must_use]
pub fn read_stored(stored: &JsValue) -> JsValue {
    let read = solitaire::read_stored(&StoredGame {
        deal: stored_column(stored, "deal"),
        moves: stored_column(stored, "moves"),
        elapsed_ms: stored_number(stored, "elapsedMs"),
    });
    outcome_value(read.map_err(StoredRefusal::name))
}

/// Whether `game` is ready, running, paused, or won, by its name.
#[wasm_bindgen(js_name = solitairePhase)]
#[must_use]
pub fn phase(game: &JsValue) -> String {
    solitaire::phase(&game_of(game)).name().to_owned()
}

/// The piles of `game` as a player sees them: its `columns`, each an object of
/// its `faceDownCount` and its `faceUpCards`, its `waste`, its `stockCount`, and
/// its `foundationCounts`, how many cards each suit's holds from its ace up, in
/// the suits' order. Cards are `Uint8Array`s of card numbers, the top card last.
#[wasm_bindgen(js_name = solitairePiles)]
#[must_use]
pub fn piles(game: &JsValue) -> JsValue {
    let piles = solitaire::piles(&game_of(game));
    let columns = piles.columns.into_iter().map(column_value).collect();
    caught(
        try_piles(
            columns,
            piles.waste,
            piles.stock_count,
            piles.foundation_counts,
        ),
        "building the piles",
    )
}

/// The number of every card a move can take, with the cards on it, a
/// `Uint8Array`: none in a game that is paused or won.
#[wasm_bindgen(js_name = solitaireLiftableCards)]
#[must_use]
pub fn liftable_cards(game: &JsValue) -> Vec<u8> {
    solitaire::liftable_cards(&game_of(game))
}

/// Plays the move of `{move, nowMs}`, whose `kind` is one of
/// `solitaireMoveKindNames()`. The first one of a game starts its clock. This and
/// every change of a game below return `{kind: "accepted", game}` with the next
/// game, or `{kind: "refused", reason}`, which leaves the game as it is. `nowMs`
/// is in milliseconds, from one clock that never goes back.
#[wasm_bindgen(js_name = solitairePlay)]
#[must_use]
pub fn play(game: &JsValue, act: &JsValue) -> JsValue {
    let act = Play {
        made: move_of(&property(act, "move")),
        now_ms: number_property(act, "nowMs"),
    };
    play_value(solitaire::play(&game_of(game), act))
}

/// Takes back the latest change.
#[wasm_bindgen(js_name = solitaireUndo)]
#[must_use]
pub fn undo(game: &JsValue, now_ms: &JsValue) -> JsValue {
    play_value(solitaire::undo(&game_of(game), time_of(now_ms)))
}

/// Moves the clock of a running game.
#[wasm_bindgen(js_name = solitaireTick)]
#[must_use]
pub fn tick(game: &JsValue, now_ms: &JsValue) -> JsValue {
    play_value(solitaire::tick(&game_of(game), time_of(now_ms)))
}

/// Moves the clock of a running game and stops it.
#[wasm_bindgen(js_name = solitairePause)]
#[must_use]
pub fn pause(game: &JsValue, now_ms: &JsValue) -> JsValue {
    play_value(solitaire::pause(&game_of(game), time_of(now_ms)))
}

/// Starts the clock of a paused game.
#[wasm_bindgen(js_name = solitaireResume)]
#[must_use]
pub fn resume(game: &JsValue, now_ms: &JsValue) -> JsValue {
    play_value(solitaire::resume(&game_of(game), time_of(now_ms)))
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
    let record = solitaire::record_of(game);
    let ticked_at_ms = match record.ticked_at_ms {
        Some(ticked_at_ms) => JsValue::from_f64(ticked_at_ms),
        None => JsValue::NULL,
    };
    caught(
        try_game(record.deal, record.moves, record.elapsed_ms, ticked_at_ms),
        "building a game",
    )
}

fn column_value(column: ColumnPile) -> JsValue {
    caught(
        try_column(column.face_down_count, column.face_up_cards),
        "building a column",
    )
}

// The game an earlier call returned, or a copy of it from another thread, whose
// every field must be of the type it crossed as.
fn game_of(value: &JsValue) -> Game {
    let ticked_at_ms = property(value, "tickedAtMs");
    solitaire::game_of(&GameRecord {
        deal: deal_column(&property(value, "deal")),
        moves: half_column(&property(value, "moves"), "moves"),
        elapsed_ms: number_property(value, "elapsedMs"),
        ticked_at_ms: if ticked_at_ms.is_null() {
            None
        } else {
            Some(number(&ticked_at_ms, "tickedAtMs"))
        },
    })
}

fn deal_column(value: &JsValue) -> Vec<u8> {
    byte_column(value, "deal's cards")
}

fn move_of(value: &JsValue) -> Move {
    match move_kind_named(&text(&property(value, "kind"))) {
        MoveKind::TurnStock => Move::TurnStock,
        MoveKind::TurnWasteOver => Move::TurnWasteOver,
        MoveKind::Carry => Move::Carry {
            source: source_of(&property(value, "source")),
            target: target_of(&property(value, "target")),
        },
    }
}

fn source_of(pile: &JsValue) -> Source {
    match pile_kind_of(pile) {
        PileKind::Waste => Source::Waste,
        PileKind::Foundation => Source::Foundation(suit_of(pile)),
        PileKind::Column => Source::Column {
            column: byte_property(pile, "column"),
            card_count: byte_property(pile, "cardCount"),
        },
    }
}

fn target_of(pile: &JsValue) -> Target {
    let kind = pile_kind_of(pile);
    match kind {
        PileKind::Waste => assert::unreachable(
            &kind.name(),
            "binding: a move goes to a foundation or a column",
        ),
        PileKind::Foundation => Target::Foundation(suit_of(pile)),
        PileKind::Column => Target::Column(byte_property(pile, "column")),
    }
}

fn pile_kind_of(pile: &JsValue) -> PileKind {
    pile_kind_named(&text(&property(pile, "kind")))
}

fn suit_of(pile: &JsValue) -> Suit {
    suit_named(&text(&property(pile, "suit")))
}

fn byte_property(pile: &JsValue, key: &str) -> u8 {
    count(number_property(pile, key), key)
}

fn time_of(now_ms: &JsValue) -> f64 {
    number(now_ms, "nowMs")
}

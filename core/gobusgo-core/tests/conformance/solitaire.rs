// Checks the rules of Solitaire through its public functions alone. Each case of
// the shared fixture plays moves from a deal and compares every pile with the
// ones the fixture gives; a pile a case leaves out is as the deal left it. A card
// is written as its rank and suit, a column as its face-down cards, a bar, and
// its face-up ones, and a move as the pile it takes from and the pile it goes to,
// `c1:2>c4` for the last two cards of the column 1. Random games, played by this
// suite's own player, check after every move what no single case can: that no
// card is lost, that every run follows, and that a game undone is its deal.

use gobusgo_core::games::solitaire::{
    CARD_COUNT, COLUMN_COUNT, ColumnPile, Deal, ELAPSED_MS_MAX, Game, GameRecord, MOVE_COUNT_MAX,
    Move, MoveKind, Phase, PileKind, Piles as SeenPiles, Play, PlayRefusal, RANK_COUNT, Source,
    StoredGame, StoredRefusal, Suit, TICK_MS_MAX, Table, Target, game_of, liftable_cards,
    move_kind_named, new_game, pause, phase, pile_kind_named, piles, play, read_stored, record_of,
    resume, suit_named, tick, undo, whole_deal,
};

use crate::assert_fails;
use crate::byte_count;
use crate::failure_of;
use crate::fixture;
use crate::json::Value;

const RANKS: [&str; 13] = [
    "A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K",
];
const SUIT_LETTERS: [&str; 4] = ["S", "H", "C", "D"];
const STOCK_COUNT_FIRST: usize = 24;

const RANDOM_GAME_COUNT: u32 = 40;
const RANDOM_MOVE_COUNT: usize = 500;
/// One step in this many of a random player's is an undo.
const UNDO_PERIOD: u32 = 7;
/// One move in this many of a random player's is any move at all.
const CARELESS_MOVE_PERIOD: u32 = 3;

fn cases() -> Value {
    fixture(include_str!(
        "../../../../test/fixtures/games/solitaire.json"
    ))
}

fn small(value: &Value) -> u8 {
    byte_count(value).try_into().unwrap()
}

fn card_of(text: &str) -> u8 {
    let (rank, suit) = text.split_at(text.len().checked_sub(1).unwrap());
    let rank_index = RANKS.iter().position(|name| *name == rank).unwrap();
    let suit_index = SUIT_LETTERS.iter().position(|name| *name == suit).unwrap();
    let card = suit_index
        .checked_mul(RANKS.len())
        .and_then(|first| first.checked_add(rank_index))
        .unwrap();
    card.try_into().unwrap()
}

pub fn cards_of(text: &str) -> Vec<u8> {
    text.split_whitespace().map(card_of).collect()
}

/// A column as the fixture writes it: its cards and how many are face down.
fn column_of(text: &str) -> (Vec<u8>, u8) {
    let (face_down, face_up) = text.split_once('|').unwrap();
    let mut cards = cards_of(face_down);
    let face_down_count = cards.len().try_into().unwrap();
    cards.extend(cards_of(face_up));
    (cards, face_down_count)
}

/// Every pile of a table.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Piles {
    columns: Vec<(Vec<u8>, u8)>,
    waste: Vec<u8>,
    stock: Vec<u8>,
    foundations: [u8; 4],
}

fn piles_of(table: &Table) -> Piles {
    Piles {
        columns: table
            .columns()
            .iter()
            .map(|column| (column.cards().to_vec(), column.face_down_count()))
            .collect(),
        waste: table.waste().to_vec(),
        stock: table.stock().to_vec(),
        foundations: Suit::ALL.map(|suit| table.foundation_count(suit)),
    }
}

/// The piles of a start before its first move.
fn start_piles(start: &Value) -> Piles {
    Piles {
        columns: start
            .get("columns")
            .items()
            .iter()
            .map(|column| column_of(column.text()))
            .collect(),
        waste: Vec::new(),
        stock: cards_of(start.get("stock").text()),
        foundations: [0; 4],
    }
}

fn deal_of(piles: &Piles) -> Deal {
    let columns = piles.columns.iter().flat_map(|(cards, _)| cards);
    let cards: Vec<u8> = columns.chain(&piles.stock).copied().collect();
    cards.try_into().unwrap()
}

fn start_deal(name: &str) -> Deal {
    deal_of(&start_piles(cases().get("starts").get(name)))
}

fn doubles(cards: &[u8]) -> Vec<f64> {
    cards.iter().copied().map(f64::from).collect()
}

fn start_game(name: &str) -> Game {
    let game = new_game(&start_deal(name));
    let cases = cases();
    let Some(elapsed) = cases.get("starts").get(name).member("elapsedMs") else {
        return game;
    };
    let stored = StoredGame {
        elapsed_ms: elapsed.number(),
        ..stored(&game)
    };
    read_stored(&stored).unwrap()
}

fn suit_of(text: &str) -> Option<Suit> {
    let index = SUIT_LETTERS.iter().position(|letter| *letter == text)?;
    Some(Suit::ALL[index])
}

fn source_of(text: &str) -> Source {
    if text == "w" {
        return Source::Waste;
    }
    if let Some(suit) = suit_of(text) {
        return Source::Foundation(suit);
    }
    let place = text.strip_prefix('c').unwrap();
    let (column, card_count) = place.split_once(':').unwrap_or((place, "1"));
    Source::Column {
        column: column.parse().unwrap(),
        card_count: card_count.parse().unwrap(),
    }
}

fn target_of(text: &str) -> Target {
    if let Some(suit) = suit_of(text) {
        return Target::Foundation(suit);
    }
    let column = text.strip_prefix('c').unwrap();
    Target::Column(column.parse().unwrap())
}

fn move_of(text: &str) -> Move {
    match text {
        "stock" => Move::TurnStock,
        "over" => Move::TurnWasteOver,
        carried => {
            let (source, target) = carried.split_once('>').unwrap();
            Move::Carry {
                source: source_of(source),
                target: target_of(target),
            }
        }
    }
}

fn moved(game: &Game, made: Move, now_ms: f64) -> Result<Game, PlayRefusal> {
    play(game, Play { made, now_ms })
}

type Act = Box<dyn Fn(&Game) -> Result<Game, PlayRefusal>>;

/// The acts a step writes out, in order.
fn acts_of(step: &Value) -> Vec<Act> {
    let now_ms = step.get("at").number();
    let times = step.member("times").map_or(1, byte_count);
    let act = step.get("do").text();
    let mut acts: Vec<Act> = Vec::new();
    for _ in 0..times {
        match act {
            "play" => {
                for text in step.get("moves").text().split_whitespace() {
                    let made = move_of(text);
                    acts.push(Box::new(move |game| moved(game, made, now_ms)));
                }
            }
            "undo" => acts.push(Box::new(move |game| undo(game, now_ms))),
            "tick" => acts.push(Box::new(move |game| tick(game, now_ms))),
            "pause" => acts.push(Box::new(move |game| pause(game, now_ms))),
            "resume" => acts.push(Box::new(move |game| resume(game, now_ms))),
            unknown => panic!("no step is named {unknown}"),
        }
    }
    acts
}

/// The game after a case's steps. The last act of a step with a refusal must be
/// refused for that reason, and every other act accepted.
fn played(case: &Value) -> Game {
    let name = case.get("name").text();
    let mut game = start_game(case.member("start").map_or("first", Value::text));
    for (step_index, step) in case.get("steps").items().iter().enumerate() {
        let acts = acts_of(step);
        let refused_index = step
            .member("refusal")
            .map(|_| acts.len().checked_sub(1).unwrap());
        for (act_index, act) in acts.iter().enumerate() {
            let outcome = act(&game);
            let expected = step
                .member("refusal")
                .filter(|_| refused_index == Some(act_index))
                .map(Value::text);
            assert_eq!(
                outcome.as_ref().err().map(|refusal| refusal.name()),
                expected,
                "{name}: step {step_index}, act {act_index}"
            );
            if let Ok(next) = outcome {
                game = next;
            }
        }
    }
    game
}

/// `piles` as a player sees them.
fn seen(piles: &Piles) -> SeenPiles {
    SeenPiles {
        columns: piles
            .columns
            .iter()
            .map(|(cards, face_down_count)| ColumnPile {
                face_down_count: *face_down_count,
                face_up_cards: cards[usize::from(*face_down_count)..].to_vec(),
            })
            .collect(),
        waste: piles.waste.clone(),
        stock_count: piles.stock.len().try_into().unwrap(),
        foundation_counts: piles.foundations.to_vec(),
    }
}

/// The piles a case expects: its start's, with those it names in their place.
fn expected_piles(case: &Value) -> Piles {
    let cases = cases();
    let expected = case.get("expected");
    let mut piles = start_piles(cases.get("starts").get(case.get("start").text()));
    if let Some(columns) = expected.member("columns") {
        for (index, pile) in piles.columns.iter_mut().enumerate() {
            if let Some(column) = columns.member(&index.to_string()) {
                *pile = column_of(column.text());
            }
        }
    }
    if let Some(waste) = expected.member("waste") {
        piles.waste = cards_of(waste.text());
    }
    if let Some(stock) = expected.member("stock") {
        piles.stock = cards_of(stock.text());
    }
    if let Some(foundations) = expected.member("foundations") {
        piles.foundations = SUIT_LETTERS.map(|letter| foundations.member(letter).map_or(0, small));
    }
    piles
}

fn assert_played(table: &str) {
    for case in cases().get(table).items() {
        let name = case.get("name").text();
        let expected = case.get("expected");
        let game = played(case);
        assert_eq!(piles_of(&game.table), expected_piles(case), "piles: {name}");
        assert_eq!(piles(&game), seen(&expected_piles(case)), "seen: {name}");
        assert_eq!(game_of(&record_of(&game)), game, "held: {name}");
        assert_eq!(
            phase(&game).name(),
            expected.get("phase").text(),
            "phase: {name}"
        );
        assert_eq!(
            game.elapsed_ms.to_string(),
            expected.get("elapsedMs").number().to_string(),
            "elapsed: {name}"
        );
        assert_eq!(
            game.history.len(),
            byte_count(expected.get("moveCount")),
            "moves: {name}"
        );
    }
}

#[test]
fn turns_of_the_stock() {
    assert_played("stockTurns");
}

#[test]
fn moves_to_a_foundation() {
    assert_played("foundations");
}

#[test]
fn moves_back_from_a_foundation() {
    assert_played("foundationReturns");
}

#[test]
fn moves_to_a_column() {
    assert_played("columns");
}

#[test]
fn undone_moves() {
    assert_played("undone");
}

#[test]
fn clocks() {
    assert_played("clocks");
}

#[test]
fn cards_that_can_be_lifted() {
    for case in cases().get("liftable").items() {
        assert_eq!(
            liftable_cards(&played(case)),
            cards_of(case.get("cards").text()),
            "case: {}",
            case.get("name").text()
        );
    }
}

/// The 52 cards by their numbers.
pub fn numbered_deal() -> Deal {
    let cards: Vec<u8> = (0..52).collect();
    cards.try_into().unwrap()
}

#[test]
fn a_deal_fills_the_columns_and_then_the_stock() {
    let cases = cases();
    let expected = cases.get("newGame");
    let table = new_game(&numbered_deal()).table;
    for (column, piles) in table.columns().iter().zip(expected.get("columns").items()) {
        let mut cards: Vec<u8> = piles.get("faceDown").items().iter().map(small).collect();
        let face_down_count: u8 = cards.len().try_into().unwrap();
        let face_up = small(piles.get("faceUp"));
        cards.push(face_up);
        assert_eq!(column.cards(), cards);
        assert_eq!(column.face_down_count(), face_down_count);
        assert_eq!(column.face_up_cards(), [face_up]);
    }
    let stock: Vec<u8> = expected.get("stock").items().iter().map(small).collect();
    assert_eq!(table.columns().len(), COLUMN_COUNT);
    assert_eq!(table.stock(), stock);
    assert_eq!(table.waste(), []);
}

#[test]
fn a_whole_deal_is_its_cards() {
    let deal = numbered_deal();
    assert_eq!(whole_deal(&deal), deal);
}

#[test]
fn a_deal_of_too_few_or_too_many_cards_is_refused() {
    let mut cards = numbered_deal().to_vec();
    cards.push(0);
    for (count, message) in [
        (51, "solitaire: a deal holds 52 cards: 51"),
        (53, "solitaire: a deal holds 52 cards: 53"),
    ] {
        let failure = failure_of(|| whole_deal(&cards[..count]));
        assert_eq!(failure.message(), message);
    }
}

#[test]
fn a_new_game_of_a_deal_that_repeats_a_card_is_refused() {
    let mut deal = numbered_deal();
    deal[1] = 0;
    assert_eq!(
        failure_of(|| new_game(&deal)).message(),
        "solitaire: a deal holds each of 52 cards once"
    );
}

#[test]
fn a_new_game_of_a_deal_with_a_card_past_the_last_is_refused() {
    for card in [52, 64, u8::MAX] {
        let mut deal = numbered_deal();
        deal[1] = card;
        assert_fails(|| new_game(&deal));
    }
}

#[test]
fn the_bounds_of_a_game() {
    let cases = cases();
    assert_eq!(
        MOVE_COUNT_MAX,
        byte_count(cases.get("moveCountMax")),
        "moves"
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
    assert_eq!(usize::from(RANK_COUNT), RANKS.len(), "ranks");
}

#[test]
fn the_names_of_the_phases() {
    assert_eq!(
        Phase::ALL.map(Phase::name),
        ["ready", "running", "paused", "won"]
    );
}

#[test]
fn each_name_names_its_own() {
    assert_eq!(Suit::ALL.map(Suit::name).map(suit_named), Suit::ALL);
    assert_eq!(
        MoveKind::ALL.map(MoveKind::name).map(move_kind_named),
        MoveKind::ALL
    );
    assert_eq!(
        PileKind::ALL.map(PileKind::name).map(pile_kind_named),
        PileKind::ALL
    );
}

#[test]
fn an_unknown_name_is_refused() {
    for (failure, message) in [
        (
            failure_of(|| suit_named("stars")),
            "solitaire: an unknown suit: stars",
        ),
        (
            failure_of(|| move_kind_named("lift")),
            "solitaire: an unknown move: lift",
        ),
        (
            failure_of(|| pile_kind_named("stock")),
            "solitaire: an unknown pile: stock",
        ),
    ] {
        assert_eq!(failure.message(), message);
    }
}

#[test]
fn the_names_of_the_refusals() {
    assert_eq!(
        PlayRefusal::ALL.map(PlayRefusal::name),
        [
            "ready",
            "running",
            "paused",
            "won",
            "emptySource",
            "stockLeft",
            "notFaceUp",
            "samePile",
            "severalCards",
            "otherSuit",
            "notNext",
            "notKing",
            "doesNotFollow",
            "nothingToUndo",
            "historyFull",
        ]
    );
    assert_eq!(
        StoredRefusal::ALL.map(StoredRefusal::name),
        [
            "invalidShape",
            "outOfBounds",
            "repeatedCard",
            "tooManyMoves",
            "illegalMove",
        ]
    );
}

#[test]
fn the_codes_of_the_moves() {
    for case in cases().get("moveCodes").items() {
        let text = case.get("move").text();
        let code = u16::try_from(byte_count(case.get("code"))).unwrap();
        assert_eq!(move_of(text).code(), code, "{text}");
        assert_eq!(Move::of_code(code), Some(move_of(text)), "{text}");
    }
}

#[test]
fn codes_of_no_move() {
    for case in cases().get("unknownMoveCodes").items() {
        let code = u16::try_from(byte_count(case.get("code"))).unwrap();
        assert_eq!(Move::of_code(code), None, "{}", case.get("name").text());
    }
}

#[test]
fn no_two_codes_name_one_move() {
    for code in 0..=u16::MAX {
        if let Some(made) = Move::of_code(code) {
            assert_eq!(made.code(), code);
        }
    }
}

/// `game` as its caller stores it.
fn stored(game: &Game) -> StoredGame {
    StoredGame {
        deal: doubles(&game.deal),
        moves: game
            .history
            .iter()
            .map(|change| f64::from(change.made.code()))
            .collect(),
        elapsed_ms: game.elapsed_ms,
    }
}

/// `game` with its clock stopped, which is how a stored game reads back.
fn stopped(game: &Game) -> Game {
    Game {
        ticked_at_ms: None,
        ..game.clone()
    }
}

#[test]
fn a_stored_game_reads_back_as_the_game_it_was_with_its_clock_stopped() {
    for table in [
        "stockTurns",
        "foundations",
        "foundationReturns",
        "columns",
        "undone",
        "clocks",
    ] {
        for case in cases().get(table).items() {
            let game = played(case);
            assert_eq!(
                read_stored(&stored(&game)),
                Ok(stopped(&game)),
                "case: {}",
                case.get("name").text()
            );
        }
    }
}

fn edited(edit: &Value, stored: &mut StoredGame) {
    let field = edit.get("field").text();
    let column = match field {
        "elapsedMs" => {
            stored.elapsed_ms = edit.get("value").number();
            return;
        }
        "deal" => &mut stored.deal,
        "moves" => &mut stored.moves,
        unknown => panic!("no field is named {unknown}"),
    };
    if let Some(length) = edit.member("length") {
        column.resize(byte_count(length), 0.0);
    } else {
        column[byte_count(edit.get("index"))] = edit.get("value").number();
    }
}

#[test]
fn refused_stored_games() {
    let started = moved(&start_game("first"), move_of("c0>S"), 0.0).unwrap();
    let game = moved(&started, move_of("stock"), 0.0).unwrap();
    for case in cases().get("storedRefusals").items() {
        let mut stored = stored(&game);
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
fn a_stored_time_that_is_no_number_is_refused() {
    for elapsed_ms in [f64::NAN, f64::INFINITY] {
        let stored = StoredGame {
            elapsed_ms,
            ..stored(&start_game("first"))
        };
        assert_eq!(read_stored(&stored), Err(StoredRefusal::OutOfBounds));
    }
}

/// The game the fixture wins, whose last step wins it.
fn won_game() -> Game {
    let cases = cases();
    let won = cases.get("liftable").items().last().unwrap();
    played(won)
}

#[test]
fn a_stored_game_with_a_move_after_its_win_is_refused() {
    let mut stored = stored(&won_game());
    stored.moves.push(f64::from(move_of("S>c0").code()));
    assert_eq!(read_stored(&stored), Err(StoredRefusal::IllegalMove));
}

/// A stored game of `count` moves that turn the stock through over and over.
fn stored_turns(count: usize) -> StoredGame {
    let turn = f64::from(Move::TurnStock.code());
    let mut pass = vec![turn; STOCK_COUNT_FIRST];
    pass.push(f64::from(Move::TurnWasteOver.code()));
    StoredGame {
        moves: pass.into_iter().cycle().take(count).collect(),
        ..stored(&start_game("first"))
    }
}

/// A running game with every change it holds.
fn full_game() -> Game {
    let read = read_stored(&stored_turns(MOVE_COUNT_MAX)).unwrap();
    resume(&read, 0.0).unwrap()
}

#[test]
fn a_full_history_refuses_a_further_change() {
    let full = full_game();
    assert_eq!(full.history.len(), MOVE_COUNT_MAX);
    assert_eq!(
        moved(&full, Move::TurnStock, 0.0),
        Err(PlayRefusal::HistoryFull)
    );
}

#[test]
fn a_full_history_gives_an_illegal_move_its_own_reason() {
    assert_eq!(
        moved(&full_game(), Move::TurnWasteOver, 0.0),
        Err(PlayRefusal::StockLeft)
    );
}

#[test]
fn an_undo_makes_room_in_a_full_history() {
    let undone = undo(&full_game(), 0.0).unwrap();
    let refilled = moved(&undone, move_of("c0>S"), 0.0).unwrap();
    assert_eq!(refilled.history.len(), MOVE_COUNT_MAX);
}

#[test]
fn refused_calls() {
    for case in cases().get("failures").items() {
        let game = played(case);
        let failing = case.get("failing");
        let failure = failure_of(|| {
            for act in acts_of(failing) {
                let _ = act(&game);
            }
        });
        assert_eq!(
            failure.message(),
            case.get("failure").text(),
            "case: {}",
            case.get("name").text()
        );
    }
}

/// Records of no game, by what is wrong with each.
fn broken_records() -> Vec<(&'static str, GameRecord)> {
    let game = moved(&start_game("first"), move_of("c0>S"), 0.0).unwrap();
    let record = record_of(&game);
    let moves = |moves| GameRecord {
        moves,
        ..record.clone()
    };
    let deal = |deal| GameRecord {
        deal,
        ..record.clone()
    };
    let mut repeated = record.deal.clone();
    repeated[1] = repeated[0];
    vec![
        ("a card missing", deal(record.deal[..51].to_vec())),
        ("a card twice", deal(repeated)),
        ("a code of no move", moves(vec![0])),
        (
            "a move the rules refuse",
            moves(vec![Move::TurnWasteOver.code()]),
        ),
        (
            "more moves than a game holds",
            moves(vec![Move::TurnStock.code(); MOVE_COUNT_MAX + 1]),
        ),
        (
            "a time that is no whole number",
            GameRecord {
                elapsed_ms: 0.5,
                ..record.clone()
            },
        ),
        (
            "a last tick that is no number",
            GameRecord {
                ticked_at_ms: Some(f64::NAN),
                ..record.clone()
            },
        ),
        (
            "a win whose clock runs",
            GameRecord {
                ticked_at_ms: Some(0.0),
                ..record_of(&won_game())
            },
        ),
    ]
}

#[test]
fn a_broken_record_is_refused() {
    for (name, record) in broken_records() {
        println!("case: {name}");
        assert_fails(|| game_of(&record));
    }
}

/// Games no call returns, by what is wrong with each.
fn broken_games() -> Vec<(&'static str, Game)> {
    let game = moved(&start_game("first"), move_of("c0>S"), 0.0).unwrap();
    let elapsed = |elapsed_ms| Game {
        elapsed_ms,
        ..game.clone()
    };
    let ticked_at = |ticked_at_ms| Game {
        ticked_at_ms: Some(ticked_at_ms),
        ..game.clone()
    };
    let overfull = game.history.repeat(MOVE_COUNT_MAX + 1);
    vec![
        ("a time below none", elapsed(-1.0)),
        ("a time that is no whole number", elapsed(0.5)),
        ("a time past its bound", elapsed(ELAPSED_MS_MAX + 1.0)),
        ("a time that is no number", elapsed(f64::NAN)),
        ("a last tick below none", ticked_at(-1.0)),
        ("a last tick that is no whole number", ticked_at(0.5)),
        ("an endless last tick", ticked_at(f64::INFINITY)),
        (
            "more changes than a game holds",
            Game {
                history: overfull,
                ..game.clone()
            },
        ),
        (
            "a win whose clock runs",
            Game {
                ticked_at_ms: Some(0.0),
                ..won_game()
            },
        ),
    ]
}

#[test]
fn a_broken_game_is_refused_by_every_call() {
    for (name, game) in broken_games() {
        println!("case: {name}");
        assert_fails(|| tick(&game, 0.0));
        assert_fails(|| pause(&game, 0.0));
        assert_fails(|| resume(&game, 0.0));
        assert_fails(|| undo(&game, 0.0));
        assert_fails(|| moved(&game, Move::TurnStock, 0.0));
        assert_fails(|| liftable_cards(&game));
    }
}

#[test]
fn an_undo_of_a_change_the_table_does_not_show_is_refused() {
    let history_of = |text: &str| {
        let game = moved(&start_game("first"), move_of(text), 0.0).unwrap();
        game.history
    };
    let untouched = resume(
        &read_stored(&StoredGame {
            elapsed_ms: 1.0,
            ..stored(&start_game("first"))
        })
        .unwrap(),
        0.0,
    )
    .unwrap();
    for text in ["stock", "c0>S", "c2>c1"] {
        println!("move: {text}");
        let mismatched = Game {
            history: history_of(text),
            ..untouched.clone()
        };
        assert_fails(|| undo(&mismatched, 0.0));
    }
}

/// The numbers of a random game: a linear congruential generator's, with the
/// factors of Numerical Recipes.
struct Player {
    state: u32,
}

impl Player {
    fn draw(&mut self, count: usize) -> usize {
        self.state = self
            .state
            .wrapping_mul(1_664_525)
            .wrapping_add(1_013_904_223);
        let drawn: usize = (self.state >> 16).try_into().unwrap();
        drawn.checked_rem(count).unwrap()
    }

    fn is_one_in(&mut self, period: u32) -> bool {
        self.draw(period.try_into().unwrap()) == 0
    }

    fn deal(&mut self) -> Deal {
        let mut cards: Vec<u8> = (0..52).collect();
        let mut deal = Vec::new();
        while !cards.is_empty() {
            let index = self.draw(cards.len());
            deal.push(cards.swap_remove(index));
        }
        deal.try_into().unwrap()
    }

    /// Any move, or mostly one of those the table accepts.
    fn choose(&mut self, table: &Table) -> Move {
        let mut moves = every_move();
        if !self.is_one_in(CARELESS_MOVE_PERIOD) {
            moves.retain(|made| table.played(*made).is_ok());
        }
        if moves.is_empty() {
            return Move::TurnStock;
        }
        let index = self.draw(moves.len());
        moves[index]
    }
}

/// Every move there is, of a run up to one card longer than a suit.
pub fn every_move() -> Vec<Move> {
    let mut sources = vec![Source::Waste];
    sources.extend(Suit::ALL.map(Source::Foundation));
    for column in 0..7 {
        sources.extend((1..=14).map(|card_count| Source::Column { column, card_count }));
    }
    let mut targets: Vec<Target> = Suit::ALL.map(Target::Foundation).to_vec();
    targets.extend((0..7).map(Target::Column));
    let mut moves = vec![Move::TurnStock, Move::TurnWasteOver];
    for source in sources {
        moves.extend(targets.iter().map(|target| Move::Carry {
            source,
            target: *target,
        }));
    }
    moves
}

/// Whether `card` is a rank lower than `last` and of the other color.
fn follows(last: u8, card: u8) -> bool {
    let is_lower = (last % 13).checked_sub(card % 13) == Some(1);
    let is_other_color = (last / 13) % 2 != (card / 13) % 2;
    is_lower && is_other_color
}

/// Checks what every table holds, whatever was played.
fn assert_table(table: &Table) {
    let piles = piles_of(table);
    let mut cards: Vec<u8> = piles.waste.iter().chain(&piles.stock).copied().collect();
    for (suit_index, count) in (0_u8..).zip(piles.foundations) {
        let first = suit_index.checked_mul(13).unwrap();
        cards.extend((0..count).map(|rank| first.checked_add(rank).unwrap()));
    }
    for (index, (column, face_down_count)) in (0_u8..).zip(&piles.columns) {
        assert!(*face_down_count <= index, "face down in {index}: {piles:?}");
        let face_up = &column[usize::from(*face_down_count)..];
        assert_eq!(face_up.is_empty(), column.is_empty(), "a covered column");
        for pair in face_up.windows(2) {
            assert!(follows(pair[0], pair[1]), "a broken run: {column:?}");
        }
        cards.extend(column);
    }
    cards.sort_unstable();
    assert_eq!(cards, numbered_deal(), "every card once");
}

/// How often a random game's moves were accepted and refused.
#[derive(Debug, Default)]
struct Counts {
    accepted: usize,
    refused: usize,
    undone: usize,
    turned_up: usize,
}

fn count_one(count: &mut usize) {
    *count = count.checked_add(1).unwrap();
}

/// Plays one random game, checks it after every step, and undoes it to its deal.
fn random_game(seed: u32, counts: &mut Counts) {
    let mut player = Player { state: seed };
    let deal = player.deal();
    let first = new_game(&deal);
    let mut game = first.clone();
    // The table before each change the game holds, the oldest first.
    let mut tables = Vec::new();
    for _ in 0..RANDOM_MOVE_COUNT {
        let before = game.clone();
        let is_undo = player.is_one_in(UNDO_PERIOD);
        let outcome = if is_undo {
            undo(&game, 0.0)
        } else {
            moved(&game, player.choose(&game.table), 0.0)
        };
        let Ok(next) = outcome else {
            count_one(&mut counts.refused);
            assert_eq!(game, before, "a refused move changes nothing");
            continue;
        };
        if is_undo {
            count_one(&mut counts.undone);
            assert_eq!(Some(next.table), tables.pop(), "an undone move");
        } else {
            count_one(&mut counts.accepted);
            assert_ne!(next.table, game.table, "a move changes the table");
            tables.push(game.table);
        }
        if next.history.last().is_some_and(|change| change.turned_up) {
            count_one(&mut counts.turned_up);
        }
        assert_table(&next.table);
        assert_eq!(next.history.len(), tables.len(), "a change for each move");
        game = next;
        if phase(&game) == Phase::Won {
            return;
        }
    }
    assert_eq!(read_stored(&stored(&game)), Ok(stopped(&game)));
    while !game.history.is_empty() {
        game = undo(&game, 0.0).unwrap();
        assert_eq!(Some(game.table), tables.pop(), "an undone move");
    }
    assert_eq!(stopped(&game), first, "a game undone is its deal");
}

#[test]
fn random_games_keep_the_rules_after_every_move() {
    let mut counts = Counts::default();
    for seed in 0..RANDOM_GAME_COUNT {
        random_game(seed, &mut counts);
    }
    println!("{counts:?}");
    for count in [
        counts.accepted,
        counts.refused,
        counts.undone,
        counts.turned_up,
    ] {
        assert!(count > CARD_COUNT, "too few of a kind: {counts:?}");
    }
}

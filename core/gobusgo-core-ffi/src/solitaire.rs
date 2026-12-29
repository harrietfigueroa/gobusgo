//! Solitaire for Swift and Kotlin. A game crosses as the core's record of it,
//! and one no call returned aborts the app, as does a move of no card or one
//! that names a column past the last.

use gobusgo_core::games::solitaire::{self, Game};
use gobusgo_core::games::solitaire_deal::{self, Attempt};

// The names Swift and Kotlin know these types by, where the core's own name is
// another.
type SolitaireSuit = solitaire::Suit;
type SolitaireSource = solitaire::Source;
type SolitaireTarget = solitaire::Target;
type SolitaireMove = solitaire::Move;
type SolitairePlay = solitaire::Play;
type SolitairePhase = solitaire::Phase;
type SolitaireGame = solitaire::GameRecord;
type SolitaireColumn = solitaire::ColumnPile;
type SolitairePiles = solitaire::Piles;
type SolitaireStoredGame = solitaire::StoredGame;
type SolitairePlayRefusal = solitaire::PlayRefusal;
type SolitaireStoredRefusal = solitaire::StoredRefusal;

/// A suit, in the order of its cards' numbers. A card's number is its suit's
/// place here times `solitaire_rank_count`, plus its rank, from 0 for the ace.
#[uniffi::remote(Enum)]
pub enum SolitaireSuit {
    Spades,
    Hearts,
    Clubs,
    Diamonds,
}

/// Where the cards of a move come from: the top card of the waste or of a
/// foundation, or the last `card_count` cards of the column at an index.
#[uniffi::remote(Enum)]
pub enum SolitaireSource {
    Waste,
    Foundation(SolitaireSuit),
    Column { column: u8, card_count: u8 },
}

/// Where the cards of a move go: a foundation, or the column at an index.
#[uniffi::remote(Enum)]
pub enum SolitaireTarget {
    Foundation(SolitaireSuit),
    Column(u8),
}

/// What a player does with the cards.
#[uniffi::remote(Enum)]
pub enum SolitaireMove {
    TurnStock,
    TurnWasteOver,
    Carry {
        source: SolitaireSource,
        target: SolitaireTarget,
    },
}

/// A move at a time.
#[uniffi::remote(Record)]
pub struct SolitairePlay {
    pub made: SolitaireMove,
    pub now_ms: f64,
}

/// What a game is doing.
#[uniffi::remote(Enum)]
pub enum SolitairePhase {
    Ready,
    Running,
    Paused,
    Won,
}

/// The state of a game: its deal, the code of each move since, the time played,
/// and the time its clock last moved at, `None` while it is stopped. Times are in
/// whole milliseconds.
#[uniffi::remote(Record)]
pub struct SolitaireGame {
    pub deal: Vec<u8>,
    pub moves: Vec<u16>,
    pub elapsed_ms: f64,
    pub ticked_at_ms: Option<f64>,
}

/// A column as a player sees it, its last card on top.
#[uniffi::remote(Record)]
pub struct SolitaireColumn {
    pub face_down_count: u8,
    pub face_up_cards: Vec<u8>,
}

/// The piles of a game as a player sees them: the cards face down by their count
/// alone, the waste with its top card last, and how many cards each suit's
/// foundation holds, from its ace up, in the suits' order.
#[uniffi::remote(Record)]
pub struct SolitairePiles {
    pub columns: Vec<SolitaireColumn>,
    pub waste: Vec<u8>,
    pub stock_count: u8,
    pub foundation_counts: Vec<u8>,
}

/// The fields of a stored game, as the numbers its caller read. Nothing about
/// them is known.
#[uniffi::remote(Record)]
pub struct SolitaireStoredGame {
    pub deal: Vec<f64>,
    pub moves: Vec<f64>,
    pub elapsed_ms: f64,
}

/// Why a game stays as it is.
#[uniffi::remote(Enum)]
pub enum SolitairePlayRefusal {
    Ready,
    Running,
    Paused,
    Won,
    EmptySource,
    StockLeft,
    NotFaceUp,
    SamePile,
    SeveralCards,
    OtherSuit,
    NotNext,
    NotKing,
    DoesNotFollow,
    NothingToUndo,
    HistoryFull,
}

/// Why a stored game is not read back.
#[uniffi::remote(Enum)]
pub enum SolitaireStoredRefusal {
    InvalidShape,
    OutOfBounds,
    RepeatedCard,
    TooManyMoves,
    IllegalMove,
}

/// What one attempt comes to: a deal and the moves that win it, as a game's
/// `moves` holds them, or the seed of the next attempt. `state_count` is how many
/// states of the piles the search visited.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum SolitaireAttempt {
    Proved {
        deal: Vec<u8>,
        solution: Vec<u16>,
        state_count: u32,
    },
    Missed {
        next_seed: u32,
        state_count: u32,
    },
}

/// The next game, or why the game stays as it is.
#[derive(Debug, Clone, PartialEq, uniffi::Enum)]
pub enum SolitairePlayOutcome {
    Accepted { game: SolitaireGame },
    Refused { reason: SolitairePlayRefusal },
}

/// The game a stored one holds, or why it holds none.
#[derive(Debug, Clone, PartialEq, uniffi::Enum)]
pub enum SolitaireStoredOutcome {
    Accepted { game: SolitaireGame },
    Refused { reason: SolitaireStoredRefusal },
}

/// The most attempts a caller makes for one deal.
#[uniffi::export]
#[must_use]
pub const fn solitaire_attempt_count_max() -> u32 {
    solitaire_deal::ATTEMPT_COUNT_MAX
}

/// How many cards a suit has.
#[uniffi::export]
#[must_use]
pub const fn solitaire_rank_count() -> u8 {
    solitaire::RANK_COUNT
}

/// The most a clock moves in one call, in milliseconds.
#[uniffi::export]
#[must_use]
pub const fn solitaire_tick_ms_max() -> f64 {
    solitaire::TICK_MS_MAX
}

/// Makes one attempt at a deal that can be won. One seed always gives one
/// outcome.
#[uniffi::export]
#[must_use]
pub fn solitaire_attempt_deal(seed: u32) -> SolitaireAttempt {
    match solitaire_deal::attempt_deal(seed) {
        Attempt::Proved(proved) => SolitaireAttempt::Proved {
            deal: proved.deal.to_vec(),
            solution: proved.solution.iter().map(|made| made.code()).collect(),
            state_count: proved.state_count,
        },
        Attempt::Missed(miss) => SolitaireAttempt::Missed {
            next_seed: miss.next_seed,
            state_count: miss.state_count,
        },
    }
}

/// The game of a deal, which must hold each card once, before its first change.
#[uniffi::export]
#[must_use]
pub fn solitaire_new_game(deal: &[u8]) -> SolitaireGame {
    let deal = solitaire::whole_deal(deal);
    solitaire::record_of(&solitaire::new_game(&deal))
}

/// The game a stored one holds, its clock stopped, or why it holds none.
#[uniffi::export]
#[must_use]
pub fn solitaire_read_stored(stored: &SolitaireStoredGame) -> SolitaireStoredOutcome {
    match solitaire::read_stored(stored) {
        Ok(game) => SolitaireStoredOutcome::Accepted {
            game: solitaire::record_of(&game),
        },
        Err(reason) => SolitaireStoredOutcome::Refused { reason },
    }
}

/// Whether a game is ready, running, paused, or won.
#[uniffi::export]
#[must_use]
pub fn solitaire_phase(game: &SolitaireGame) -> SolitairePhase {
    solitaire::phase(&solitaire::game_of(game))
}

/// The piles of a game as a player sees them.
#[uniffi::export]
#[must_use]
pub fn solitaire_piles(game: &SolitaireGame) -> SolitairePiles {
    solitaire::piles(&solitaire::game_of(game))
}

/// The number of every card a move can take, with the cards on it: none in a
/// game that is paused or won.
#[uniffi::export]
#[must_use]
pub fn solitaire_liftable_cards(game: &SolitaireGame) -> Vec<u8> {
    solitaire::liftable_cards(&solitaire::game_of(game))
}

/// Plays a move. The first one of a game starts its clock. Its time, as every
/// `now_ms` here, is in milliseconds, from one clock that never goes back.
#[uniffi::export]
#[must_use]
pub fn solitaire_play(game: &SolitaireGame, act: SolitairePlay) -> SolitairePlayOutcome {
    play_outcome(solitaire::play(&solitaire::game_of(game), act))
}

/// Takes back the latest change.
#[uniffi::export]
#[must_use]
pub fn solitaire_undo(game: &SolitaireGame, now_ms: f64) -> SolitairePlayOutcome {
    play_outcome(solitaire::undo(&solitaire::game_of(game), now_ms))
}

/// Moves the clock of a running game.
#[uniffi::export]
#[must_use]
pub fn solitaire_tick(game: &SolitaireGame, now_ms: f64) -> SolitairePlayOutcome {
    play_outcome(solitaire::tick(&solitaire::game_of(game), now_ms))
}

/// Moves the clock of a running game and stops it.
#[uniffi::export]
#[must_use]
pub fn solitaire_pause(game: &SolitaireGame, now_ms: f64) -> SolitairePlayOutcome {
    play_outcome(solitaire::pause(&solitaire::game_of(game), now_ms))
}

/// Starts the clock of a paused game.
#[uniffi::export]
#[must_use]
pub fn solitaire_resume(game: &SolitaireGame, now_ms: f64) -> SolitairePlayOutcome {
    play_outcome(solitaire::resume(&solitaire::game_of(game), now_ms))
}

fn play_outcome(outcome: Result<Game, SolitairePlayRefusal>) -> SolitairePlayOutcome {
    match outcome {
        Ok(game) => SolitairePlayOutcome::Accepted {
            game: solitaire::record_of(&game),
        },
        Err(reason) => SolitairePlayOutcome::Refused { reason },
    }
}

#[cfg(test)]
mod tests {
    // Plays the start of a deal the core proves through the binding and
    // compares each answer with the core's own.
    use gobusgo_core::games::solitaire::{
        self, Game, GameRecord, Move, Phase, Play, PlayRefusal, StoredGame, StoredRefusal,
    };
    use gobusgo_core::games::solitaire_deal::{Attempt, ProvedDeal, attempt_deal};

    use super::{SolitaireAttempt, SolitairePlayOutcome, SolitaireStoredOutcome};

    /// A seed whose deal an attempt proves, and one whose deal it does not.
    const PROVED_SEED: u32 = 7;
    const MISSED_SEED: u32 = 0;
    const TURN: Play = Play {
        made: Move::TurnStock,
        now_ms: 0.0,
    };

    fn proved_deal() -> ProvedDeal {
        let Attempt::Proved(proved) = attempt_deal(PROVED_SEED) else {
            panic!("the seed proves a deal");
        };
        proved
    }

    fn accepted(outcome: SolitairePlayOutcome) -> GameRecord {
        let SolitairePlayOutcome::Accepted { game } = outcome else {
            panic!("the change is accepted, not {outcome:?}");
        };
        game
    }

    fn turned() -> GameRecord {
        let ready = super::solitaire_new_game(&proved_deal().deal);
        accepted(super::solitaire_play(&ready, TURN))
    }

    fn core_turned() -> Game {
        let ready = solitaire::new_game(&proved_deal().deal);
        let Ok(game) = solitaire::play(&ready, TURN) else {
            panic!("the stock turns");
        };
        game
    }

    fn doubles<Number: Into<f64> + Copy>(numbers: &[Number]) -> Vec<f64> {
        numbers.iter().map(|number| (*number).into()).collect()
    }

    #[test]
    fn an_attempt_is_the_core_attempt() {
        let proved = proved_deal();
        let attempt = SolitaireAttempt::Proved {
            deal: proved.deal.to_vec(),
            solution: proved.solution.iter().map(|made| made.code()).collect(),
            state_count: proved.state_count,
        };
        assert_eq!(super::solitaire_attempt_deal(PROVED_SEED), attempt);
    }

    #[test]
    fn a_missed_attempt_gives_the_next_seed() {
        let Attempt::Missed(miss) = attempt_deal(MISSED_SEED) else {
            panic!("the seed proves no deal");
        };
        let attempt = SolitaireAttempt::Missed {
            next_seed: miss.next_seed,
            state_count: miss.state_count,
        };
        assert_eq!(super::solitaire_attempt_deal(MISSED_SEED), attempt);
    }

    #[test]
    fn a_move_is_the_core_move() {
        assert_eq!(turned(), solitaire::record_of(&core_turned()));
    }

    #[test]
    fn an_undo_takes_the_move_back() {
        let undone = accepted(super::solitaire_undo(&turned(), 0.0));
        assert_eq!(undone.moves, Vec::<u16>::new());
    }

    #[test]
    fn a_tick_moves_the_clock() {
        let ticked = accepted(super::solitaire_tick(&turned(), 500.0));
        assert_eq!(ticked.ticked_at_ms, Some(500.0));
    }

    #[test]
    fn a_pause_and_a_resume_are_the_core_ones() {
        let paused = accepted(super::solitaire_pause(&turned(), 250.0));
        let resumed = accepted(super::solitaire_resume(&paused, 900.0));
        let core = solitaire::pause(&core_turned(), 250.0)
            .and_then(|game| solitaire::resume(&game, 900.0));
        assert_eq!(Ok(resumed), core.map(|game| solitaire::record_of(&game)));
    }

    #[test]
    fn a_refused_change_names_its_reason() {
        let refused = SolitairePlayOutcome::Refused {
            reason: PlayRefusal::Running,
        };
        assert_eq!(super::solitaire_resume(&turned(), 0.0), refused);
    }

    #[test]
    fn the_readings_of_a_game_are_the_core_ones() {
        let core = core_turned();
        assert_eq!(super::solitaire_piles(&turned()), solitaire::piles(&core));
        assert_eq!(
            super::solitaire_liftable_cards(&turned()),
            solitaire::liftable_cards(&core)
        );
        assert_eq!(super::solitaire_phase(&turned()), Phase::Running);
    }

    #[test]
    fn the_moves_of_an_attempt_win_its_deal() {
        let proved = proved_deal();
        let codes: Vec<u16> = proved.solution.iter().map(|made| made.code()).collect();
        let read = super::solitaire_read_stored(&StoredGame {
            deal: doubles(&proved.deal),
            moves: doubles(&codes),
            elapsed_ms: 0.0,
        });
        let SolitaireStoredOutcome::Accepted { game } = read else {
            panic!("the game reads back, not {read:?}");
        };
        assert_eq!(super::solitaire_phase(&game), Phase::Won);
    }

    #[test]
    fn a_refused_stored_game_names_its_reason() {
        let read = super::solitaire_read_stored(&StoredGame {
            deal: Vec::new(),
            moves: Vec::new(),
            elapsed_ms: 0.0,
        });
        let refused = SolitaireStoredOutcome::Refused {
            reason: StoredRefusal::InvalidShape,
        };
        assert_eq!(read, refused);
    }
}

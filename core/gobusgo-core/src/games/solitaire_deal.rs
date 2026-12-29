//! The deals of Solitaire, each shuffled from a seed and proved winnable before
//! it is given out.
//!
//! An attempt shuffles one deal and searches for moves that win it. It can end
//! without them, for a deal that cannot be won and for one the search gives up
//! on, so a call makes one attempt and hands back the seed of the next one, and
//! a caller can let other work run between two calls.

use crate::assert;

use super::random::RandomNumbers;
use super::solitaire::{CARD_COUNT, Deal, Move, Table};
pub use super::solitaire_solver::{DEPTH_MAX, STATE_COUNT_MAX};
use super::solitaire_solver::{Search, solve};

/// The most attempts a caller makes for one deal.
///
/// An attempt proves 0.707 of the deals, measured over 141,432 seeds, so all of
/// them miss with a chance of 0.293 to the power of 20, 1 in 46 billion.
pub const ATTEMPT_COUNT_MAX: u32 = 20;

/// A deal and moves that win it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProvedDeal {
    pub deal: Deal,
    /// Moves that win the deal, the first one first, each legal where it is made.
    pub solution: Vec<Move>,
    /// How many states of the piles the search visited.
    pub state_count: u32,
}

/// An attempt that proved no deal.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Miss {
    /// The seed the next attempt takes.
    pub next_seed: u32,
    /// How many states of the piles the search visited.
    pub state_count: u32,
}

/// What one attempt comes to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Attempt {
    Proved(ProvedDeal),
    Missed(Miss),
}

impl Attempt {
    #[must_use]
    pub const fn kind(&self) -> AttemptKind {
        match self {
            Self::Proved(_) => AttemptKind::Proved,
            Self::Missed(_) => AttemptKind::Missed,
        }
    }
}

/// The kind of an attempt's outcome.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AttemptKind {
    Proved,
    Missed,
}

impl AttemptKind {
    pub const ALL: [Self; 2] = [Self::Proved, Self::Missed];

    /// The kind's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Proved => "proved",
            Self::Missed => "missed",
        }
    }
}

struct Shuffle {
    deal: Deal,
    next_seed: u32,
}

/// The deal of `seed`, whether it can be won or not.
#[must_use]
pub fn deal_of(seed: u32) -> Deal {
    shuffle(seed).deal
}

/// Makes one attempt, from `seed`. The same seed always comes to the same
/// outcome.
#[must_use]
#[track_caller]
pub fn attempt_deal(seed: u32) -> Attempt {
    let Shuffle { deal, next_seed } = shuffle(seed);
    let Search {
        solution,
        state_count,
    } = solve(&deal);
    let Some(solution) = solution else {
        return Attempt::Missed(Miss {
            next_seed,
            state_count,
        });
    };
    assert::condition(is_won_by(&deal, &solution), || {
        format!("solitaire deal: the moves found for the seed {seed} do not win its deal")
    });
    Attempt::Proved(ProvedDeal {
        deal,
        solution,
        state_count,
    })
}

fn shuffle(seed: u32) -> Shuffle {
    let mut random = RandomNumbers::new(seed);
    let cards = (0..).take(CARD_COUNT).collect();
    let Ok(deal) = Deal::try_from(random.shuffled(cards)) else {
        assert::unreachable(
            &seed,
            "solitaire deal: a shuffle changed the count of cards",
        );
    };
    Shuffle {
        deal,
        next_seed: random.state(),
    }
}

/// Whether the rules accept each of `moves` from `deal` and the last one wins.
fn is_won_by(deal: &Deal, moves: &[Move]) -> bool {
    let played = moves
        .iter()
        .try_fold(Table::dealt(deal), |table, made| table.played(*made));
    played.is_ok_and(|table| table.is_won())
}

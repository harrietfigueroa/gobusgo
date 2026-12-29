//! A search for moves that win a deal of Solitaire whose every card is known.
//!
//! The waste turns over any number of times, so every card of the waste and the
//! stock can be played at any time. A step of the search is one card or run
//! carried, after as many turns of the stock as bring the card to the top of the
//! waste, and each turn is a move of its own in the solution. The rules play
//! every move, so the search reaches only tables a player can.
//!
//! The search goes on from the most promising step of the latest table and comes
//! back to the others when that ends. It is bounded and leaves out steps that
//! seldom help, so a deal it finds no solution for can still be won. Integers
//! alone order the steps, so a deal gives one search on every platform.

use std::cmp::Reverse;
use std::collections::BTreeSet;

use crate::assert;

use super::card::rank_of;
use super::solitaire::{
    COLUMN_COUNT, Column, Deal, KING_RANK, Move, Source, Suit, Table, Target, follows, is_red,
    suit_of,
};

/// The most states of the piles a search visits.
pub const STATE_COUNT_MAX: u32 = 1_000;

/// The most tables a search holds at once, the deal and one for each step to the
/// latest.
pub const DEPTH_MAX: usize = 150;

/// What a search came to.
pub struct Search {
    /// Moves that win the deal, or `None` where the search found none.
    pub solution: Option<Vec<Move>>,
    /// How many states of the piles it visited, the deal among them.
    pub state_count: u32,
}

/// What a step does, the least promising first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Aim {
    /// Takes a card back from its foundation.
    TakeBack,
    /// Splits a run, so that the card above the cut can go to its foundation.
    SplitRun,
    /// Puts a card of the waste on a column.
    PlayWaste {
        rank: u8,
    },
    EmptyColumn,
    PlaceWasteKing,
    FinishWaste,
    /// Takes a card of a column to its foundation.
    Finish,
    FinishAndTurnUp,
    /// Moves the whole run of a column off its face-down cards.
    TurnUp {
        face_down_count: u8,
    },
}

/// One card or run carried, after `turn_count` turns.
#[derive(Clone, Copy)]
struct Step {
    aim: Aim,
    turn_count: u8,
    source: Source,
    target: Target,
}

/// Cards a step can take.
#[derive(Clone, Copy)]
struct Lift {
    /// The card itself, or the first card of a run.
    card: u8,
    card_count: u8,
    turn_count: u8,
    source: Source,
    left: Left,
}

/// What a lift leaves in the place it takes from.
#[derive(Clone, Copy)]
enum Left {
    /// The rest of the waste or of a foundation.
    Pile,
    /// A column's face-up card, which the lift cuts its run below.
    FaceUp(u8),
    /// A column's face-down cards, or an empty column where the count is 0.
    FaceDown(u8),
}

/// A table on the way of the search, and the steps not yet tried from it, the
/// next one last.
struct Node {
    table: Table,
    untried: Vec<Step>,
    /// How many moves lead to the table.
    move_count: usize,
}

/// The piles without the order of the columns and without how far the stock is
/// turned, since neither changes what can be won. The cards on no foundation and
/// in no column are the waste and the stock.
#[derive(PartialEq, Eq, PartialOrd, Ord)]
struct State {
    foundation_counts: [u8; Suit::ALL.len()],
    columns: [Column; COLUMN_COUNT],
}

/// Searches for moves that win `deal`.
#[track_caller]
pub fn solve(deal: &Deal) -> Search {
    let table = Table::dealt(deal);
    let mut moves = Vec::new();
    let mut nodes = vec![node_of(table, moves.len())];
    let mut visited = BTreeSet::from([state_of(&table)]);
    let mut state_count = 1;
    // Each pass uses up a step of a node or removes a node, and a node is added
    // only for a state not visited before, so the bound on states ends the loop.
    while let Some(node) = nodes.last_mut() {
        let Some(step) = node.untried.pop() else {
            nodes.pop();
            continue;
        };
        moves.truncate(node.move_count);
        let reached = followed(node.table, step, &mut moves);
        if reached.is_won() {
            return Search {
                solution: Some(moves),
                state_count,
            };
        }
        // A table past the depth is not marked as visited, so a shorter way to it
        // is still searched.
        if nodes.len() == DEPTH_MAX {
            continue;
        }
        if !visited.insert(state_of(&reached)) {
            continue;
        }
        if state_count == STATE_COUNT_MAX {
            break;
        }
        state_count = state_count.saturating_add(1);
        nodes.push(node_of(reached, moves.len()));
    }
    Search {
        solution: None,
        state_count,
    }
}

fn node_of(table: Table, move_count: usize) -> Node {
    Node {
        table,
        untried: steps(&table),
        move_count,
    }
}

fn state_of(table: &Table) -> State {
    let mut columns = *table.columns();
    columns.sort_unstable();
    State {
        foundation_counts: Suit::ALL.map(|suit| table.foundation_count(suit)),
        columns,
    }
}

/// The table after `step`, whose moves are added to `moves`.
#[track_caller]
fn followed(table: Table, step: Step, moves: &mut Vec<Move>) -> Table {
    let mut reached = table;
    for _ in 0..step.turn_count {
        let turn = if reached.stock().is_empty() {
            Move::TurnWasteOver
        } else {
            Move::TurnStock
        };
        reached = played(reached, turn);
        moves.push(turn);
    }
    let carry = Move::Carry {
        source: step.source,
        target: step.target,
    };
    moves.push(carry);
    played(reached, carry)
}

#[track_caller]
fn played(table: Table, made: Move) -> Table {
    let Ok(next) = table.played(made) else {
        assert::unreachable(
            &made.code(),
            "solitaire solver: the rules refuse the search's move of the code",
        );
    };
    next
}

/// The steps to try from `table`, the most promising last and, of two alike, the
/// one after fewer turns. A step that takes a settled card to its foundation is
/// the only one, since no win needs the card elsewhere.
fn steps(table: &Table) -> Vec<Step> {
    let mut steps = Vec::new();
    for lift in lifts(table) {
        for target in targets(table, lift) {
            let Some(aim) = aim_of(table, lift, target) else {
                continue;
            };
            let step = Step {
                aim,
                turn_count: lift.turn_count,
                source: lift.source,
                target,
            };
            let is_to_foundation = matches!(target, Target::Foundation(_));
            if is_to_foundation && is_settled(table, lift.card) {
                return vec![step];
            }
            steps.push(step);
        }
    }
    steps.sort_by_key(|step| (step.aim, Reverse(step.turn_count)));
    steps
}

/// Every card or run a step can take: each foundation's top card, each card of
/// the waste and the stock, and each run at the end of a column.
fn lifts(table: &Table) -> Vec<Lift> {
    let mut lifts = Vec::new();
    for suit in Suit::ALL {
        if let Some(card) = table.foundation_card(suit) {
            lifts.push(Lift {
                card,
                card_count: 1,
                turn_count: 0,
                source: Source::Foundation(suit),
                left: Left::Pile,
            });
        }
    }
    for (card, turn_count) in turned_cards(table) {
        lifts.push(Lift {
            card,
            card_count: 1,
            turn_count,
            source: Source::Waste,
            left: Left::Pile,
        });
    }
    for (column, held) in (0..).zip(table.columns()) {
        let mut cards = held.face_up_cards().iter().rev().zip(1..).peekable();
        while let Some((card, card_count)) = cards.next() {
            let left = match cards.peek() {
                Some((above_cut, _)) => Left::FaceUp(**above_cut),
                None => Left::FaceDown(held.face_down_count()),
            };
            lifts.push(Lift {
                card: *card,
                card_count,
                turn_count: 0,
                source: Source::Column { column, card_count },
                left,
            });
        }
    }
    lifts
}

/// Each card of the waste and the stock, with how many turns bring it to the top
/// of the waste.
fn turned_cards(table: &Table) -> Vec<(u8, u8)> {
    let mut cards = Vec::new();
    let mut turn_count: u8 = 0;
    if let Some(card) = table.waste().last() {
        cards.push((*card, turn_count));
    }
    for card in table.stock() {
        turn_count = turn_count.saturating_add(1);
        cards.push((*card, turn_count));
    }
    // Turning the waste over is a turn too.
    turn_count = turn_count.saturating_add(1);
    let under_top = table.waste().iter().rev().skip(1).rev();
    for card in under_top {
        turn_count = turn_count.saturating_add(1);
        cards.push((*card, turn_count));
    }
    cards
}

/// Every pile that takes `lift` by the rules, but only the first empty column,
/// since the others are the same to a king.
fn targets(table: &Table, lift: Lift) -> Vec<Target> {
    let mut targets = Vec::new();
    let is_alone = lift.card_count == 1;
    if is_alone && is_next(table, lift.card) {
        targets.push(Target::Foundation(suit_of(lift.card)));
    }
    let mut takes_king = rank_of(lift.card) == KING_RANK;
    for (column, held) in (0..).zip(table.columns()) {
        let is_taken = match held.cards().last() {
            Some(last) => follows(lift.card, *last),
            None => std::mem::take(&mut takes_king),
        };
        if is_taken {
            targets.push(Target::Column(column));
        }
    }
    targets
}

/// What taking `lift` to `target` does, or `None` for a step the search leaves
/// out.
fn aim_of(table: &Table, lift: Lift, target: Target) -> Option<Aim> {
    let rank = rank_of(lift.card);
    match (lift.source, target) {
        (Source::Foundation(_), _) => {
            if is_settled(table, lift.card) {
                return None;
            }
            Some(Aim::TakeBack)
        }
        (Source::Waste, Target::Foundation(_)) => Some(Aim::FinishWaste),
        (Source::Waste, Target::Column(_)) => {
            if rank == KING_RANK {
                return Some(Aim::PlaceWasteKing);
            }
            Some(Aim::PlayWaste { rank })
        }
        (Source::Column { .. }, Target::Foundation(_)) => match lift.left {
            Left::FaceDown(0) | Left::FaceUp(_) | Left::Pile => Some(Aim::Finish),
            Left::FaceDown(_) => Some(Aim::FinishAndTurnUp),
        },
        (Source::Column { .. }, Target::Column(_)) => match lift.left {
            Left::FaceDown(0) => Some(Aim::EmptyColumn),
            Left::FaceDown(face_down_count) => Some(Aim::TurnUp { face_down_count }),
            Left::FaceUp(card) => is_next(table, card).then_some(Aim::SplitRun),
            Left::Pile => None,
        },
    }
}

/// Whether the foundation of the card's suit takes the card next.
fn is_next(table: &Table, card: u8) -> bool {
    table.foundation_count(suit_of(card)) == rank_of(card)
}

/// Whether no win needs `card` in a column, once its foundation can hold it: the
/// two cards that go on it, and those of its color that go on them, are each on
/// their foundation or the next one it takes.
fn is_settled(table: &Table, card: u8) -> bool {
    Suit::ALL.into_iter().all(|suit| {
        let is_same_color = is_red(suit.card_first()) == is_red(card);
        let rank_lead = if is_same_color { 2 } else { 1 };
        table.foundation_count(suit).saturating_add(rank_lead) >= rank_of(card)
    })
}

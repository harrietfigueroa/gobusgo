//! The cards of a deck.
//!
//! A card is a number from 0 to 51: 13 times its suit's place, plus its rank, from
//! 0 for the ace to 12 for the king.

/// How many cards a deck has.
pub const CARD_COUNT: usize = 52;

/// How many cards a suit has, so a card's rank is what is left of its number
/// after its suit's place times this.
pub const RANK_COUNT: u8 = 13;

pub(super) const fn rank_of(card: u8) -> u8 {
    card % RANK_COUNT
}

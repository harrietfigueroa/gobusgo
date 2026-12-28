//! The rules of Solitaire: Klondike, one card turned at a time, the waste turned
//! over any number of times.
//!
//! A game is a value: each function takes the game and what the player did, and
//! returns the next game or why there is none.
//!
//! A card is a number from 0 to 51: 13 times its suit's place in `Suit::ALL`,
//! plus its rank, from 0 for the ace to 12 for the king. The clock moves only by
//! the times passed in, which come from one clock that never goes back. A `Table`
//! holds the piles alone and is made by a deal and by moves, so its piles always
//! hold each card once.

use std::str::FromStr;

use crate::assert::{self, number_text};

/// How many cards a deal has.
pub const CARD_COUNT: usize = 52;

/// How many columns a table has.
pub const COLUMN_COUNT: usize = 7;

/// The most changes a game holds. A change past it is refused.
pub const MOVE_COUNT_MAX: usize = 20_000;

/// The most a clock moves at once, in milliseconds, so the time a device sleeps
/// counts for no more. A clock ticked less often runs slow.
pub const TICK_MS_MAX: f64 = 2_000.0;

/// The most time a game counts, a hundred hours, where its clock stands.
pub const ELAPSED_MS_MAX: f64 = 360_000_000.0;

/// How many cards a suit has, so a card's rank is what is left of its number
/// after its suit's place times this.
pub const RANK_COUNT: u8 = 13;
pub(super) const KING_RANK: u8 = RANK_COUNT - 1;
/// A bit for each card, by its number.
const EVERY_CARD: u64 = (1 << CARD_COUNT) - 1;

/// The most cards a run has, king to ace.
const RUN_CARD_COUNT_MAX: usize = 13;
/// The most cards a column has, the last column's six face-down ones and a run.
const COLUMN_CARD_COUNT_MAX: usize = 19;
/// The cards the columns of a deal leave for the stock.
const DECK_CARD_COUNT_MAX: usize = 24;

const STOCK_NUMBER: u8 = 0;
const WASTE_NUMBER: u8 = 1;
const FOUNDATION_NUMBER_FIRST: u8 = 2;
const COLUMN_NUMBER_FIRST: u8 = 6;
const COLUMN_NUMBER_LAST: u8 = 12;
const PLACE_BIT_COUNT: u8 = 4;
const PLACE_BITS: u8 = 0b1111;

/// The cards of a game in the order they are dealt, which fills the first column
/// from its bottom, then each next one, and leaves the rest as the stock, its
/// first card turned first.
pub type Deal = [u8; CARD_COUNT];

/// A suit.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Suit {
    Spades,
    Hearts,
    Clubs,
    Diamonds,
}

impl Suit {
    /// The suits in the order of their cards' numbers.
    pub const ALL: [Self; 4] = [Self::Spades, Self::Hearts, Self::Clubs, Self::Diamonds];

    const fn number(self) -> u8 {
        match self {
            Self::Spades => 0,
            Self::Hearts => 1,
            Self::Clubs => 2,
            Self::Diamonds => 3,
        }
    }

    /// The suit's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Spades => "spades",
            Self::Hearts => "hearts",
            Self::Clubs => "clubs",
            Self::Diamonds => "diamonds",
        }
    }

    /// The number of the suit's ace.
    pub(super) const fn card_first(self) -> u8 {
        self.number().saturating_mul(RANK_COUNT)
    }

    fn numbered(number: u8) -> Option<Self> {
        Self::ALL.into_iter().find(|suit| suit.number() == number)
    }
}

/// The suit `name` names, which must be one of the suits' names.
#[must_use]
#[track_caller]
pub fn suit_named(name: &str) -> Suit {
    match name {
        "spades" => Suit::Spades,
        "hearts" => Suit::Hearts,
        "clubs" => Suit::Clubs,
        "diamonds" => Suit::Diamonds,
        _ => assert::unreachable(&name, "solitaire: an unknown suit"),
    }
}

/// The kind of a pile a move takes cards from or puts cards on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PileKind {
    Waste,
    Foundation,
    Column,
}

impl PileKind {
    pub const ALL: [Self; 3] = [Self::Waste, Self::Foundation, Self::Column];

    /// The kind's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Waste => "waste",
            Self::Foundation => "foundation",
            Self::Column => "column",
        }
    }
}

/// The kind of a pile `name` names, which must be one of the kinds' names.
#[must_use]
#[track_caller]
pub fn pile_kind_named(name: &str) -> PileKind {
    match name {
        "waste" => PileKind::Waste,
        "foundation" => PileKind::Foundation,
        "column" => PileKind::Column,
        _ => assert::unreachable(&name, "solitaire: an unknown pile"),
    }
}

/// Where the cards of a move come from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    /// The waste's top card.
    Waste,
    /// A foundation's top card.
    Foundation(Suit),
    /// The last `card_count` cards of a column, at least one.
    Column { column: u8, card_count: u8 },
}

impl Source {
    const fn place(self) -> Place {
        match self {
            Self::Waste => Place::Waste,
            Self::Foundation(suit) => Place::Foundation(suit),
            Self::Column { column, .. } => Place::Column(column),
        }
    }

    const fn card_count(self) -> u8 {
        match self {
            Self::Waste | Self::Foundation(_) => 1,
            Self::Column { card_count, .. } => card_count,
        }
    }
}

/// Where the cards of a move go.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Target {
    Foundation(Suit),
    /// A column by its index.
    Column(u8),
}

impl Target {
    const fn place(self) -> Place {
        match self {
            Self::Foundation(suit) => Place::Foundation(suit),
            Self::Column(column) => Place::Column(column),
        }
    }
}

/// The kind of a move.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MoveKind {
    TurnStock,
    TurnWasteOver,
    Carry,
}

impl MoveKind {
    pub const ALL: [Self; 3] = [Self::TurnStock, Self::TurnWasteOver, Self::Carry];

    /// The kind's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::TurnStock => "turnStock",
            Self::TurnWasteOver => "turnWasteOver",
            Self::Carry => "carry",
        }
    }
}

/// The kind of a move `name` names, which must be one of the kinds' names.
#[must_use]
#[track_caller]
pub fn move_kind_named(name: &str) -> MoveKind {
    match name {
        "turnStock" => MoveKind::TurnStock,
        "turnWasteOver" => MoveKind::TurnWasteOver,
        "carry" => MoveKind::Carry,
        _ => assert::unreachable(&name, "solitaire: an unknown move"),
    }
}

/// What a player does with the cards.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Move {
    /// Turns the stock's next card onto the waste.
    TurnStock,
    /// Turns the whole waste over, which makes it the stock again.
    TurnWasteOver,
    /// Takes cards from the top of one pile to another.
    Carry { source: Source, target: Target },
}

impl Move {
    /// The number a stored game holds for the move: the count of its cards in the
    /// high byte, then four bits for the pile they come from and four for the one
    /// they go to. A stored game outlives a release, so a move keeps its number.
    #[must_use]
    pub fn code(self) -> u16 {
        let (card_count, source, target) = match self {
            Self::TurnStock => (1, STOCK_NUMBER, WASTE_NUMBER),
            Self::TurnWasteOver => (1, WASTE_NUMBER, STOCK_NUMBER),
            Self::Carry { source, target } => (
                source.card_count(),
                source.place().number(),
                target.place().number(),
            ),
        };
        let places = (source << PLACE_BIT_COUNT) | target;
        u16::from_be_bytes([card_count, places])
    }

    /// The move whose number `code` is, or `None` where it is no move's.
    #[must_use]
    pub fn of_code(code: u16) -> Option<Self> {
        let [card_count, places] = code.to_be_bytes();
        let made = match (places >> PLACE_BIT_COUNT, places & PLACE_BITS) {
            (STOCK_NUMBER, WASTE_NUMBER) => Self::TurnStock,
            (WASTE_NUMBER, STOCK_NUMBER) => Self::TurnWasteOver,
            (source, target) => Self::Carry {
                source: match Place::of_number(source)? {
                    Place::Waste => Source::Waste,
                    Place::Foundation(suit) => Source::Foundation(suit),
                    Place::Column(column) => Source::Column { column, card_count },
                },
                target: match Place::of_number(target)? {
                    Place::Waste => return None,
                    Place::Foundation(suit) => Target::Foundation(suit),
                    Place::Column(column) => Target::Column(column),
                },
            },
        };
        let is_canonical = card_count != 0 && made.code() == code;
        is_canonical.then_some(made)
    }
}

/// A pile that a move takes cards from or puts cards on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Place {
    Waste,
    Foundation(Suit),
    Column(u8),
}

impl Place {
    #[track_caller]
    fn number(self) -> u8 {
        match self {
            Self::Waste => WASTE_NUMBER,
            Self::Foundation(suit) => FOUNDATION_NUMBER_FIRST.saturating_add(suit.number()),
            Self::Column(column) => {
                let number = COLUMN_NUMBER_FIRST.saturating_add(column);
                if number > COLUMN_NUMBER_LAST {
                    unknown_column(column);
                }
                number
            }
        }
    }

    fn of_number(number: u8) -> Option<Self> {
        if number == WASTE_NUMBER {
            return Some(Self::Waste);
        }
        if (COLUMN_NUMBER_FIRST..=COLUMN_NUMBER_LAST).contains(&number) {
            return number.checked_sub(COLUMN_NUMBER_FIRST).map(Self::Column);
        }
        let suit_number = number.checked_sub(FOUNDATION_NUMBER_FIRST)?;
        Suit::numbered(suit_number).map(Self::Foundation)
    }
}

/// Why a game stays as it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlayRefusal {
    /// The game waits for its first change.
    Ready,
    /// The clock runs already.
    Running,
    /// The game is paused already, or takes no change while it is paused.
    Paused,
    /// The game is won, which ends it.
    Won,
    /// The pile the move takes from holds no card.
    EmptySource,
    /// The waste turns over only once the stock is empty.
    StockLeft,
    /// The move takes more cards than the column has face up.
    NotFaceUp,
    /// The cards lie on that pile already.
    SamePile,
    /// A foundation takes one card at a time.
    SeveralCards,
    /// The foundation is another suit's.
    OtherSuit,
    /// The foundation takes another rank next.
    NotNext,
    /// An empty column takes a king alone, or a run a king leads.
    NotKing,
    /// The column takes a card a rank lower than its last and of the other color.
    DoesNotFollow,
    /// The game is at its deal.
    NothingToUndo,
    /// The game holds `MOVE_COUNT_MAX` changes.
    HistoryFull,
}

impl PlayRefusal {
    pub const ALL: [Self; 15] = [
        Self::Ready,
        Self::Running,
        Self::Paused,
        Self::Won,
        Self::EmptySource,
        Self::StockLeft,
        Self::NotFaceUp,
        Self::SamePile,
        Self::SeveralCards,
        Self::OtherSuit,
        Self::NotNext,
        Self::NotKing,
        Self::DoesNotFollow,
        Self::NothingToUndo,
        Self::HistoryFull,
    ];

    /// The refusal's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Ready => "ready",
            Self::Running => "running",
            Self::Paused => "paused",
            Self::Won => "won",
            Self::EmptySource => "emptySource",
            Self::StockLeft => "stockLeft",
            Self::NotFaceUp => "notFaceUp",
            Self::SamePile => "samePile",
            Self::SeveralCards => "severalCards",
            Self::OtherSuit => "otherSuit",
            Self::NotNext => "notNext",
            Self::NotKing => "notKing",
            Self::DoesNotFollow => "doesNotFollow",
            Self::NothingToUndo => "nothingToUndo",
            Self::HistoryFull => "historyFull",
        }
    }
}

/// Up to `CAPACITY` cards in a pile, the lowest first. The slots past them hold
/// 0, so two equal piles are equal values.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Cards<const CAPACITY: usize> {
    slots: [u8; CAPACITY],
    count: u8,
}

impl<const CAPACITY: usize> Cards<CAPACITY> {
    #[track_caller]
    fn of<'cards>(cards: impl IntoIterator<Item = &'cards u8>) -> Self {
        let mut held = Self {
            slots: [0; CAPACITY],
            count: 0,
        };
        for card in cards {
            let Some(slot) = held.slots.get_mut(usize::from(held.count)) else {
                assert::unreachable(card, "solitaire: a pile has no room for the card");
            };
            *slot = *card;
            held.count = held.count.saturating_add(1);
        }
        held
    }

    fn held(&self) -> &[u8] {
        cut(&self.slots, self.count).0
    }
}

type Run = Cards<RUN_CARD_COUNT_MAX>;

/// The cards of a column, the face-down ones first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Column {
    cards: Cards<COLUMN_CARD_COUNT_MAX>,
    face_down_count: u8,
}

impl Column {
    /// Every card, from the bottom of the column to its last.
    #[must_use]
    pub fn cards(&self) -> &[u8] {
        self.cards.held()
    }

    /// How many of the first cards are face down.
    #[must_use]
    pub const fn face_down_count(&self) -> u8 {
        self.face_down_count
    }

    /// The face-up cards, each a rank lower than the one before it and of the
    /// other color.
    #[must_use]
    pub fn face_up_cards(&self) -> &[u8] {
        cut(self.cards(), self.face_down_count).1
    }

    /// The column with its last card face up.
    const fn uncovered(self) -> Self {
        let is_covered = self.face_down_count == self.cards.count;
        if is_covered {
            return Self {
                face_down_count: self.face_down_count.saturating_sub(1),
                ..self
            };
        }
        self
    }
}

/// The piles of a game. It holds every card in place, so a copy allocates
/// nothing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Table {
    columns: [Column; COLUMN_COUNT],
    /// The waste from its bottom to its top, then the stock from the next card it
    /// turns to its last.
    deck: Cards<DECK_CARD_COUNT_MAX>,
    waste_count: u8,
    foundation_counts: [u8; Suit::ALL.len()],
}

impl Table {
    /// The table of a deal, which must hold each card once.
    #[must_use]
    #[track_caller]
    pub fn dealt(deal: &Deal) -> Self {
        assert_deal(deal);
        let mut rest: &[u8] = deal;
        let columns = [0, 1, 2, 3, 4, 5, 6].map(|face_down_count: u8| {
            let (cards, after) = cut(rest, face_down_count.saturating_add(1));
            rest = after;
            Column {
                cards: Cards::of(cards),
                face_down_count,
            }
        });
        Self {
            columns,
            deck: Cards::of(rest),
            waste_count: 0,
            foundation_counts: [0; Suit::ALL.len()],
        }
    }

    /// The columns, the first one first.
    #[must_use]
    pub const fn columns(&self) -> &[Column; COLUMN_COUNT] {
        &self.columns
    }

    /// The waste, its top card last.
    #[must_use]
    pub fn waste(&self) -> &[u8] {
        cut(self.deck.held(), self.waste_count).0
    }

    /// The stock, the card it turns next first.
    #[must_use]
    pub fn stock(&self) -> &[u8] {
        cut(self.deck.held(), self.waste_count).1
    }

    /// How many cards a suit's foundation holds, from its ace up.
    #[must_use]
    pub const fn foundation_count(&self, suit: Suit) -> u8 {
        let [spades, hearts, clubs, diamonds] = self.foundation_counts;
        match suit {
            Suit::Spades => spades,
            Suit::Hearts => hearts,
            Suit::Clubs => clubs,
            Suit::Diamonds => diamonds,
        }
    }

    /// Whether every card is on its foundation.
    #[must_use]
    pub fn is_won(&self) -> bool {
        self.foundation_counts
            .iter()
            .all(|count| *count == RANK_COUNT)
    }

    /// The table after a move, which turns up a face-down card it leaves last in
    /// its column. A move must take at least one card, and name columns that are
    /// on the table.
    ///
    /// # Errors
    ///
    /// The rule the move breaks.
    #[track_caller]
    pub fn played(&self, made: Move) -> Result<Self, PlayRefusal> {
        assert_move(made);
        if self.is_won() {
            return Err(PlayRefusal::Won);
        }
        match made {
            Move::TurnStock => {
                if self.stock().is_empty() {
                    return Err(PlayRefusal::EmptySource);
                }
                Ok(Self {
                    waste_count: self.waste_count.saturating_add(1),
                    ..*self
                })
            }
            Move::TurnWasteOver => {
                if !self.stock().is_empty() {
                    return Err(PlayRefusal::StockLeft);
                }
                if self.waste().is_empty() {
                    return Err(PlayRefusal::EmptySource);
                }
                Ok(Self {
                    waste_count: 0,
                    ..*self
                })
            }
            Move::Carry { source, target } => {
                let card_count = source.card_count();
                let run = self.lifted(source.place(), card_count)?;
                if source.place() == target.place() {
                    return Err(PlayRefusal::SamePile);
                }
                self.check_target(target, &run)?;
                let left = self.without(source.place(), card_count).uncovered(source);
                Ok(left.with(target.place(), &run))
            }
        }
    }

    /// The table before `change`, which must be the last one played.
    #[must_use]
    #[track_caller]
    pub fn undone(&self, change: Change) -> Self {
        let before = match change.made {
            Move::TurnStock => Self {
                waste_count: self.waste_count.saturating_sub(1),
                ..*self
            },
            Move::TurnWasteOver => Self {
                waste_count: self.deck.count,
                ..*self
            },
            Move::Carry { source, target } => {
                let card_count = source.card_count();
                let Ok(run) = self.lifted(target.place(), card_count) else {
                    assert::unreachable(
                        &card_count,
                        "solitaire: an undone move left fewer cards on its target",
                    );
                };
                let left = self.without(target.place(), card_count);
                let covered = if change.turned_up {
                    left.covered(source)
                } else {
                    left
                };
                covered.with(source.place(), &run)
            }
        };
        assert::condition(before.played(change.made) == Ok(*self), || {
            format!("solitaire: the table does not follow from {change:?}")
        });
        before
    }

    #[track_caller]
    fn column(&self, column: u8) -> &Column {
        let Some(held) = self.columns.get(usize::from(column)) else {
            unknown_column(column);
        };
        held
    }

    fn face_down_count(&self) -> u8 {
        self.columns.iter().map(Column::face_down_count).sum()
    }

    /// The top card of a suit's foundation.
    pub(super) fn foundation_card(&self, suit: Suit) -> Option<u8> {
        let rank = self.foundation_count(suit).checked_sub(1)?;
        Some(suit.card_first().saturating_add(rank))
    }

    /// The last `card_count` cards of a pile, which is 1 for the waste and a
    /// foundation.
    #[track_caller]
    fn lifted(&self, place: Place, card_count: u8) -> Result<Run, PlayRefusal> {
        let top_card = match place {
            Place::Waste => self.waste().last().copied(),
            Place::Foundation(suit) => self.foundation_card(suit),
            Place::Column(column) => {
                let column = self.column(column);
                if column.cards().is_empty() {
                    return Err(PlayRefusal::EmptySource);
                }
                let face_up = column.face_up_cards();
                let start = face_up.len().checked_sub(usize::from(card_count));
                let run = start.and_then(|start| face_up.get(start..));
                return run.map(Run::of).ok_or(PlayRefusal::NotFaceUp);
            }
        };
        top_card
            .map(|card| Run::of(&[card]))
            .ok_or(PlayRefusal::EmptySource)
    }

    /// Checks that `target` takes `run`.
    #[track_caller]
    fn check_target(&self, target: Target, run: &Run) -> Result<(), PlayRefusal> {
        let Some(card) = run.held().first().copied() else {
            assert::unreachable(&run.count, "solitaire: a run holds a card");
        };
        match target {
            Target::Foundation(suit) => {
                if run.count != 1 {
                    return Err(PlayRefusal::SeveralCards);
                }
                if suit_number_of(card) != suit.number() {
                    return Err(PlayRefusal::OtherSuit);
                }
                if rank_of(card) != self.foundation_count(suit) {
                    return Err(PlayRefusal::NotNext);
                }
                Ok(())
            }
            Target::Column(column) => match self.column(column).cards().last() {
                None => {
                    if rank_of(card) != KING_RANK {
                        return Err(PlayRefusal::NotKing);
                    }
                    Ok(())
                }
                Some(last) => {
                    if follows(card, *last) {
                        return Ok(());
                    }
                    Err(PlayRefusal::DoesNotFollow)
                }
            },
        }
    }

    /// The table without the last `card_count` cards of a pile that `lifted`
    /// gave.
    fn without(&self, place: Place, card_count: u8) -> Self {
        match place {
            Place::Waste => {
                let waste_count = self.waste_count.saturating_sub(card_count);
                let left = cut(self.waste(), waste_count).0;
                Self {
                    deck: Cards::of(left.iter().chain(self.stock())),
                    waste_count,
                    ..*self
                }
            }
            Place::Foundation(suit) => {
                let count = self.foundation_count(suit);
                self.with_foundation(suit, count.saturating_sub(card_count))
            }
            Place::Column(column) => self.with_column(column, |held| {
                let count = held.cards.count.saturating_sub(card_count);
                Column {
                    cards: Cards::of(cut(held.cards(), count).0),
                    ..held
                }
            }),
        }
    }

    /// The table with `run` on top of a pile.
    fn with(&self, place: Place, run: &Run) -> Self {
        match place {
            Place::Waste => {
                let waste = self.waste().iter().chain(run.held());
                Self {
                    deck: Cards::of(waste.chain(self.stock())),
                    waste_count: self.waste_count.saturating_add(run.count),
                    ..*self
                }
            }
            Place::Foundation(suit) => {
                let count = self.foundation_count(suit);
                self.with_foundation(suit, count.saturating_add(run.count))
            }
            Place::Column(column) => self.with_column(column, |held| Column {
                cards: Cards::of(held.cards().iter().chain(run.held())),
                ..held
            }),
        }
    }

    fn with_foundation(&self, suit: Suit, count: u8) -> Self {
        let foundation_counts = Suit::ALL.map(|each| {
            if each == suit {
                return count;
            }
            self.foundation_count(each)
        });
        Self {
            foundation_counts,
            ..*self
        }
    }

    /// The table with the column at an index changed.
    fn with_column(&self, column: u8, change: impl FnOnce(Column) -> Column) -> Self {
        let mut table = *self;
        if let Some(held) = table.columns.get_mut(usize::from(column)) {
            *held = change(*held);
        }
        table
    }

    /// The table with the last card of the column a move took from face up.
    fn uncovered(&self, source: Source) -> Self {
        match source {
            Source::Waste | Source::Foundation(_) => *self,
            Source::Column { column, .. } => self.with_column(column, Column::uncovered),
        }
    }

    /// The table with the last card of the column a move took from face down.
    fn covered(&self, source: Source) -> Self {
        match source {
            Source::Waste | Source::Foundation(_) => *self,
            Source::Column { column, .. } => self.with_column(column, |held| Column {
                face_down_count: held.cards.count,
                ..held
            }),
        }
    }
}

/// A move that was played, with what an undo needs beside it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Change {
    pub made: Move,
    /// Whether the move turned up a face-down card.
    pub turned_up: bool,
}

/// The state of a game.
#[derive(Debug, Clone, PartialEq)]
pub struct Game {
    pub deal: Deal,
    /// The piles, which follow from the deal and the history.
    pub table: Table,
    /// Every change since the deal, the oldest first.
    pub history: Vec<Change>,
    /// The time played, in whole milliseconds.
    pub elapsed_ms: f64,
    /// The time the clock last moved at, in whole milliseconds, or `None` while
    /// it is stopped.
    pub ticked_at_ms: Option<f64>,
}

/// What a game is doing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase {
    /// The game is at its deal with no time played, and its first change starts
    /// the clock.
    Ready,
    Running,
    Paused,
    Won,
}

impl Phase {
    pub const ALL: [Self; 4] = [Self::Ready, Self::Running, Self::Paused, Self::Won];

    /// The phase's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Ready => "ready",
            Self::Running => "running",
            Self::Paused => "paused",
            Self::Won => "won",
        }
    }
}

/// A move at a time.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Play {
    pub made: Move,
    pub now_ms: f64,
}

/// The fields of a stored game, as the numbers its caller read. Nothing about
/// them is known: a column can have any length, and a number can be any double.
#[derive(Debug, Clone, PartialEq)]
pub struct StoredGame {
    pub deal: Vec<f64>,
    /// The code of each change's move, the oldest first.
    pub moves: Vec<f64>,
    pub elapsed_ms: f64,
}

/// Why a stored game is not read back.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StoredRefusal {
    /// The deal has fewer or more cards than a deck.
    InvalidShape,
    /// A number is not a whole one within its bounds, or no move's code.
    OutOfBounds,
    /// The deal holds a card twice.
    RepeatedCard,
    /// There are more moves than `MOVE_COUNT_MAX`.
    TooManyMoves,
    /// The rules refuse a move.
    IllegalMove,
}

impl StoredRefusal {
    pub const ALL: [Self; 5] = [
        Self::InvalidShape,
        Self::OutOfBounds,
        Self::RepeatedCard,
        Self::TooManyMoves,
        Self::IllegalMove,
    ];

    /// The refusal's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::InvalidShape => "invalidShape",
            Self::OutOfBounds => "outOfBounds",
            Self::RepeatedCard => "repeatedCard",
            Self::TooManyMoves => "tooManyMoves",
            Self::IllegalMove => "illegalMove",
        }
    }
}

/// A game as a caller holds it between two calls: what its piles and its history
/// follow from, and its clock.
#[derive(Debug, Clone, PartialEq)]
pub struct GameRecord {
    pub deal: Vec<u8>,
    /// The code of each change's move, the oldest first.
    pub moves: Vec<u16>,
    pub elapsed_ms: f64,
    pub ticked_at_ms: Option<f64>,
}

/// A column as a player sees it: its face-down cards by their count alone.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ColumnPile {
    pub face_down_count: u8,
    /// The face-up cards, the last one on top.
    pub face_up_cards: Vec<u8>,
}

/// The piles of a game as a player sees them. No card that is face down is in
/// them but by its count.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Piles {
    /// The columns, the first one first.
    pub columns: Vec<ColumnPile>,
    /// The waste, its top card last.
    pub waste: Vec<u8>,
    pub stock_count: u8,
    /// How many cards each foundation holds, from its ace up, in the order of
    /// `Suit::ALL`.
    pub foundation_counts: Vec<u8>,
}

/// `cards` as a deal, which must hold each card once.
#[must_use]
#[track_caller]
pub fn whole_deal(cards: &[u8]) -> Deal {
    let Ok(deal) = Deal::try_from(cards) else {
        assert::unreachable(
            &cards.len(),
            &format!("solitaire: a deal holds {CARD_COUNT} cards"),
        );
    };
    assert_deal(&deal);
    deal
}

/// The game of a deal before its first change. The deal must hold each card
/// once.
#[must_use]
#[track_caller]
pub fn new_game(deal: &Deal) -> Game {
    Game {
        deal: *deal,
        table: Table::dealt(deal),
        history: Vec::new(),
        elapsed_ms: 0.0,
        ticked_at_ms: None,
    }
}

/// What a caller holds of `game`.
#[must_use]
pub fn record_of(game: &Game) -> GameRecord {
    GameRecord {
        deal: game.deal.to_vec(),
        moves: game
            .history
            .iter()
            .map(|change| change.made.code())
            .collect(),
        elapsed_ms: game.elapsed_ms,
        ticked_at_ms: game.ticked_at_ms,
    }
}

/// The game whose record `record` is. Its moves are played again from its deal,
/// so its piles follow the rules whatever the caller changed, and a record no
/// game has is a programmer error.
#[must_use]
#[track_caller]
pub fn game_of(record: &GameRecord) -> Game {
    let deal = whole_deal(&record.deal);
    assert_change_count(record.moves.len());
    let codes = record.moves.iter().copied().map(Ok);
    let game = match replayed(&deal, codes) {
        Ok(game) => Game {
            elapsed_ms: record.elapsed_ms,
            ticked_at_ms: record.ticked_at_ms,
            ..game
        },
        Err(refusal) => assert::unreachable(
            &refusal.name(),
            "solitaire: a game's moves do not follow from its deal",
        ),
    };
    assert_game(&game);
    game
}

/// The piles of `game` as a player sees them.
#[must_use]
pub fn piles(game: &Game) -> Piles {
    let table = &game.table;
    Piles {
        columns: table.columns.iter().map(column_pile).collect(),
        waste: table.waste().to_vec(),
        stock_count: table.deck.count.saturating_sub(table.waste_count),
        foundation_counts: table.foundation_counts.to_vec(),
    }
}

fn column_pile(column: &Column) -> ColumnPile {
    ColumnPile {
        face_down_count: column.face_down_count,
        face_up_cards: column.face_up_cards().to_vec(),
    }
}

/// Whether `game` is ready, running, paused, or won.
#[must_use]
pub fn phase(game: &Game) -> Phase {
    if game.table.is_won() {
        return Phase::Won;
    }
    if game.ticked_at_ms.is_some() {
        return Phase::Running;
    }
    let is_unplayed = game.elapsed_ms == 0.0;
    if game.history.is_empty() && is_unplayed {
        return Phase::Ready;
    }
    Phase::Paused
}

/// Every card a move can take, with the cards on it: the waste's top card, each
/// foundation's, and the face-up cards of each column, in that order. A game that
/// is paused or won has none.
#[must_use]
#[track_caller]
pub fn liftable_cards(game: &Game) -> Vec<u8> {
    assert_game(game);
    match phase(game) {
        Phase::Paused | Phase::Won => Vec::new(),
        Phase::Ready | Phase::Running => {
            let table = &game.table;
            let waste_card = table.waste().last().copied();
            let foundation_cards = Suit::ALL
                .into_iter()
                .filter_map(|suit| table.foundation_card(suit));
            let column_cards = table.columns().iter().flat_map(Column::face_up_cards);
            waste_card
                .into_iter()
                .chain(foundation_cards)
                .chain(column_cards.copied())
                .collect()
        }
    }
}

/// Plays a move, which must take at least one card and name columns that are on
/// the table. The first one of a game starts its clock, and the one that wins it
/// stops the clock.
///
/// # Errors
///
/// The game is paused or won, the move breaks a rule, or the game holds
/// `MOVE_COUNT_MAX` changes.
#[track_caller]
pub fn play(game: &Game, act: Play) -> Result<Game, PlayRefusal> {
    assert_move(act.made);
    let mut next = match phase(game) {
        Phase::Ready => started(game, act.now_ms),
        Phase::Running | Phase::Paused | Phase::Won => tick(game, act.now_ms)?,
    };
    let change = followed(&mut next.table, act.made)?;
    if next.history.len() >= MOVE_COUNT_MAX {
        return Err(PlayRefusal::HistoryFull);
    }
    next.history.push(change);
    if next.table.is_won() {
        next.ticked_at_ms = None;
    }
    Ok(next)
}

/// Takes back the latest change. The time played stays, at the deal too.
///
/// # Errors
///
/// The game is paused or won, or is at its deal.
#[track_caller]
pub fn undo(game: &Game, now_ms: f64) -> Result<Game, PlayRefusal> {
    let mut next = match tick(game, now_ms) {
        Err(PlayRefusal::Ready) => return Err(PlayRefusal::NothingToUndo),
        ticked => ticked?,
    };
    let Some(change) = next.history.pop() else {
        return Err(PlayRefusal::NothingToUndo);
    };
    next.table = next.table.undone(change);
    Ok(next)
}

/// Moves the clock of a running game to `now_ms`.
///
/// # Errors
///
/// The clock is stopped, since the game is ready, paused, or won.
#[track_caller]
pub fn tick(game: &Game, now_ms: f64) -> Result<Game, PlayRefusal> {
    assert_game(game);
    assert_time(now_ms);
    let ticked_at_ms = running_since(game)?;
    let now_ms = now_ms.floor();
    assert::condition(ticked_at_ms <= now_ms, || {
        format!(
            "solitaire: the time {} is before the last tick at {}",
            number_text(now_ms),
            number_text(ticked_at_ms)
        )
    });
    let step_ms = (now_ms - ticked_at_ms).min(TICK_MS_MAX);
    Ok(Game {
        elapsed_ms: (game.elapsed_ms + step_ms).min(ELAPSED_MS_MAX),
        ticked_at_ms: Some(now_ms),
        ..game.clone()
    })
}

/// Moves the clock of a running game to `now_ms` and stops it.
///
/// # Errors
///
/// The clock is stopped already, since the game is ready, paused, or won.
#[track_caller]
pub fn pause(game: &Game, now_ms: f64) -> Result<Game, PlayRefusal> {
    let ticked = tick(game, now_ms)?;
    Ok(Game {
        ticked_at_ms: None,
        ..ticked
    })
}

/// Starts the clock of a paused game at `now_ms`.
///
/// # Errors
///
/// The game is ready, runs already, or is won.
#[track_caller]
pub fn resume(game: &Game, now_ms: f64) -> Result<Game, PlayRefusal> {
    assert_game(game);
    match phase(game) {
        Phase::Ready => Err(PlayRefusal::Ready),
        Phase::Running => Err(PlayRefusal::Running),
        Phase::Won => Err(PlayRefusal::Won),
        Phase::Paused => Ok(started(game, now_ms)),
    }
}

/// The game that `stored` holds, its clock stopped. Its piles, its history, and a
/// win follow from its moves, played from its deal.
///
/// # Errors
///
/// The reason it holds none.
pub fn read_stored(stored: &StoredGame) -> Result<Game, StoredRefusal> {
    if stored.moves.len() > MOVE_COUNT_MAX {
        return Err(StoredRefusal::TooManyMoves);
    }
    if !is_time_played(stored.elapsed_ms) {
        return Err(StoredRefusal::OutOfBounds);
    }
    let deal = stored_deal(&stored.deal)?;
    let codes = stored.moves.iter().copied().map(whole_number);
    let game = replayed(&deal, codes)?;
    Ok(Game {
        elapsed_ms: stored.elapsed_ms,
        ..game
    })
}

/// The game that plays each code's move from `deal`, with no time played.
fn replayed(
    deal: &Deal,
    codes: impl ExactSizeIterator<Item = Result<u16, StoredRefusal>>,
) -> Result<Game, StoredRefusal> {
    let mut game = new_game(deal);
    game.history.reserve_exact(codes.len());
    for code in codes {
        let made = Move::of_code(code?).ok_or(StoredRefusal::OutOfBounds)?;
        let change = followed(&mut game.table, made).map_err(|_| StoredRefusal::IllegalMove)?;
        game.history.push(change);
    }
    Ok(game)
}

fn stored_deal(column: &[f64]) -> Result<Deal, StoredRefusal> {
    if column.len() != CARD_COUNT {
        return Err(StoredRefusal::InvalidShape);
    }
    let cards: Vec<u8> = column
        .iter()
        .map(|number| whole_number(*number))
        .collect::<Result<_, _>>()?;
    let is_on_deck = |card: &u8| usize::from(*card) < CARD_COUNT;
    if !cards.iter().all(is_on_deck) {
        return Err(StoredRefusal::OutOfBounds);
    }
    let deal: Deal = cards.try_into().map_err(|_| StoredRefusal::InvalidShape)?;
    if !holds_every_card(&deal) {
        return Err(StoredRefusal::RepeatedCard);
    }
    Ok(deal)
}

/// `number` as an integer type, which reads the double's text: a fraction, a
/// number out of the type's range, NaN, and an infinity are each no integer's
/// text.
fn whole_number<Number: FromStr>(number: f64) -> Result<Number, StoredRefusal> {
    number
        .to_string()
        .parse()
        .map_err(|_| StoredRefusal::OutOfBounds)
}

/// Plays `made` on `table`, which a refused move leaves as it is, and returns
/// the change.
#[track_caller]
fn followed(table: &mut Table, made: Move) -> Result<Change, PlayRefusal> {
    let next = table.played(made)?;
    let turned_up = next.face_down_count() < table.face_down_count();
    *table = next;
    Ok(Change { made, turned_up })
}

/// The game with its clock running from `now_ms`.
#[track_caller]
fn started(game: &Game, now_ms: f64) -> Game {
    assert_game(game);
    assert_time(now_ms);
    Game {
        ticked_at_ms: Some(now_ms.floor()),
        ..game.clone()
    }
}

/// The time the clock of a running game last moved at.
fn running_since(game: &Game) -> Result<f64, PlayRefusal> {
    match phase(game) {
        Phase::Ready => Err(PlayRefusal::Ready),
        Phase::Won => Err(PlayRefusal::Won),
        Phase::Paused | Phase::Running => game.ticked_at_ms.ok_or(PlayRefusal::Paused),
    }
}

/// `cards` in two, the first `count` and the rest.
#[track_caller]
fn cut(cards: &[u8], count: u8) -> (&[u8], &[u8]) {
    let Some(parts) = cards.split_at_checked(usize::from(count)) else {
        assert::unreachable(&count, "solitaire: a pile holds fewer cards than its count");
    };
    parts
}

pub(super) const fn rank_of(card: u8) -> u8 {
    card % RANK_COUNT
}

const fn suit_number_of(card: u8) -> u8 {
    card / RANK_COUNT
}

#[track_caller]
pub(super) fn suit_of(card: u8) -> Suit {
    let Some(suit) = Suit::numbered(suit_number_of(card)) else {
        assert::unreachable(&card, "solitaire: no such card is in a deck");
    };
    suit
}

/// Whether a card is a heart or a diamond.
pub(super) const fn is_red(card: u8) -> bool {
    suit_number_of(card) % 2 == 1
}

/// Whether `card` is a rank lower than `last` and of the other color, so that it
/// goes on `last` in a column.
pub(super) const fn follows(card: u8, last: u8) -> bool {
    let is_next_rank = rank_of(card).saturating_add(1) == rank_of(last);
    let is_other_color = is_red(card) != is_red(last);
    is_next_rank && is_other_color
}

/// Whether a deal holds each card, and so each one once.
fn holds_every_card(deal: &Deal) -> bool {
    let held = deal
        .iter()
        .filter_map(|card| 1_u64.checked_shl(u32::from(*card)))
        .fold(0, |held, card| held | card);
    held == EVERY_CARD
}

fn is_time_played(elapsed_ms: f64) -> bool {
    let is_whole = elapsed_ms.fract() == 0.0;
    let is_counted = (0.0..=ELAPSED_MS_MAX).contains(&elapsed_ms);
    is_whole && is_counted
}

#[track_caller]
fn unknown_column(column: u8) -> ! {
    assert::unreachable(&column, "solitaire: no such column is on the table");
}

#[track_caller]
fn assert_deal(deal: &Deal) {
    assert::condition(holds_every_card(deal), || {
        format!("solitaire: a deal holds each of {CARD_COUNT} cards once")
    });
}

#[track_caller]
fn assert_change_count(change_count: usize) {
    assert::condition(change_count <= MOVE_COUNT_MAX, || {
        format!("solitaire: a game holds {change_count} changes, more than {MOVE_COUNT_MAX}")
    });
}

/// Checks that a move takes a card and that the columns it names are on the
/// table.
#[track_caller]
fn assert_move(made: Move) {
    let Move::Carry { source, target } = made else {
        return;
    };
    assert::condition(source.card_count() != 0, || {
        "solitaire: a move takes at least one card".to_owned()
    });
    for place in [source.place(), target.place()] {
        if let Place::Column(column) = place {
            if usize::from(column) >= COLUMN_COUNT {
                unknown_column(column);
            }
        }
    }
}

#[track_caller]
fn assert_game(game: &Game) {
    assert_change_count(game.history.len());
    assert::condition(is_time_played(game.elapsed_ms), || {
        format!(
            "solitaire: the time played {} is no whole count of milliseconds up to {}",
            number_text(game.elapsed_ms),
            number_text(ELAPSED_MS_MAX)
        )
    });
    if let Some(ticked_at_ms) = game.ticked_at_ms {
        assert_time(ticked_at_ms);
        assert::condition(ticked_at_ms.fract() == 0.0, || {
            format!(
                "solitaire: the last tick at {} is at no whole millisecond",
                number_text(ticked_at_ms)
            )
        });
        assert::condition(!game.table.is_won(), || {
            "solitaire: the clock of a won game runs".to_owned()
        });
    }
}

#[track_caller]
fn assert_time(now_ms: f64) {
    let is_time = now_ms.is_finite() && now_ms >= 0.0;
    assert::condition(is_time, || {
        format!(
            "solitaire: the time {} is not a count of milliseconds",
            number_text(now_ms)
        )
    });
}

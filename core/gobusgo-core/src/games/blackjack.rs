//! The rules of Blackjack: runs of 20 hands for play chips, each hand from six
//! decks shuffled anew.
//!
//! A run is a value: each function takes the run and what the rider did, and
//! returns the next run or why there is none.
//!
//! A run holds the chips before its hand, the hand's bet, the cards of its shoe,
//! and the rider's actions. Whose card is whose, the totals, the stakes, and the
//! results follow from those by playing the actions again, so none is held twice.
//! A `Table` is what the rider may see of it. The dealer's hidden card and the
//! cards not drawn yet are in a run and its record, and in no table, refusal, or
//! failure's message while a hand is in play.

use std::iter;
use std::str::FromStr;

use crate::assert;

use super::card::{CARD_COUNT, rank_of};
use super::random::RandomNumbers;

/// How many hands a run has.
pub const HAND_COUNT_MAX: u16 = 20;

/// The chips a run begins with.
pub const CHIPS_FIRST: u16 = 100;

/// The bets a hand takes, the lowest first.
pub const BETS: [u16; 4] = [BET_MIN, 20, 50, BET_MAX];
const BET_MIN: u16 = 10;
const BET_MAX: u16 = 100;

/// The most bets on the table at once, on two split hands both doubled.
const STAKE_COUNT_MAX: u16 = 4;
/// The most chips a hand wins.
const HAND_NET_CHIPS_MAX: u16 = BET_MAX * STAKE_COUNT_MAX;

/// The most chips a run holds, were each of its hands to win the most.
pub const CHIPS_MAX: u16 = CHIPS_FIRST + HAND_NET_CHIPS_MAX * HAND_COUNT_MAX;

/// Every count of chips a run holds is a multiple of this, since half of the
/// lowest bet is.
const CHIPS_STEP: u16 = 5;

const DECK_COUNT: usize = 6;

/// How many cards a run keeps of the shoe: as many as two split hands and the
/// dealer's take together, at the most that the aces of six decks allow.
pub const SHOE_CARD_COUNT: usize = 43;

/// The most cards the rider has in one hand.
pub const RIDER_CARD_COUNT_MAX: usize = 20;

/// The most cards the dealer has.
pub const DEALER_CARD_COUNT_MAX: usize = 12;

/// More actions than this no hand takes: a split, a draw for each of the 30 cards
/// two split hands take past their first two, and a stand on each.
pub const ACTION_COUNT_MAX: usize = 33;

/// The best total. A hand past it is bust.
const TOTAL_MAX: u8 = 21;
/// The total the dealer stands on, a soft one too.
const DEALER_TOTAL_MIN: u8 = 17;
const TEN_VALUE: u8 = 10;
const ACE_VALUE: u8 = 1;
/// What an ace counts past its 1 where that does not pass `TOTAL_MAX`.
const SOFT_VALUE: u8 = 10;
const FIRST_CARD_COUNT: usize = 2;

type Shoe = [u8; SHOE_CARD_COUNT];

/// What the rider does with a hand in play.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    /// Takes a card.
    Hit,
    /// Takes no more cards.
    Stand,
    /// Bets the same again, takes one card, and stands.
    Double,
    /// Bets the same again and makes two hands of the two cards, each with a
    /// second card.
    Split,
}

impl Action {
    pub const ALL: [Self; 4] = [Self::Hit, Self::Stand, Self::Double, Self::Split];

    /// The action's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Hit => "hit",
            Self::Stand => "stand",
            Self::Double => "double",
            Self::Split => "split",
        }
    }

    /// The number a stored run holds for the action. A stored run outlives a
    /// release, so an action keeps its number.
    #[must_use]
    pub const fn code(self) -> u8 {
        match self {
            Self::Hit => 0,
            Self::Stand => 1,
            Self::Double => 2,
            Self::Split => 3,
        }
    }

    /// The action whose number `code` is, or `None` where it is no action's.
    #[must_use]
    pub fn of_code(code: u8) -> Option<Self> {
        Self::ALL.into_iter().find(|action| action.code() == code)
    }
}

/// The action `name` names, which must be one of the actions' names.
#[must_use]
#[track_caller]
pub fn action_named(name: &str) -> Action {
    match name {
        "hit" => Action::Hit,
        "stand" => Action::Stand,
        "double" => Action::Double,
        "split" => Action::Split,
        _ => assert::unreachable(&name, "blackjack: an unknown action"),
    }
}

/// What a run waits for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase {
    /// The next bet, with the hand before it still on the table.
    Betting,
    /// An action.
    Playing,
    /// Nothing: its last hand is played, or its chips cover no bet.
    Over,
}

impl Phase {
    pub const ALL: [Self; 3] = [Self::Betting, Self::Playing, Self::Over];

    /// The phase's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Betting => "betting",
            Self::Playing => "playing",
            Self::Over => "over",
        }
    }
}

/// How a hand of the rider's ends.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResultKind {
    /// A natural, 21 in the first two cards, which pays 3 to 2.
    Blackjack,
    Won,
    Pushed,
    Lost,
    /// The hand passed 21, which loses whatever the dealer has.
    Bust,
}

impl ResultKind {
    pub const ALL: [Self; 5] = [
        Self::Blackjack,
        Self::Won,
        Self::Pushed,
        Self::Lost,
        Self::Bust,
    ];

    /// The result's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Blackjack => "blackjack",
            Self::Won => "won",
            Self::Pushed => "pushed",
            Self::Lost => "lost",
            Self::Bust => "bust",
        }
    }

    /// The chips that come back to the rider of a stake, the stake included. Every
    /// bet is even, so half of a stake is whole.
    const fn returned_chips(self, stake: u16) -> u16 {
        match self {
            Self::Blackjack => stake.saturating_mul(2).saturating_add(stake / 2),
            Self::Won => stake.saturating_mul(2),
            Self::Pushed => stake,
            Self::Lost | Self::Bust => 0,
        }
    }
}

/// Why a run stays as it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlayRefusal {
    /// No hand is in play, so the run waits for a bet.
    Betting,
    /// A hand is in play already.
    Playing,
    /// The run is over.
    Over,
    /// The rider's chips do not cover the bet, or the second one a double or a
    /// split takes.
    NotCovered,
    /// Only a hand's first two cards are doubled or split.
    NotFirstCards,
    /// Only two cards of equal value are split.
    NotPair,
    /// A hand is split once.
    AlreadySplit,
}

impl PlayRefusal {
    pub const ALL: [Self; 7] = [
        Self::Betting,
        Self::Playing,
        Self::Over,
        Self::NotCovered,
        Self::NotFirstCards,
        Self::NotPair,
        Self::AlreadySplit,
    ];

    /// The refusal's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Betting => "betting",
            Self::Playing => "playing",
            Self::Over => "over",
            Self::NotCovered => "notCovered",
            Self::NotFirstCards => "notFirstCards",
            Self::NotPair => "notPair",
            Self::AlreadySplit => "alreadySplit",
        }
    }
}

/// The state of a run. Only this module makes one, so every run follows the
/// rules.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Run {
    hand_number: u16,
    /// The chips before the hand's bet.
    chips: u16,
    /// The hand dealt last, or `None` before the first deal.
    hand: Option<Hand>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Hand {
    bet: u16,
    /// The cards in the order they are dealt: the rider's first, the dealer's face
    /// up, the rider's second, the dealer's face down, then each card drawn.
    shoe: Shoe,
    actions: Vec<Action>,
}

/// A bet and the seed its hand is shuffled from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Wager {
    pub bet: u16,
    pub seed: u32,
}

/// How a hand ended and the chips it won, or lost where the count is below 0.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HandResult {
    pub kind: ResultKind,
    pub net_chips: i16,
}

/// A hand of the rider's as the rider sees it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TableHand {
    pub cards: Vec<u8>,
    pub total: u8,
    /// The chips on the hand, a double's second bet included.
    pub bet: u16,
    /// The hand's end, or `None` while it is open. A hand gone bust has its
    /// result at once.
    pub result: Option<HandResult>,
}

/// The dealer's cards as the rider sees them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TableDealer {
    pub face_up_cards: Vec<u8>,
    /// The total of the cards face up.
    pub total: u8,
    pub has_face_down_card: bool,
}

/// All that the rider may see of a run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Table {
    pub phase: Phase,
    /// The number of the hand on the table, from 1. Before the first deal it is 1.
    pub hand_number: u16,
    /// The chips the rider holds, without those on the table.
    pub chips: u16,
    /// The rider's hands, two after a split, or none before the first deal.
    pub rider_hands: Vec<TableHand>,
    /// The index of the hand in play.
    pub hand_in_play: Option<u8>,
    pub dealer: TableDealer,
    /// The bets the next hand takes, the lowest first.
    pub bets: Vec<u16>,
    /// The actions the hand in play takes.
    pub actions: Vec<Action>,
}

/// A run as a caller holds it between two calls and stores it. It holds the
/// hidden card and the cards not drawn yet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunRecord {
    pub hand_number: u16,
    /// The chips before the hand's bet.
    pub chips: u16,
    /// The hand dealt last, or `None` before the first deal.
    pub hand: Option<HandRecord>,
}

/// The hand of a `RunRecord`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HandRecord {
    pub bet: u16,
    /// The first `SHOE_CARD_COUNT` cards of the shoe, in the order they are dealt.
    pub shoe: Vec<u8>,
    /// The code of each action, the oldest first.
    pub actions: Vec<u8>,
}

/// The fields of a stored run, as the numbers its caller read. Nothing about them
/// is known: a column can have any length, and a number can be any double.
#[derive(Debug, Clone, PartialEq)]
pub struct StoredRun {
    pub hand_number: f64,
    pub chips: f64,
    pub hand: Option<StoredHand>,
}

/// The hand of a `StoredRun`.
#[derive(Debug, Clone, PartialEq)]
pub struct StoredHand {
    pub bet: f64,
    pub shoe: Vec<f64>,
    pub actions: Vec<f64>,
}

/// Why a stored run is not read back.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StoredRefusal {
    /// The shoe has fewer or more cards than a run keeps.
    InvalidShape,
    /// A number is not a whole one within its bounds, or no bet or action's.
    OutOfBounds,
    /// The run holds no hand and is not at its beginning.
    HandMissing,
    /// No run holds that many chips before that hand.
    ImpossibleChips,
    /// The chips do not cover the bet.
    NotCovered,
    /// The shoe holds a card more often than its decks do.
    RepeatedCard,
    /// There are more actions than `ACTION_COUNT_MAX`.
    TooManyActions,
    /// The rules refuse an action.
    IllegalAction,
}

impl StoredRefusal {
    pub const ALL: [Self; 8] = [
        Self::InvalidShape,
        Self::OutOfBounds,
        Self::HandMissing,
        Self::ImpossibleChips,
        Self::NotCovered,
        Self::RepeatedCard,
        Self::TooManyActions,
        Self::IllegalAction,
    ];

    /// The refusal's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::InvalidShape => "invalidShape",
            Self::OutOfBounds => "outOfBounds",
            Self::HandMissing => "handMissing",
            Self::ImpossibleChips => "impossibleChips",
            Self::NotCovered => "notCovered",
            Self::RepeatedCard => "repeatedCard",
            Self::TooManyActions => "tooManyActions",
            Self::IllegalAction => "illegalAction",
        }
    }
}

/// A run before its first deal.
#[must_use]
pub const fn new_run() -> Run {
    Run {
        hand_number: 1,
        chips: CHIPS_FIRST,
        hand: None,
    }
}

/// Takes the bet and deals the next hand from the shoe of the seed. The bet must
/// be one of `BETS`. A natural on either side ends the hand at once.
///
/// # Errors
///
/// A hand is in play, the run is over, or its chips do not cover the bet.
#[track_caller]
pub fn deal(run: &Run, wager: Wager) -> Result<Run, PlayRefusal> {
    let Wager { bet, seed } = wager;
    assert::condition(BETS.contains(&bet), || {
        format!("blackjack: no such bet is taken: {bet}")
    });
    let round = round_of(run);
    match phase_of(run, round.as_ref()) {
        Phase::Playing => return Err(PlayRefusal::Playing),
        Phase::Over => return Err(PlayRefusal::Over),
        Phase::Betting => {}
    }
    let (chips, played_count) = match &round {
        None => (run.chips, 0),
        Some(round) => (round.chips(), run.hand_number),
    };
    if bet > chips {
        return Err(PlayRefusal::NotCovered);
    }
    Ok(Run {
        hand_number: played_count.saturating_add(1),
        chips,
        hand: Some(Hand {
            bet,
            shoe: shuffled_shoe(seed),
            actions: Vec::new(),
        }),
    })
}

/// Makes an action on the hand in play. The dealer plays as soon as no hand of
/// the rider's is open.
///
/// # Errors
///
/// No hand is in play, or the hand does not take the action.
#[track_caller]
pub fn play(run: &Run, action: Action) -> Result<Run, PlayRefusal> {
    let (Some(round), Some(hand)) = (round_of(run), &run.hand) else {
        return Err(PlayRefusal::Betting);
    };
    if phase_of(run, Some(&round)) == Phase::Over {
        return Err(PlayRefusal::Over);
    }
    round.played(action)?;
    let mut actions = hand.actions.clone();
    actions.push(action);
    assert::condition(actions.len() <= ACTION_COUNT_MAX, || {
        format!("blackjack: a hand takes more than {ACTION_COUNT_MAX} actions")
    });
    Ok(Run {
        hand: Some(Hand {
            actions,
            ..hand.clone()
        }),
        ..*run
    })
}

/// All that the rider may see of `run`.
#[must_use]
#[track_caller]
pub fn table(run: &Run) -> Table {
    let round = round_of(run);
    let phase = phase_of(run, round.as_ref());
    let Some(round) = round else {
        return Table {
            phase,
            hand_number: run.hand_number,
            chips: run.chips,
            rider_hands: Vec::new(),
            hand_in_play: None,
            dealer: table_dealer(&[], false),
            bets: covered_bets(run.chips),
            actions: Vec::new(),
        };
    };
    let chips = round.chips();
    Table {
        phase,
        hand_number: run.hand_number,
        chips,
        rider_hands: round.table_hands(),
        hand_in_play: round.hand_in_play(),
        dealer: round.table_dealer(),
        bets: match phase {
            Phase::Betting => covered_bets(chips),
            Phase::Playing | Phase::Over => Vec::new(),
        },
        actions: round.actions(),
    }
}

/// What a caller holds of `run`.
#[must_use]
pub fn record_of(run: &Run) -> RunRecord {
    RunRecord {
        hand_number: run.hand_number,
        chips: run.chips,
        hand: run.hand.as_ref().map(|hand| HandRecord {
            bet: hand.bet,
            shoe: hand.shoe.to_vec(),
            actions: hand.actions.iter().map(|action| action.code()).collect(),
        }),
    }
}

/// The run whose record `record` is. A record no run has is a programmer error.
#[must_use]
#[track_caller]
pub fn run_of(record: &RunRecord) -> Run {
    match read_stored(&stored_of(record)) {
        Ok(run) => run,
        Err(refusal) => assert::unreachable(&refusal.name(), "blackjack: the record is no run's"),
    }
}

/// `record` as it is read back from storage.
#[must_use]
pub fn stored_of(record: &RunRecord) -> StoredRun {
    let doubles = |column: &[u8]| column.iter().copied().map(f64::from).collect();
    StoredRun {
        hand_number: record.hand_number.into(),
        chips: record.chips.into(),
        hand: record.hand.as_ref().map(|hand| StoredHand {
            bet: hand.bet.into(),
            shoe: doubles(&hand.shoe),
            actions: doubles(&hand.actions),
        }),
    }
}

/// The run that `stored` holds, whose actions are played again from its cards.
///
/// # Errors
///
/// The reason it holds none.
pub fn read_stored(stored: &StoredRun) -> Result<Run, StoredRefusal> {
    let hand_number = whole_number(stored.hand_number)?;
    let chips = whole_number(stored.chips)?;
    let Some(hand) = &stored.hand else {
        let first = new_run();
        let is_first = hand_number == first.hand_number && chips == first.chips;
        if is_first {
            return Ok(first);
        }
        return Err(StoredRefusal::HandMissing);
    };
    if !(1..=HAND_COUNT_MAX).contains(&hand_number) {
        return Err(StoredRefusal::OutOfBounds);
    }
    let bet = whole_number(hand.bet)?;
    if !BETS.contains(&bet) {
        return Err(StoredRefusal::OutOfBounds);
    }
    if !is_reached(chips, hand_number) {
        return Err(StoredRefusal::ImpossibleChips);
    }
    if bet > chips {
        return Err(StoredRefusal::NotCovered);
    }
    let run = Run {
        hand_number,
        chips,
        hand: Some(Hand {
            bet,
            shoe: stored_shoe(&hand.shoe)?,
            actions: stored_actions(&hand.actions)?,
        }),
    };
    if replayed(&run).is_err() {
        return Err(StoredRefusal::IllegalAction);
    }
    Ok(run)
}

fn stored_shoe(column: &[f64]) -> Result<Shoe, StoredRefusal> {
    if column.len() != SHOE_CARD_COUNT {
        return Err(StoredRefusal::InvalidShape);
    }
    let cards: Vec<u8> = column
        .iter()
        .map(|number| whole_number(*number))
        .collect::<Result<_, _>>()?;
    let mut counts = [0_usize; CARD_COUNT];
    for card in &cards {
        let count = counts
            .get_mut(usize::from(*card))
            .ok_or(StoredRefusal::OutOfBounds)?;
        *count = count.saturating_add(1);
    }
    if counts.iter().any(|count| *count > DECK_COUNT) {
        return Err(StoredRefusal::RepeatedCard);
    }
    cards.try_into().map_err(|_| StoredRefusal::InvalidShape)
}

fn stored_actions(column: &[f64]) -> Result<Vec<Action>, StoredRefusal> {
    if column.len() > ACTION_COUNT_MAX {
        return Err(StoredRefusal::TooManyActions);
    }
    column
        .iter()
        .map(|number| Action::of_code(whole_number(*number)?).ok_or(StoredRefusal::OutOfBounds))
        .collect()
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

/// Whether some run holds `chips` before hand `hand_number`.
///
/// It follows every count a run can hold from hand to hand, by its steps of
/// `CHIPS_STEP`. A push keeps the chips, so a count one hand can begin with is one
/// that each later hand can.
fn is_reached(chips: u16, hand_number: u16) -> bool {
    if !chips.is_multiple_of(CHIPS_STEP) {
        return false;
    }
    let level_count = usize::from(CHIPS_MAX / CHIPS_STEP).saturating_add(1);
    let mut reached = vec![false; level_count];
    mark(&mut reached, CHIPS_FIRST);
    for _ in 1..hand_number {
        if is_marked(&reached, chips) {
            return true;
        }
        let begun_with = reached.clone();
        for before in (0..=CHIPS_MAX).step_by(usize::from(CHIPS_STEP)) {
            if is_marked(&begun_with, before) {
                mark_outcomes(&mut reached, before);
            }
        }
    }
    is_marked(&reached, chips)
}

/// Marks what a hand makes of `chips` at each bet they cover: a natural's chips,
/// and those of each count of bets they cover, won or lost.
#[track_caller]
fn mark_outcomes(reached: &mut [bool], chips: u16) {
    for bet in covered_bets(chips) {
        mark(reached, chips.saturating_add(bet).saturating_add(bet / 2));
        for stake_count in 1..=STAKE_COUNT_MAX {
            let stake = bet.saturating_mul(stake_count);
            if let Some(left) = chips.checked_sub(stake) {
                mark(reached, left);
                mark(reached, chips.saturating_add(stake));
            }
        }
    }
}

fn is_marked(reached: &[bool], chips: u16) -> bool {
    let level = reached.get(usize::from(chips / CHIPS_STEP));
    level.is_some_and(|is_held| *is_held)
}

#[track_caller]
fn mark(reached: &mut [bool], chips: u16) {
    let Some(level) = reached.get_mut(usize::from(chips / CHIPS_STEP)) else {
        assert::unreachable(&chips, "blackjack: a run holds fewer chips than");
    };
    *level = true;
}

/// The first cards of six decks shuffled from `seed`.
#[track_caller]
fn shuffled_shoe(seed: u32) -> Shoe {
    let decks = iter::repeat_n((0..).take(CARD_COUNT), DECK_COUNT);
    let shuffled: Vec<u8> = RandomNumbers::new(seed).shuffled(decks.flatten().collect());
    let Some(shoe) = shuffled.first_chunk() else {
        assert::unreachable(&shuffled.len(), "blackjack: six decks hold too few cards");
    };
    *shoe
}

fn covered_bets(chips: u16) -> Vec<u16> {
    BETS.into_iter().filter(|bet| *bet <= chips).collect()
}

/// The round on the table, or `None` before the first deal.
#[track_caller]
fn round_of(run: &Run) -> Option<Round<'_>> {
    match replayed(run) {
        Ok(round) => round,
        Err(refusal) => assert::unreachable(
            &refusal.name(),
            "blackjack: a run holds an action its rules refuse",
        ),
    }
}

#[track_caller]
fn replayed(run: &Run) -> Result<Option<Round<'_>>, PlayRefusal> {
    let Some(hand) = &run.hand else {
        return Ok(None);
    };
    let mut round = Round::dealt(run.chips, hand);
    for action in &hand.actions {
        round = round.played(*action)?;
    }
    let chips = round.chips();
    let chips_max = HAND_NET_CHIPS_MAX
        .saturating_mul(run.hand_number)
        .saturating_add(CHIPS_FIRST);
    assert::condition(chips <= chips_max, || {
        format!("blackjack: a run holds {chips} chips, more than {chips_max}")
    });
    assert::condition(chips.is_multiple_of(CHIPS_STEP), || {
        format!("blackjack: a run holds {chips} chips, no multiple of {CHIPS_STEP}")
    });
    Ok(Some(round))
}

fn phase_of(run: &Run, round: Option<&Round>) -> Phase {
    let Some(round) = round else {
        return Phase::Betting;
    };
    if round.hand_in_play().is_some() {
        return Phase::Playing;
    }
    let is_last = run.hand_number == HAND_COUNT_MAX;
    let is_over = is_last || round.chips() < BET_MIN;
    if is_over {
        return Phase::Over;
    }
    Phase::Betting
}

/// The best total of `cards`: an ace counts 11 where that does not pass 21, and 1
/// otherwise.
fn total_of(cards: &[u8]) -> u8 {
    let hard_total = cards
        .iter()
        .map(|card| value_of(*card))
        .fold(0, u8::saturating_add);
    let soft_total = hard_total.saturating_add(SOFT_VALUE);
    let has_ace = cards.iter().any(|card| value_of(*card) == ACE_VALUE);
    let is_soft = has_ace && soft_total <= TOTAL_MAX;
    if is_soft {
        return soft_total;
    }
    hard_total
}

/// What a card counts, an ace 1.
fn value_of(card: u8) -> u8 {
    rank_of(card).saturating_add(1).min(TEN_VALUE)
}

fn is_natural(cards: &[u8]) -> bool {
    cards.len() == FIRST_CARD_COUNT && total_of(cards) == TOTAL_MAX
}

fn table_dealer(face_up_cards: &[u8], has_face_down_card: bool) -> TableDealer {
    TableDealer {
        face_up_cards: face_up_cards.to_vec(),
        total: total_of(face_up_cards),
        has_face_down_card,
    }
}

/// A hand of the rider's.
#[derive(Debug, Clone)]
struct RiderHand {
    cards: Vec<u8>,
    is_doubled: bool,
    /// Whether the hand takes no more cards though its total would let it.
    is_closed: bool,
}

impl RiderHand {
    const fn of(cards: Vec<u8>) -> Self {
        Self {
            cards,
            is_doubled: false,
            is_closed: false,
        }
    }

    fn is_open(&self) -> bool {
        !self.is_closed && total_of(&self.cards) < TOTAL_MAX
    }

    fn is_bust(&self) -> bool {
        total_of(&self.cards) > TOTAL_MAX
    }

    /// The hand with `card`.
    #[track_caller]
    fn with_card(&self, card: u8) -> Self {
        let mut next = self.clone();
        next.cards.push(card);
        assert::condition(next.cards.len() <= RIDER_CARD_COUNT_MAX, || {
            format!("blackjack: a hand holds more than {RIDER_CARD_COUNT_MAX} cards")
        });
        next
    }

    const fn stake(&self, bet: u16) -> u16 {
        if self.is_doubled {
            return bet.saturating_mul(2);
        }
        bet
    }
}

/// A hand as its actions have left it, with the cards each side has.
#[derive(Debug, Clone)]
struct Round<'run> {
    chips_before: u16,
    bet: u16,
    shoe: &'run Shoe,
    rider: Vec<RiderHand>,
    /// The dealer's cards, the hidden one second.
    dealer: Vec<u8>,
}

impl<'run> Round<'run> {
    const fn is_split(&self) -> bool {
        self.rider.len() > 1
    }

    fn dealt(chips_before: u16, hand: &'run Hand) -> Self {
        let [rider_first, face_up, rider_second, face_down, ..] = hand.shoe;
        Self {
            chips_before,
            bet: hand.bet,
            shoe: &hand.shoe,
            rider: vec![RiderHand::of(vec![rider_first, rider_second])],
            dealer: vec![face_up, face_down],
        }
    }

    /// The next card of the shoe, which follows those either side has.
    #[track_caller]
    fn next_card(&self) -> u8 {
        let rider_count: usize = self.rider.iter().map(|hand| hand.cards.len()).sum();
        let index = rider_count.saturating_add(self.dealer.len());
        let Some(card) = self.shoe.get(index) else {
            assert::unreachable(&index, "blackjack: the shoe holds no card at");
        };
        *card
    }

    /// Whether either side was dealt a natural, which ends the hand before the
    /// rider acts. 21 on a split hand is none.
    fn has_natural(&self) -> bool {
        is_natural(&self.dealer) || self.is_rider_natural()
    }

    fn is_rider_natural(&self) -> bool {
        match self.rider.as_slice() {
            [hand] => is_natural(&hand.cards),
            _ => false,
        }
    }

    /// The index of the first hand that is open, or `None` once the round is over.
    fn hand_in_play(&self) -> Option<u8> {
        if self.has_natural() {
            return None;
        }
        (0..)
            .zip(&self.rider)
            .find(|(_, hand)| hand.is_open())
            .map(|(index, _)| index)
    }

    /// The chips the rider holds: those before the hand without the stakes, and
    /// with what each result returns.
    #[track_caller]
    fn chips(&self) -> u16 {
        let returned = self
            .rider
            .iter()
            .filter_map(|hand| {
                let kind = self.result_kind(hand)?;
                Some(kind.returned_chips(hand.stake(self.bet)))
            })
            .fold(0, u16::saturating_add);
        self.uncommitted_chips().saturating_add(returned)
    }

    /// The chips before the hand without the stakes.
    #[track_caller]
    fn uncommitted_chips(&self) -> u16 {
        let staked = self
            .rider
            .iter()
            .map(|hand| hand.stake(self.bet))
            .fold(0, u16::saturating_add);
        let Some(chips) = self.chips_before.checked_sub(staked) else {
            assert::unreachable(&staked, "blackjack: the chips do not cover the stakes");
        };
        chips
    }

    /// How `hand` ended, or `None` while that is open.
    fn result_kind(&self, hand: &RiderHand) -> Option<ResultKind> {
        if hand.is_bust() {
            return Some(ResultKind::Bust);
        }
        if self.hand_in_play().is_some() {
            return None;
        }
        if self.is_rider_natural() {
            if is_natural(&self.dealer) {
                return Some(ResultKind::Pushed);
            }
            return Some(ResultKind::Blackjack);
        }
        let rider_total = total_of(&hand.cards);
        let dealer_total = total_of(&self.dealer);
        let is_won = dealer_total > TOTAL_MAX || rider_total > dealer_total;
        if is_won {
            return Some(ResultKind::Won);
        }
        if rider_total == dealer_total {
            return Some(ResultKind::Pushed);
        }
        Some(ResultKind::Lost)
    }

    /// The round after `action`, and after the dealer's cards where no hand is
    /// open any more.
    #[track_caller]
    fn played(&self, action: Action) -> Result<Self, PlayRefusal> {
        let index = self.hand_in_play().ok_or(PlayRefusal::Betting)?;
        let mut next = self.clone();
        let Some(hand) = next.rider.get_mut(usize::from(index)) else {
            assert::unreachable(&index, "blackjack: the rider has no such hand");
        };
        self.check(action, hand)?;
        match action {
            Action::Hit => *hand = hand.with_card(self.next_card()),
            Action::Stand => hand.is_closed = true,
            Action::Double => {
                *hand = RiderHand {
                    is_doubled: true,
                    is_closed: true,
                    ..hand.with_card(self.next_card())
                }
            }
            Action::Split => next.split(),
        }
        next.finish();
        Ok(next)
    }

    /// Whether `hand`, the one in play, takes `action`.
    fn check(&self, action: Action, hand: &RiderHand) -> Result<(), PlayRefusal> {
        match action {
            Action::Hit | Action::Stand => return Ok(()),
            Action::Double => {}
            Action::Split => {
                if self.is_split() {
                    return Err(PlayRefusal::AlreadySplit);
                }
            }
        }
        let [first, second] = hand.cards.as_slice() else {
            return Err(PlayRefusal::NotFirstCards);
        };
        let is_mismatch = action == Action::Split && value_of(*first) != value_of(*second);
        if is_mismatch {
            return Err(PlayRefusal::NotPair);
        }
        if self.uncommitted_chips() < self.bet {
            return Err(PlayRefusal::NotCovered);
        }
        Ok(())
    }

    /// Makes a hand of each card of the rider's, then draws each its second card,
    /// the first hand's first. Split aces take no more.
    #[track_caller]
    fn split(&mut self) {
        let cards = self.rider.iter().flat_map(|hand| &hand.cards);
        self.rider = cards
            .map(|card| RiderHand {
                is_closed: value_of(*card) == ACE_VALUE,
                ..RiderHand::of(vec![*card])
            })
            .collect();
        for index in 0..self.rider.len() {
            let card = self.next_card();
            if let Some(hand) = self.rider.get_mut(index) {
                *hand = hand.with_card(card);
            }
        }
    }

    /// Plays the dealer's turn, which comes once no hand is open: the dealer
    /// draws up to 17, unless every hand is bust.
    #[track_caller]
    fn finish(&mut self) {
        let is_every_hand_bust = self.rider.iter().all(RiderHand::is_bust);
        let is_waiting = self.hand_in_play().is_some() || is_every_hand_bust;
        if is_waiting {
            return;
        }
        for _ in self.dealer.len()..DEALER_CARD_COUNT_MAX {
            if total_of(&self.dealer) >= DEALER_TOTAL_MIN {
                break;
            }
            let card = self.next_card();
            self.dealer.push(card);
        }
        assert::condition(total_of(&self.dealer) >= DEALER_TOTAL_MIN, || {
            format!(
                "blackjack: {DEALER_CARD_COUNT_MAX} cards leave the dealer under {DEALER_TOTAL_MIN}"
            )
        });
    }

    fn actions(&self) -> Vec<Action> {
        let in_play = self
            .hand_in_play()
            .and_then(|index| self.rider.get(usize::from(index)));
        let Some(hand) = in_play else {
            return Vec::new();
        };
        Action::ALL
            .into_iter()
            .filter(|action| self.check(*action, hand).is_ok())
            .collect()
    }

    fn table_hands(&self) -> Vec<TableHand> {
        self.rider
            .iter()
            .map(|hand| {
                let stake = hand.stake(self.bet);
                TableHand {
                    cards: hand.cards.clone(),
                    total: total_of(&hand.cards),
                    bet: stake,
                    result: self.result_kind(hand).map(|kind| hand_result(kind, stake)),
                }
            })
            .collect()
    }

    fn table_dealer(&self) -> TableDealer {
        let is_playing = self.hand_in_play().is_some();
        let face_up_count = if is_playing { 1 } else { self.dealer.len() };
        let (face_up_cards, _) = self
            .dealer
            .split_at_checked(face_up_count)
            .unwrap_or_default();
        table_dealer(face_up_cards, is_playing)
    }
}

#[track_caller]
fn hand_result(kind: ResultKind, stake: u16) -> HandResult {
    let returned = kind.returned_chips(stake);
    let Some(net_chips) = returned.checked_signed_diff(stake) else {
        assert::unreachable(&returned, "blackjack: a result past the range of its chips");
    };
    HandResult { kind, net_chips }
}

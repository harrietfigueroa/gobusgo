//! The rules of Train Snake. A run is a value: each function takes the run and
//! what happened, and returns the next run or why there is none.
//!
//! A cell is its index on the board, row by row. The times passed in come from
//! one clock that never goes back, and count by their whole milliseconds. The
//! platforms follow from the seed a run is made with.

use crate::assert::{self, number_text};

use super::random::RandomNumbers;

/// How many cells a side of the board has.
pub const BOARD_SIDE: u16 = 17;

/// How many cells the board has.
pub const CELL_COUNT: u16 = BOARD_SIDE * BOARD_SIDE;

/// The most turns a run holds for the steps to come.
pub const TURN_COUNT_MAX: usize = 2;

const TRAIN_LENGTH_FIRST: usize = 4;
const ROW_FIRST: u16 = 8 * BOARD_SIDE;
/// The train of a new run, which heads right.
const TRAIN_FIRST: [u16; TRAIN_LENGTH_FIRST] =
    [ROW_FIRST + 6, ROW_FIRST + 5, ROW_FIRST + 4, ROW_FIRST + 3];

const STEP_INTERVAL_MS_FIRST: u16 = 190;
const STEP_INTERVAL_MS_PER_RIDER: u16 = 4;
const STEP_INTERVAL_MS_MIN: u16 = 80;

/// A direction the train moves in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Heading {
    Up,
    Down,
    Left,
    Right,
}

impl Heading {
    pub const ALL: [Self; 4] = [Self::Up, Self::Down, Self::Left, Self::Right];

    /// The heading's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Up => "up",
            Self::Down => "down",
            Self::Left => "left",
            Self::Right => "right",
        }
    }

    const fn opposite(self) -> Self {
        match self {
            Self::Up => Self::Down,
            Self::Down => Self::Up,
            Self::Left => Self::Right,
            Self::Right => Self::Left,
        }
    }
}

/// The heading `name` names, which must be one of the headings' names.
#[must_use]
#[track_caller]
pub fn heading_named(name: &str) -> Heading {
    match name {
        "up" => Heading::Up,
        "down" => Heading::Down,
        "left" => Heading::Left,
        "right" => Heading::Right,
        _ => assert::unreachable(&name, "train snake: an unknown heading"),
    }
}

/// How a run came to its end.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ending {
    /// The train hit a wall or itself.
    Crashed,
    /// The train fills the board, which wins the run.
    BoardFull,
}

impl Ending {
    pub const ALL: [Self; 2] = [Self::Crashed, Self::BoardFull];

    /// The ending's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Crashed => "crashed",
            Self::BoardFull => "boardFull",
        }
    }
}

/// The ending `name` names, which must be one of the endings' names.
#[must_use]
#[track_caller]
pub fn ending_named(name: &str) -> Ending {
    match name {
        "crashed" => Ending::Crashed,
        "boardFull" => Ending::BoardFull,
        _ => assert::unreachable(&name, "train snake: an unknown ending"),
    }
}

/// What a run is doing.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Phase {
    /// The run waits for the first press.
    Ready,
    Running {
        /// The time of the last step, or of the start before the first step. A
        /// resume moves it on by the time the run was paused.
        stepped_at_ms: f64,
    },
    Paused {
        /// How much of the interval to the next step had passed.
        waited_ms: f64,
    },
    Over {
        ending: Ending,
        /// The time of the last step the train made, which a crash is not.
        stepped_at_ms: f64,
    },
}

impl Phase {
    /// The phase's kind.
    #[must_use]
    pub const fn kind(self) -> PhaseKind {
        match self {
            Self::Ready => PhaseKind::Ready,
            Self::Running { .. } => PhaseKind::Running,
            Self::Paused { .. } => PhaseKind::Paused,
            Self::Over { .. } => PhaseKind::Over,
        }
    }
}

/// The kinds of a phase.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PhaseKind {
    Ready,
    Running,
    Paused,
    Over,
}

impl PhaseKind {
    pub const ALL: [Self; 4] = [Self::Ready, Self::Running, Self::Paused, Self::Over];

    /// The kind's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Ready => "ready",
            Self::Running => "running",
            Self::Paused => "paused",
            Self::Over => "over",
        }
    }
}

/// The kind of a phase `name` names, which must be one of the kinds' names.
#[must_use]
#[track_caller]
pub fn phase_kind_named(name: &str) -> PhaseKind {
    match name {
        "ready" => PhaseKind::Ready,
        "running" => PhaseKind::Running,
        "paused" => PhaseKind::Paused,
        "over" => PhaseKind::Over,
        _ => assert::unreachable(&name, "train snake: an unknown phase"),
    }
}

/// The state of a run.
#[derive(Debug, Clone, PartialEq)]
pub struct Run {
    /// The cell of each part of the train, the locomotive's first.
    pub train: Vec<u16>,
    /// The cell the train's end was in before the last step, or `None` before
    /// the first step.
    pub left_cell: Option<u16>,
    /// The turns of the steps to come, the next step's first.
    pub turns: Vec<Heading>,
    /// The cell where the next rider waits, or `None` on a full board.
    pub platform: Option<u16>,
    /// What the platforms to come follow from.
    pub random_state: u32,
    pub phase: Phase,
}

/// Why a run stays as it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlayRefusal {
    /// The run waits for its first press.
    Ready,
    /// The run is running already.
    Running,
    /// The run is paused.
    Paused,
    /// The run is over.
    Over,
    /// The interval to the next step has not passed.
    NotDue,
    /// The train heads that way already, or will after its queued turns.
    SameHeading,
    /// The turn is against the train's heading after its queued turns.
    Reversal,
    /// `TURN_COUNT_MAX` turns are queued.
    TurnsFull,
}

impl PlayRefusal {
    pub const ALL: [Self; 8] = [
        Self::Ready,
        Self::Running,
        Self::Paused,
        Self::Over,
        Self::NotDue,
        Self::SameHeading,
        Self::Reversal,
        Self::TurnsFull,
    ];

    /// The refusal's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Ready => "ready",
            Self::Running => "running",
            Self::Paused => "paused",
            Self::Over => "over",
            Self::NotDue => "notDue",
            Self::SameHeading => "sameHeading",
            Self::Reversal => "reversal",
            Self::TurnsFull => "turnsFull",
        }
    }
}

/// A press that steers the train.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Turn {
    pub heading: Heading,
    pub now_ms: f64,
}

/// A run before its first press. One seed always gives one run for the same
/// presses and times.
#[must_use]
pub fn new_run(seed: u32) -> Run {
    let train = TRAIN_FIRST.to_vec();
    let mut random = RandomNumbers::new(seed);
    let platform = draw_platform(&train, &mut random);
    Run {
        train,
        left_cell: None,
        turns: Vec::new(),
        platform,
        random_state: random.state(),
        phase: Phase::Ready,
    }
}

/// The heading of the train's last step, which its two front parts show.
#[must_use]
#[track_caller]
pub fn heading(run: &Run) -> Heading {
    assert_run(run);
    heading_of(&run.train)
}

/// How many riders the train has picked up.
#[must_use]
#[track_caller]
pub fn rider_count(run: &Run) -> u16 {
    assert_run(run);
    riders_of(&run.train)
}

/// The time from the train's last step to its next, in milliseconds.
#[must_use]
#[track_caller]
pub fn step_interval_ms(run: &Run) -> f64 {
    assert_run(run);
    interval_ms_of(&run.train)
}

/// The cell each part of the train was in before the last step, in the order of
/// `train`. A car the step added was where it is, and so was every part before
/// the first step.
#[must_use]
#[track_caller]
pub fn previous_train(run: &Run) -> Vec<u16> {
    assert_run(run);
    let Some(left_cell) = run.left_cell else {
        return run.train.clone();
    };
    let following = run.train.iter().skip(1).copied();
    following.chain([left_cell]).collect()
}

/// Queues a turn for a step to come. A press that is no reversal starts a run
/// that waits for one.
///
/// # Errors
///
/// The run is paused or over, the turn is against the last queued turn, or the
/// heading where none is queued, or a running train heads that way already or
/// has no room for the turn.
#[track_caller]
pub fn turn(run: &Run, turn: Turn) -> Result<Run, PlayRefusal> {
    assert_run(run);
    let now_ms = whole_time(turn.now_ms);
    let last_heading = run
        .turns
        .last()
        .copied()
        .unwrap_or_else(|| heading_of(&run.train));
    let is_same_heading = turn.heading == last_heading;
    let is_reversal = turn.heading == last_heading.opposite();
    match run.phase {
        Phase::Paused { .. } => Err(PlayRefusal::Paused),
        Phase::Over { .. } => Err(PlayRefusal::Over),
        Phase::Ready => {
            if is_reversal {
                return Err(PlayRefusal::Reversal);
            }
            let started = Run {
                phase: Phase::Running {
                    stepped_at_ms: now_ms,
                },
                ..run.clone()
            };
            if is_same_heading {
                return Ok(started);
            }
            Ok(queued(&started, turn.heading))
        }
        Phase::Running { stepped_at_ms } => {
            assert_after_step(now_ms, stepped_at_ms);
            if is_reversal {
                return Err(PlayRefusal::Reversal);
            }
            if is_same_heading {
                return Err(PlayRefusal::SameHeading);
            }
            if run.turns.len() == TURN_COUNT_MAX {
                return Err(PlayRefusal::TurnsFull);
            }
            Ok(queued(run, turn.heading))
        }
    }
}

/// Moves the train one cell where the interval since its last step has passed.
/// However long ago that was, the train makes one step, and the next one is due
/// an interval after `now_ms`.
///
/// # Errors
///
/// The next step is not due, or the run is not running.
#[track_caller]
pub fn tick(run: &Run, now_ms: f64) -> Result<Run, PlayRefusal> {
    assert_run(run);
    let now_ms = whole_time(now_ms);
    let stepped_at_ms = running_since(run)?;
    assert_after_step(now_ms, stepped_at_ms);
    if now_ms - stepped_at_ms < interval_ms_of(&run.train) {
        return Err(PlayRefusal::NotDue);
    }
    let next = stepped(run, now_ms).unwrap_or_else(|| over(run, Ending::Crashed, stepped_at_ms));
    assert_run(&next);
    Ok(next)
}

/// Stops a running run, which keeps its queued turns and the part of the
/// interval that has passed.
///
/// # Errors
///
/// The run is not running.
#[track_caller]
pub fn pause(run: &Run, now_ms: f64) -> Result<Run, PlayRefusal> {
    assert_run(run);
    let now_ms = whole_time(now_ms);
    let stepped_at_ms = running_since(run)?;
    assert_after_step(now_ms, stepped_at_ms);
    let waited_ms = (now_ms - stepped_at_ms).min(interval_ms_of(&run.train));
    Ok(Run {
        phase: Phase::Paused { waited_ms },
        ..run.clone()
    })
}

/// Sets a paused run going again, its next step due once the rest of the
/// interval has passed.
///
/// # Errors
///
/// The run is not paused.
#[track_caller]
pub fn resume(run: &Run, now_ms: f64) -> Result<Run, PlayRefusal> {
    assert_run(run);
    let now_ms = whole_time(now_ms);
    match run.phase {
        Phase::Ready => Err(PlayRefusal::Ready),
        Phase::Running { .. } => Err(PlayRefusal::Running),
        Phase::Over { .. } => Err(PlayRefusal::Over),
        Phase::Paused { waited_ms } => Ok(Run {
            phase: Phase::Running {
                stepped_at_ms: now_ms - waited_ms,
            },
            ..run.clone()
        }),
    }
}

const fn running_since(run: &Run) -> Result<f64, PlayRefusal> {
    match run.phase {
        Phase::Ready => Err(PlayRefusal::Ready),
        Phase::Paused { .. } => Err(PlayRefusal::Paused),
        Phase::Over { .. } => Err(PlayRefusal::Over),
        Phase::Running { stepped_at_ms } => Ok(stepped_at_ms),
    }
}

fn queued(run: &Run, heading: Heading) -> Run {
    let mut next = run.clone();
    next.turns.push(heading);
    next
}

fn over(run: &Run, ending: Ending, stepped_at_ms: f64) -> Run {
    Run {
        turns: Vec::new(),
        phase: Phase::Over {
            ending,
            stepped_at_ms,
        },
        ..run.clone()
    }
}

/// The run after the train moves one cell, or `None` where it hits a wall or
/// itself.
fn stepped(run: &Run, stepped_at_ms: f64) -> Option<Run> {
    let [first, .., last] = run.train.as_slice() else {
        assert::unreachable(
            &run.train.len(),
            "train snake: no front and end in a train of this length",
        );
    };
    let mut turns = run.turns.iter().copied();
    let heading = turns.next().unwrap_or_else(|| heading_of(&run.train));
    let front = cell_beside(*first, heading)?;

    let is_boarding = run.platform == Some(front);
    let mut followers = run.train.clone();
    if !is_boarding {
        followers.pop();
    }
    if followers.contains(&front) {
        return None;
    }
    let mut train = vec![front];
    train.append(&mut followers);

    let mut random = RandomNumbers::new(run.random_state);
    let platform = if is_boarding {
        draw_platform(&train, &mut random)
    } else {
        run.platform
    };
    let next = Run {
        train,
        left_cell: Some(*last),
        turns: turns.collect(),
        platform,
        random_state: random.state(),
        phase: Phase::Running { stepped_at_ms },
    };
    if platform.is_none() {
        return Some(over(&next, Ending::BoardFull, stepped_at_ms));
    }
    Some(next)
}

/// A random cell with no part of `train` in it, or `None` where it fills the
/// board.
fn draw_platform(train: &[u16], random: &mut RandomNumbers) -> Option<u16> {
    let free: Vec<u16> = (0..CELL_COUNT)
        .filter(|cell| !train.contains(cell))
        .collect();
    let last = free.len().checked_sub(1)?;
    let index = random.draw_up_to(last);
    free.get(index).copied()
}

/// The cell beside `cell` in the direction of `heading`, or `None` where a wall
/// is.
fn cell_beside(cell: u16, heading: Heading) -> Option<u16> {
    match heading {
        Heading::Up => cell.checked_sub(BOARD_SIDE),
        Heading::Down => cell
            .checked_add(BOARD_SIDE)
            .filter(|below| *below < CELL_COUNT),
        Heading::Left => {
            if cell.is_multiple_of(BOARD_SIDE) {
                return None;
            }
            cell.checked_sub(1)
        }
        Heading::Right => cell
            .checked_add(1)
            .filter(|right| !right.is_multiple_of(BOARD_SIDE)),
    }
}

/// The heading that leads from one cell to the other, or `None` where they are
/// not side by side.
fn heading_between([from, to]: [u16; 2]) -> Option<Heading> {
    Heading::ALL
        .into_iter()
        .find(|heading| cell_beside(from, *heading) == Some(to))
}

#[track_caller]
fn heading_of(train: &[u16]) -> Heading {
    let heading = train
        .first_chunk()
        .and_then(|[front, second]| heading_between([*second, *front]));
    let Some(heading) = heading else {
        assert::unreachable(
            &train.len(),
            "train snake: no heading leads to the front of a train of this length",
        );
    };
    heading
}

#[track_caller]
fn riders_of(train: &[u16]) -> u16 {
    let riders = train.len().saturating_sub(TRAIN_LENGTH_FIRST);
    let Ok(count) = u16::try_from(riders) else {
        assert::unreachable(&riders, "train snake: the riders outnumber the cells");
    };
    count
}

fn interval_ms_of(train: &[u16]) -> f64 {
    let saved_ms = riders_of(train).saturating_mul(STEP_INTERVAL_MS_PER_RIDER);
    let interval_ms = STEP_INTERVAL_MS_FIRST.saturating_sub(saved_ms);
    f64::from(interval_ms.max(STEP_INTERVAL_MS_MIN))
}

/// Checks what every run holds.
#[track_caller]
fn assert_run(run: &Run) {
    assert_train(&run.train);
    assert_turns(run);
    assert_platform(run);
    assert_phase(run);
    let is_left_beside = run.left_cell.is_none_or(|left_cell| {
        run.train
            .last()
            .is_some_and(|last| *last == left_cell || heading_between([*last, left_cell]).is_some())
    });
    assert::condition(is_left_beside, || {
        format!(
            "train snake: the cell left, {:?}, is not at the end of the train {:?}",
            run.left_cell, run.train
        )
    });
}

#[track_caller]
fn assert_train(train: &[u16]) {
    let length = train.len();
    let lengths = TRAIN_LENGTH_FIRST..=usize::from(CELL_COUNT);
    assert::condition(lengths.contains(&length), || {
        format!(
            "train snake: a train of {length} parts is not from {TRAIN_LENGTH_FIRST} to {CELL_COUNT}"
        )
    });
    let is_on_board = train.iter().all(|cell| *cell < CELL_COUNT);
    assert::condition(is_on_board, || {
        format!("train snake: a part is off the board: {train:?}")
    });
    let is_connected = train
        .array_windows()
        .all(|pair| heading_between(*pair).is_some());
    assert::condition(is_connected, || {
        format!("train snake: a part is not beside the one before it: {train:?}")
    });
    let mut cells = train.to_vec();
    cells.sort_unstable();
    cells.dedup();
    assert::condition(cells.len() == length, || {
        format!("train snake: two parts share a cell: {train:?}")
    });
}

#[track_caller]
fn assert_turns(run: &Run) {
    let count = run.turns.len();
    let count_max = match run.phase {
        Phase::Ready | Phase::Over { .. } => 0,
        Phase::Running { .. } | Phase::Paused { .. } => TURN_COUNT_MAX,
    };
    assert::condition(count <= count_max, || {
        let kind = run.phase.kind().name();
        format!("train snake: a run that is {kind} holds {count} turns, past {count_max}")
    });
    let mut before = heading_of(&run.train);
    for turn in &run.turns {
        let is_sideways = *turn != before && *turn != before.opposite();
        assert::condition(is_sideways, || {
            format!(
                "train snake: a queued turn {} does not turn a train that heads {}",
                turn.name(),
                before.name()
            )
        });
        before = *turn;
    }
}

#[track_caller]
fn assert_platform(run: &Run) {
    let is_full = run.train.len() == usize::from(CELL_COUNT);
    let is_placed = match run.platform {
        Some(platform) => platform < CELL_COUNT && !run.train.contains(&platform),
        None => is_full,
    };
    assert::condition(is_placed, || {
        format!(
            "train snake: the platform {:?} is on no free cell",
            run.platform
        )
    });
    let is_won = matches!(
        run.phase,
        Phase::Over {
            ending: Ending::BoardFull,
            ..
        }
    );
    assert::condition(is_won == is_full, || {
        format!(
            "train snake: a train of {} parts and the phase {:?} disagree on a full board",
            run.train.len(),
            run.phase
        )
    });
}

#[track_caller]
fn assert_phase(run: &Run) {
    let is_timed = match run.phase {
        Phase::Ready => true,
        Phase::Paused { waited_ms } => (0.0..=interval_ms_of(&run.train)).contains(&waited_ms),
        Phase::Running { stepped_at_ms } | Phase::Over { stepped_at_ms, .. } => {
            stepped_at_ms.is_finite()
        }
    };
    assert::condition(is_timed, || {
        format!("train snake: the phase {:?} holds no time", run.phase)
    });
}

#[track_caller]
fn whole_time(now_ms: f64) -> f64 {
    let is_time = now_ms.is_finite() && now_ms >= 0.0;
    assert::condition(is_time, || {
        format!(
            "train snake: the time {} is not a count of milliseconds",
            number_text(now_ms)
        )
    });
    now_ms.floor()
}

#[track_caller]
fn assert_after_step(now_ms: f64, stepped_at_ms: f64) {
    assert::condition(stepped_at_ms <= now_ms, || {
        format!(
            "train snake: the time {} is before the last step at {}",
            number_text(now_ms),
            number_text(stepped_at_ms)
        )
    });
}

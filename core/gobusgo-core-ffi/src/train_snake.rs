//! Train Snake for Swift and Kotlin. A run crosses as the core's own type, and
//! one no call returned aborts the app.

use gobusgo_core::games::train_snake;

// The names Swift and Kotlin know these types by, where the core's own name is
// another.
type TrainSnakeHeading = train_snake::Heading;
type TrainSnakeEnding = train_snake::Ending;
type TrainSnakePhase = train_snake::Phase;
type TrainSnakeRun = train_snake::Run;
type TrainSnakePlayRefusal = train_snake::PlayRefusal;
type TrainSnakeTurn = train_snake::Turn;

/// A direction the train moves in.
#[uniffi::remote(Enum)]
pub enum TrainSnakeHeading {
    Up,
    Down,
    Left,
    Right,
}

/// How a run came to its end: the train hit a wall or itself, or it fills the
/// board, which wins the run.
#[uniffi::remote(Enum)]
pub enum TrainSnakeEnding {
    Crashed,
    BoardFull,
}

/// What a run is doing: waiting for its first press, running since its last
/// step, paused with a part of the interval to the next step passed, or over.
#[uniffi::remote(Enum)]
pub enum TrainSnakePhase {
    Ready,
    Running {
        stepped_at_ms: f64,
    },
    Paused {
        waited_ms: f64,
    },
    Over {
        ending: TrainSnakeEnding,
        stepped_at_ms: f64,
    },
}

/// The state of a run: the cell of each part of the train, the locomotive's
/// first, the cell the train's end was in before the last step, the turns of the
/// steps to come, the cell where the next rider waits, what the platforms to
/// come follow from, and the phase. A cell is its index, row by row.
#[uniffi::remote(Record)]
pub struct TrainSnakeRun {
    pub train: Vec<u16>,
    pub left_cell: Option<u16>,
    pub turns: Vec<TrainSnakeHeading>,
    pub platform: Option<u16>,
    pub random_state: u32,
    pub phase: TrainSnakePhase,
}

/// Why a run stays as it is.
#[uniffi::remote(Enum)]
pub enum TrainSnakePlayRefusal {
    Ready,
    Running,
    Paused,
    Over,
    NotDue,
    SameHeading,
    Reversal,
    TurnsFull,
}

/// A press that steers the train.
#[uniffi::remote(Record)]
pub struct TrainSnakeTurn {
    pub heading: TrainSnakeHeading,
    pub now_ms: f64,
}

/// The next run, or why the run stays as it is.
#[derive(Debug, Clone, PartialEq, uniffi::Enum)]
pub enum TrainSnakePlayOutcome {
    Accepted { run: TrainSnakeRun },
    Refused { reason: TrainSnakePlayRefusal },
}

/// How many cells a side of the board has.
#[uniffi::export]
#[must_use]
pub const fn train_snake_board_side() -> u16 {
    train_snake::BOARD_SIDE
}

/// The run of `seed` before its first press. One seed always gives one run for
/// the same presses and times.
#[uniffi::export]
#[must_use]
pub fn train_snake_new_run(seed: u32) -> TrainSnakeRun {
    train_snake::new_run(seed)
}

/// The heading of the train's last step.
#[uniffi::export]
#[must_use]
pub fn train_snake_heading(run: &TrainSnakeRun) -> TrainSnakeHeading {
    train_snake::heading(run)
}

/// How many riders the train has picked up.
#[uniffi::export]
#[must_use]
pub fn train_snake_rider_count(run: &TrainSnakeRun) -> u16 {
    train_snake::rider_count(run)
}

/// The time from the train's last step to its next, in milliseconds.
#[uniffi::export]
#[must_use]
pub fn train_snake_step_interval_ms(run: &TrainSnakeRun) -> f64 {
    train_snake::step_interval_ms(run)
}

/// The cell each part of the train was in before the last step, in the order of
/// the run's `train`.
#[uniffi::export]
#[must_use]
pub fn train_snake_previous_train(run: &TrainSnakeRun) -> Vec<u16> {
    train_snake::previous_train(run)
}

/// Queues a turn, whose press starts a run that waits for one. Its time, as
/// every `now_ms` here, is in milliseconds, from one clock that never goes back.
#[uniffi::export]
#[must_use]
pub fn train_snake_turn(run: &TrainSnakeRun, turn: TrainSnakeTurn) -> TrainSnakePlayOutcome {
    play_outcome(train_snake::turn(run, turn))
}

/// Moves the train one cell where its next step is due.
#[uniffi::export]
#[must_use]
pub fn train_snake_tick(run: &TrainSnakeRun, now_ms: f64) -> TrainSnakePlayOutcome {
    play_outcome(train_snake::tick(run, now_ms))
}

/// Stops a running run.
#[uniffi::export]
#[must_use]
pub fn train_snake_pause(run: &TrainSnakeRun, now_ms: f64) -> TrainSnakePlayOutcome {
    play_outcome(train_snake::pause(run, now_ms))
}

/// Sets a paused run going again.
#[uniffi::export]
#[must_use]
pub fn train_snake_resume(run: &TrainSnakeRun, now_ms: f64) -> TrainSnakePlayOutcome {
    play_outcome(train_snake::resume(run, now_ms))
}

fn play_outcome(outcome: Result<TrainSnakeRun, TrainSnakePlayRefusal>) -> TrainSnakePlayOutcome {
    match outcome {
        Ok(run) => TrainSnakePlayOutcome::Accepted { run },
        Err(reason) => TrainSnakePlayOutcome::Refused { reason },
    }
}

#[cfg(test)]
mod tests {
    // Plays the start of a run through the binding and compares each answer
    // with the core's own.
    use gobusgo_core::games::train_snake::{self, Heading, PlayRefusal, Run, Turn};

    use super::TrainSnakePlayOutcome;

    const PRESS: Turn = Turn {
        heading: Heading::Up,
        now_ms: 0.0,
    };

    fn accepted(outcome: TrainSnakePlayOutcome) -> Run {
        let TrainSnakePlayOutcome::Accepted { run } = outcome else {
            panic!("the change is accepted, not {outcome:?}");
        };
        run
    }

    fn started() -> Run {
        accepted(super::train_snake_turn(
            &super::train_snake_new_run(2026),
            PRESS,
        ))
    }

    fn stepped() -> Run {
        accepted(super::train_snake_tick(&started(), 190.0))
    }

    #[test]
    fn a_step_is_the_core_step() {
        let core = train_snake::turn(&train_snake::new_run(2026), PRESS)
            .and_then(|run| train_snake::tick(&run, 190.0));
        assert_eq!(Ok(stepped()), core);
    }

    #[test]
    fn a_pause_and_a_resume_are_the_core_ones() {
        let paused = accepted(super::train_snake_pause(&stepped(), 250.0));
        let resumed = accepted(super::train_snake_resume(&paused, 900.0));
        let core =
            train_snake::pause(&stepped(), 250.0).and_then(|run| train_snake::resume(&run, 900.0));
        assert_eq!(Ok(resumed), core);
    }

    #[test]
    fn a_refused_change_names_its_reason() {
        let refused = TrainSnakePlayOutcome::Refused {
            reason: PlayRefusal::NotDue,
        };
        assert_eq!(super::train_snake_tick(&started(), 189.0), refused);
    }

    #[test]
    fn the_readings_of_a_run_are_the_core_ones() {
        let run = stepped();
        assert_eq!(super::train_snake_heading(&run), Heading::Up);
        assert_eq!(
            super::train_snake_rider_count(&run),
            train_snake::rider_count(&run)
        );
        assert_eq!(
            super::train_snake_step_interval_ms(&run).to_string(),
            train_snake::step_interval_ms(&run).to_string()
        );
        assert_eq!(
            super::train_snake_previous_train(&run),
            started().train,
            "the train before the step"
        );
    }
}

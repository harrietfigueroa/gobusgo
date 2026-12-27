//! Train Snake for the web. A run crosses as a frozen object: its train as a
//! `Uint16Array` of the cell of each part, the locomotive's first, its turns as
//! a frozen list of headings, and its phase as a frozen object of its `kind` and
//! what the run holds in it. A cell that is not there is `null`.

use gobusgo_core::games::outcome::OutcomeKind;
use gobusgo_core::games::train_snake::{
    self, Ending, Heading, Phase, PhaseKind, PlayRefusal, Run, Turn, ending_named, heading_named,
    phase_kind_named,
};
use gobusgo_wasm_values::{caught, count, names, number, number_property, property, refusal, text};
use wasm_bindgen::prelude::{JsValue, wasm_bindgen};

use crate::columns::{half_column, text_column};

// The objects a result crosses as, built from copies.
#[wasm_bindgen(inline_js = "
export function ready(kind) { return Object.freeze({kind}) }
export function running(kind, steppedAtMs) { return Object.freeze({kind, steppedAtMs}) }
export function paused(kind, waitedMs) { return Object.freeze({kind, waitedMs}) }
export function over(kind, ending, steppedAtMs) { return Object.freeze({kind, ending, steppedAtMs}) }
export function run(train, leftCell, turns, platform, randomState, phase) {
  return Object.freeze({train, leftCell, turns: Object.freeze(turns), platform, randomState, phase})
}
export function accepted(kind, run) { return {kind, run} }
")]
extern "C" {
    #[wasm_bindgen(catch, js_name = ready)]
    fn try_ready(kind: &str) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = running)]
    fn try_running(kind: &str, stepped_at_ms: f64) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = paused)]
    fn try_paused(kind: &str, waited_ms: f64) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = over)]
    fn try_over(kind: &str, ending: &str, stepped_at_ms: f64) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = run)]
    fn try_run(
        train: Vec<u16>,
        left_cell: JsValue,
        turns: Vec<String>,
        platform: JsValue,
        random_state: u32,
        phase: JsValue,
    ) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = accepted)]
    fn try_accepted(kind: &str, run: JsValue) -> Result<JsValue, JsValue>;
}

/// How many cells a side of the board has. A cell is its index, row by row.
#[wasm_bindgen(js_name = trainSnakeBoardSide)]
#[must_use]
// wasm-bindgen exports no const fn.
#[expect(clippy::missing_const_for_fn)]
pub fn board_side() -> u16 {
    train_snake::BOARD_SIDE
}

/// The headings' names, a frozen object of each under itself, as every export
/// ending in `Names` returns.
#[wasm_bindgen(js_name = trainSnakeHeadingNames)]
#[must_use]
pub fn heading_names() -> JsValue {
    names(heading_texts(&Heading::ALL))
}

/// The names of the kinds of a run's phase: a `running` one holds `steppedAtMs`,
/// a `paused` one `waitedMs`, and an `over` one `ending` and `steppedAtMs`.
#[wasm_bindgen(js_name = trainSnakePhaseKindNames)]
#[must_use]
pub fn phase_kind_names() -> JsValue {
    names(PhaseKind::ALL.map(|kind| kind.name().to_owned()).to_vec())
}

/// The names of the ways a run ends.
#[wasm_bindgen(js_name = trainSnakeEndingNames)]
#[must_use]
pub fn ending_names() -> JsValue {
    names(Ending::ALL.map(|ending| ending.name().to_owned()).to_vec())
}

/// The names of the kinds a change of a run returns.
#[wasm_bindgen(js_name = trainSnakeOutcomeKindNames)]
#[must_use]
pub fn outcome_kind_names() -> JsValue {
    names(OutcomeKind::ALL.map(|kind| kind.name().to_owned()).to_vec())
}

/// The names of the reasons a change of a run is refused.
#[wasm_bindgen(js_name = trainSnakePlayRefusalNames)]
#[must_use]
pub fn play_refusal_names() -> JsValue {
    names(
        PlayRefusal::ALL
            .map(|reason| reason.name().to_owned())
            .to_vec(),
    )
}

/// The run of `seed`, a whole number under 2^32, before its first press. One
/// seed always gives one run for the same presses and times.
#[wasm_bindgen(js_name = trainSnakeNewRun)]
#[must_use]
pub fn new_run(seed: &JsValue) -> JsValue {
    let seed = count(number(seed, "seed"), "seed");
    run_value(&train_snake::new_run(seed))
}

/// The heading of the train's last step, by its name.
#[wasm_bindgen(js_name = trainSnakeHeading)]
#[must_use]
pub fn heading(run: &JsValue) -> String {
    train_snake::heading(&run_of(run)).name().to_owned()
}

/// How many riders the train has picked up.
#[wasm_bindgen(js_name = trainSnakeRiderCount)]
#[must_use]
pub fn rider_count(run: &JsValue) -> u16 {
    train_snake::rider_count(&run_of(run))
}

/// The time from the train's last step to its next, in milliseconds.
#[wasm_bindgen(js_name = trainSnakeStepIntervalMs)]
#[must_use]
pub fn step_interval_ms(run: &JsValue) -> f64 {
    train_snake::step_interval_ms(&run_of(run))
}

/// The cell each part of the train was in before the last step, a `Uint16Array`
/// in the order of the run's `train`.
#[wasm_bindgen(js_name = trainSnakePreviousTrain)]
#[must_use]
pub fn previous_train(run: &JsValue) -> Vec<u16> {
    train_snake::previous_train(&run_of(run))
}

/// Queues the turn of `{heading, nowMs}`, whose press starts a run that waits
/// for one. This and every change of a run below return `{kind: "accepted",
/// run}` with the next run, or `{kind: "refused", reason}`, which leaves the run
/// as it is. `nowMs` is in milliseconds, from one clock that never goes back.
#[wasm_bindgen(js_name = trainSnakeTurn)]
#[must_use]
pub fn turn(run: &JsValue, turn: &JsValue) -> JsValue {
    let turn = Turn {
        heading: heading_named(&text(&property(turn, "heading"))),
        now_ms: number_property(turn, "nowMs"),
    };
    outcome_value(train_snake::turn(&run_of(run), turn))
}

/// Moves the train one cell where its next step is due.
#[wasm_bindgen(js_name = trainSnakeTick)]
#[must_use]
pub fn tick(run: &JsValue, now_ms: &JsValue) -> JsValue {
    outcome_value(train_snake::tick(&run_of(run), time_of(now_ms)))
}

/// Stops a running run.
#[wasm_bindgen(js_name = trainSnakePause)]
#[must_use]
pub fn pause(run: &JsValue, now_ms: &JsValue) -> JsValue {
    outcome_value(train_snake::pause(&run_of(run), time_of(now_ms)))
}

/// Sets a paused run going again.
#[wasm_bindgen(js_name = trainSnakeResume)]
#[must_use]
pub fn resume(run: &JsValue, now_ms: &JsValue) -> JsValue {
    outcome_value(train_snake::resume(&run_of(run), time_of(now_ms)))
}

fn outcome_value(outcome: Result<Run, PlayRefusal>) -> JsValue {
    match outcome {
        Ok(run) => caught(
            try_accepted(OutcomeKind::Accepted.name(), run_value(&run)),
            "building a result",
        ),
        Err(reason) => refusal(OutcomeKind::Refused.name(), reason.name()),
    }
}

fn run_value(run: &Run) -> JsValue {
    caught(
        try_run(
            run.train.clone(),
            cell_value(run.left_cell),
            heading_texts(&run.turns),
            cell_value(run.platform),
            run.random_state,
            phase_value(run.phase),
        ),
        "building a run",
    )
}

fn phase_value(phase: Phase) -> JsValue {
    let kind = phase.kind().name();
    let built = match phase {
        Phase::Ready => try_ready(kind),
        Phase::Running { stepped_at_ms } => try_running(kind, stepped_at_ms),
        Phase::Paused { waited_ms } => try_paused(kind, waited_ms),
        Phase::Over {
            ending,
            stepped_at_ms,
        } => try_over(kind, ending.name(), stepped_at_ms),
    };
    caught(built, "building a phase")
}

fn cell_value(cell: Option<u16>) -> JsValue {
    match cell {
        Some(cell) => JsValue::from(cell),
        None => JsValue::NULL,
    }
}

fn heading_texts(headings: &[Heading]) -> Vec<String> {
    headings
        .iter()
        .map(|heading| heading.name().to_owned())
        .collect()
}

// The run an earlier call returned, or a copy of it from another thread, whose
// every field must be of the type it crossed as.
fn run_of(value: &JsValue) -> Run {
    let turns = text_column(&property(value, "turns"), "turns");
    Run {
        train: half_column(&property(value, "train"), "train's cells"),
        left_cell: cell_of(value, "leftCell"),
        turns: turns.iter().map(|name| heading_named(name)).collect(),
        platform: cell_of(value, "platform"),
        random_state: count(number_property(value, "randomState"), "randomState"),
        phase: phase_of(&property(value, "phase")),
    }
}

fn phase_of(value: &JsValue) -> Phase {
    let kind = phase_kind_named(&text(&property(value, "kind")));
    match kind {
        PhaseKind::Ready => Phase::Ready,
        PhaseKind::Running => Phase::Running {
            stepped_at_ms: number_property(value, "steppedAtMs"),
        },
        PhaseKind::Paused => Phase::Paused {
            waited_ms: number_property(value, "waitedMs"),
        },
        PhaseKind::Over => Phase::Over {
            ending: ending_named(&text(&property(value, "ending"))),
            stepped_at_ms: number_property(value, "steppedAtMs"),
        },
    }
}

fn cell_of(run: &JsValue, key: &str) -> Option<u16> {
    let cell = property(run, key);
    if cell.is_null() {
        return None;
    }
    Some(count(number(&cell, key), key))
}

fn time_of(now_ms: &JsValue) -> f64 {
    number(now_ms, "nowMs")
}

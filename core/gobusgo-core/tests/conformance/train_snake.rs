// Checks the rules of Train Snake through its public functions alone. Each case
// of the shared fixture takes a run not started yet, plays its steps, and
// compares the whole run with the one the fixture gives. A fixture's train is
// the cell of its last part and the legs that lead from there to its front.
// Random runs, steered by this suite's own player, check after every step what
// no single case can: that the train and the platform stay as the rules say.

use gobusgo_core::games::train_snake::{
    BOARD_SIDE, CELL_COUNT, Ending, Heading, Phase, PhaseKind, PlayRefusal, Run, TURN_COUNT_MAX,
    Turn, ending_named, heading, heading_named, new_run, pause, phase_kind_named, previous_train,
    resume, rider_count, step_interval_ms, tick, turn,
};

use crate::assert_fails;
use crate::byte_count;
use crate::failure_of;
use crate::fixture;
use crate::json::Value;

const TRAIN_LENGTH_FIRST: usize = 4;
const RANDOM_RUN_COUNT: u32 = 100;
const RANDOM_STEP_COUNT_MAX: usize = 1_500;
/// One press in this many of a random player's is in any heading at all.
const CARELESS_PRESS_PERIOD: u32 = 60;
/// The riders after which the interval between steps is at its floor.
const RIDERS_AT_FLOOR: usize = 28;

fn cases() -> Value {
    fixture(include_str!(
        "../../../../test/fixtures/games/train_snake.json"
    ))
}

fn small(value: &Value) -> u16 {
    byte_count(value).try_into().unwrap()
}

/// The index of a cell the fixture writes as its column and row.
fn cell_of(value: &Value) -> u16 {
    let place = value.items();
    let row_start = small(&place[1]).checked_mul(BOARD_SIDE).unwrap();
    row_start.checked_add(small(&place[0])).unwrap()
}

fn cell_or_none(value: &Value) -> Option<u16> {
    (*value != Value::Null).then(|| cell_of(value))
}

/// The cell beside `cell`, or `None` past a wall.
fn beside(cell: u16, heading: Heading) -> Option<u16> {
    let moved = match heading {
        Heading::Up => cell.checked_sub(BOARD_SIDE),
        Heading::Down => cell.checked_add(BOARD_SIDE),
        Heading::Left => cell.checked_sub(1),
        Heading::Right => cell.checked_add(1),
    };
    moved.filter(|next| *next < CELL_COUNT && is_beside(cell, *next))
}

fn train_of(value: &Value) -> Vec<u16> {
    let mut cells = vec![cell_of(value.get("tail"))];
    for leg in value.get("legs").items() {
        let heading = heading_named(leg.items()[0].text());
        for _ in 0..byte_count(&leg.items()[1]) {
            let front = cells.last().copied().unwrap();
            cells.push(beside(front, heading).unwrap());
        }
    }
    cells.reverse();
    cells
}

/// A run of a train that has made no step.
fn unstarted(train: Vec<u16>, platform: u16) -> Run {
    Run {
        train,
        left_cell: None,
        turns: Vec::new(),
        platform: Some(platform),
        random_state: 1,
        phase: Phase::Ready,
    }
}

fn start_run(name: &str) -> Run {
    let cases = cases();
    let start = cases.get("starts").get(name);
    let platform = cell_of(start.get("platform"));
    Run {
        random_state: seed_of(start.get("randomState")),
        ..unstarted(train_of(start.get("train")), platform)
    }
}

fn seed_of(value: &Value) -> u32 {
    byte_count(value).try_into().unwrap()
}

fn started() -> Run {
    pressed(&start_run("first"), Heading::Right, 0.0).unwrap()
}

fn pressed(run: &Run, heading: Heading, now_ms: f64) -> Result<Run, PlayRefusal> {
    turn(run, Turn { heading, now_ms })
}

fn stepped(run: &Run, step: &Value) -> Result<Run, PlayRefusal> {
    let now_ms = step.get("at").number();
    match step.get("do").text() {
        "turn" => pressed(run, heading_named(step.get("heading").text()), now_ms),
        "tick" => tick(run, now_ms),
        "pause" => pause(run, now_ms),
        "resume" => resume(run, now_ms),
        unknown => panic!("no step is named {unknown}"),
    }
}

/// The run after a case's steps, each of which must be refused where the case
/// says so and nowhere else.
fn played(case: &Value, start: Run) -> Run {
    let name = case.get("name").text();
    let mut run = start;
    for (index, step) in case.get("steps").items().iter().enumerate() {
        let outcome = stepped(&run, step);
        let refusal = outcome.as_ref().err().map(|refusal| refusal.name());
        assert_eq!(
            refusal,
            step.member("refusal").map(Value::text),
            "{name}: step {index}"
        );
        if let Ok(next) = outcome {
            run = next;
        }
    }
    run
}

fn phase_of(value: &Value) -> Phase {
    let stepped_at_ms = || value.get("steppedAtMs").number();
    match value.get("kind").text() {
        "ready" => Phase::Ready,
        "running" => Phase::Running {
            stepped_at_ms: stepped_at_ms(),
        },
        "paused" => Phase::Paused {
            waited_ms: value.get("waitedMs").number(),
        },
        "over" => Phase::Over {
            ending: ending_named(value.get("ending").text()),
            stepped_at_ms: stepped_at_ms(),
        },
        unknown => panic!("no phase is named {unknown}"),
    }
}

fn assert_run_is(run: &Run, case: &Value) {
    let name = case.get("name").text();
    let expected = case.get("expected");
    let turns: Vec<&str> = run.turns.iter().map(|turn| turn.name()).collect();
    let turns_expected: Vec<&str> = expected
        .get("turns")
        .items()
        .iter()
        .map(Value::text)
        .collect();
    assert_eq!(
        run.train,
        train_of(expected.get("train")),
        "the train: {name}"
    );
    assert_eq!(
        run.left_cell,
        cell_or_none(expected.get("leftCell")),
        "the cell left: {name}"
    );
    assert_eq!(turns, turns_expected, "the turns: {name}");
    assert_eq!(
        run.platform,
        cell_or_none(expected.get("platform")),
        "the platform: {name}"
    );
    assert_eq!(
        run.random_state,
        seed_of(expected.get("randomState")),
        "the random state: {name}"
    );
    assert_eq!(
        rider_count(run),
        small(expected.get("riders")),
        "the riders: {name}"
    );
    assert_eq!(
        run.phase,
        phase_of(expected.get("phase")),
        "the phase: {name}"
    );
}

fn assert_played(table: &str) {
    for case in cases().get(table).items() {
        let start = start_run(case.get("start").text());
        assert_run_is(&played(case, start), case);
    }
}

#[test]
fn movement() {
    assert_played("movement");
}

#[test]
fn beginnings() {
    assert_played("beginnings");
}

#[test]
fn turns() {
    assert_played("turns");
}

#[test]
fn pickups() {
    assert_played("pickups");
}

#[test]
fn crashes() {
    assert_played("crashes");
}

#[test]
fn gaps() {
    assert_played("gaps");
}

#[test]
fn pauses() {
    assert_played("pauses");
}

#[test]
fn full_boards() {
    assert_played("fullBoards");
}

#[test]
fn a_seed_gives_the_run_written_out_for_it() {
    for case in cases().get("seededRuns").items() {
        let start = new_run(seed_of(case.get("seed")));
        assert_run_is(&played(case, start), case);
    }
}

#[test]
fn new_runs() {
    let train = start_run("first").train;
    for case in cases().get("newRuns").items() {
        let seed = seed_of(case.get("seed"));
        let expected = Run {
            random_state: seed_of(case.get("randomState")),
            ..unstarted(train.clone(), cell_of(case.get("platform")))
        };
        assert_eq!(new_run(seed), expected, "seed: {seed}");
    }
}

#[test]
fn intervals_between_steps() {
    for case in cases().get("intervals").items() {
        let run = unstarted(train_of(case.get("train")), cell_of(case.get("platform")));
        let riders = small(case.get("riders"));
        assert_eq!(rider_count(&run), riders, "the riders of a train");
        assert_eq!(
            step_interval_ms(&run).to_string(),
            case.get("intervalMs").number().to_string(),
            "riders: {riders}"
        );
    }
}

#[test]
fn the_bounds_of_a_run() {
    let cases = cases();
    let side = byte_count(cases.get("side"));
    assert_eq!(usize::from(BOARD_SIDE), side, "a side");
    assert_eq!(usize::from(CELL_COUNT), side.pow(2), "a board");
    assert_eq!(
        TURN_COUNT_MAX,
        byte_count(cases.get("turnCountMax")),
        "queued turns"
    );
}

#[test]
fn every_phase_has_a_kind() {
    let phases = [
        Phase::Ready,
        Phase::Running { stepped_at_ms: 0.0 },
        Phase::Paused { waited_ms: 0.0 },
        Phase::Over {
            ending: Ending::Crashed,
            stepped_at_ms: 0.0,
        },
    ];
    assert_eq!(phases.map(Phase::kind), PhaseKind::ALL);
}

#[test]
fn the_names_of_the_phases() {
    assert_eq!(
        PhaseKind::ALL.map(PhaseKind::name),
        ["ready", "running", "paused", "over"]
    );
}

#[test]
fn names_read_back() {
    assert_eq!(
        Heading::ALL.map(|heading| heading_named(heading.name())),
        Heading::ALL
    );
    assert_eq!(
        Ending::ALL.map(|ending| ending_named(ending.name())),
        Ending::ALL
    );
    assert_eq!(
        PhaseKind::ALL.map(|kind| phase_kind_named(kind.name())),
        PhaseKind::ALL
    );
}

#[test]
fn unknown_names() {
    assert_eq!(
        failure_of(|| heading_named("north")).message(),
        "train snake: an unknown heading: north"
    );
    assert_eq!(
        failure_of(|| ending_named("lost")).message(),
        "train snake: an unknown ending: lost"
    );
    assert_eq!(
        failure_of(|| phase_kind_named("stopped")).message(),
        "train snake: an unknown phase: stopped"
    );
}

#[test]
fn a_run_before_its_first_step_was_where_it_is() {
    let run = started();
    assert_eq!(previous_train(&run), run.train);
}

#[test]
fn refused_calls() {
    for case in cases().get("failures").items() {
        let run = played(case, start_run("first"));
        let failing = case.get("failing");
        assert_eq!(
            failure_of(|| stepped(&run, failing)).message(),
            case.get("failure").text(),
            "case: {}",
            case.get("name").text()
        );
    }
}

/// Runs no call returns, by what is wrong with each.
fn broken_runs() -> Vec<(&'static str, Run)> {
    let run = started();
    let full = Phase::Over {
        ending: Ending::BoardFull,
        stepped_at_ms: 0.0,
    };
    let train = |cells: &[u16]| Run {
        train: cells.to_vec(),
        ..run.clone()
    };
    let turns = |turns: &[Heading]| Run {
        turns: turns.to_vec(),
        ..run.clone()
    };
    let phase = |phase| Run {
        phase,
        ..run.clone()
    };
    let turned = |phase| Run {
        turns: vec![Heading::Up],
        phase,
        ..run.clone()
    };
    let crashed = Phase::Over {
        ending: Ending::Crashed,
        stepped_at_ms: 0.0,
    };
    let left_cell = |cell| Run {
        left_cell: Some(cell),
        ..run.clone()
    };
    let platform = |platform| Run {
        platform,
        ..run.clone()
    };
    vec![
        ("no train", train(&[])),
        ("a train short of a part", train(&[142, 141, 140])),
        ("a gap in the train", train(&[142, 141, 140, 138])),
        ("a train across a wall", train(&[18, 17, 16, 15])),
        ("a part off the board", train(&[289, 288, 287, 286])),
        ("two parts in a cell", train(&[142, 141, 142, 141])),
        (
            "a third turn",
            turns(&[Heading::Up, Heading::Left, Heading::Up]),
        ),
        ("a queued reversal", turns(&[Heading::Left])),
        ("a turn queued twice", turns(&[Heading::Up, Heading::Up])),
        ("a turn queued before the start", turned(Phase::Ready)),
        ("a turn queued after a crash", turned(crashed)),
        ("a platform on the train", platform(Some(140))),
        ("a platform off the board", platform(Some(CELL_COUNT))),
        ("no platform", platform(None)),
        ("a cell left far from the train", left_cell(0)),
        ("a win with free cells", phase(full)),
        (
            "an endless time of the last step",
            phase(Phase::Running {
                stepped_at_ms: f64::INFINITY,
            }),
        ),
        (
            "a pause that waited more than an interval",
            phase(Phase::Paused { waited_ms: 191.0 }),
        ),
        (
            "a pause that waited less than nothing",
            phase(Phase::Paused { waited_ms: -1.0 }),
        ),
    ]
}

#[test]
fn a_broken_run_is_refused_by_every_call() {
    for (name, run) in broken_runs() {
        println!("case: {name}");
        assert_fails(|| tick(&run, 0.0));
        assert_fails(|| pause(&run, 0.0));
        assert_fails(|| resume(&run, 0.0));
        assert_fails(|| pressed(&run, Heading::Up, 0.0));
        assert_fails(|| heading(&run));
        assert_fails(|| rider_count(&run));
        assert_fails(|| step_interval_ms(&run));
        assert_fails(|| previous_train(&run));
    }
}

/// The presses of a player who mostly heads for the platform and away from a
/// crash, and now and then anywhere. The numbers are a linear congruential
/// generator's, with the factors of Numerical Recipes.
struct Player {
    state: u32,
}

impl Player {
    fn draw(&mut self, count: u32) -> u32 {
        self.state = self
            .state
            .wrapping_mul(1_664_525)
            .wrapping_add(1_013_904_223);
        (self.state >> 16).checked_rem(count).unwrap()
    }

    fn heading(&mut self, run: &Run) -> Heading {
        if self.draw(CARELESS_PRESS_PERIOD) == 0 {
            let any: usize = self.draw(4).try_into().unwrap();
            return Heading::ALL[any];
        }
        let moving = heading(run);
        Heading::ALL
            .into_iter()
            .filter(|choice| {
                beside(run.train[0], *choice).is_some_and(|cell| !run.train.contains(&cell))
            })
            .min_by_key(|choice| {
                let cell = beside(run.train[0], *choice).unwrap();
                (distance(cell, run.platform.unwrap()), *choice != moving)
            })
            .unwrap_or(moving)
    }
}

fn distance(from: u16, to: u16) -> u16 {
    let columns = (from % BOARD_SIDE).abs_diff(to % BOARD_SIDE);
    let rows = (from / BOARD_SIDE).abs_diff(to / BOARD_SIDE);
    columns.checked_add(rows).unwrap()
}

fn is_beside(from: u16, to: u16) -> bool {
    distance(from, to) == 1
}

/// Checks the run after a step against the run before it and the riders this
/// suite counted.
fn assert_stepped(before: &Run, after: &Run, riders: usize) {
    let train = &after.train;
    assert_eq!(
        train.len().checked_sub(TRAIN_LENGTH_FIRST),
        Some(riders),
        "the length past the first"
    );
    assert_eq!(usize::from(rider_count(after)), riders, "the riders");
    for pair in train.windows(2) {
        assert!(is_beside(pair[0], pair[1]), "parts apart: {pair:?}");
    }
    let mut cells = train.clone();
    cells.sort_unstable();
    cells.dedup();
    assert_eq!(cells.len(), train.len(), "parts share a cell: {train:?}");
    let platform = after.platform.unwrap();
    assert!(platform < CELL_COUNT, "platform {platform} off the board");
    assert!(!train.contains(&platform), "platform {platform} is taken");

    let previous = previous_train(after);
    assert_eq!(previous.len(), train.len(), "a cell before for each part");
    assert_eq!(
        previous[..before.train.len()],
        before.train,
        "where the parts were"
    );
    assert_eq!(
        previous[before.train.len()..],
        train[before.train.len()..],
        "a new car stands still"
    );
}

/// Plays one random run to its crash or to its last step, and returns it with
/// the riders it picked up.
fn random_run(seed: u32) -> (Run, usize) {
    let mut player = Player { state: seed };
    let mut now_ms = 0.0;
    let mut riders = 0_usize;
    let mut run = new_run(seed);
    for _ in 0..RANDOM_STEP_COUNT_MAX {
        let heading = player.heading(&run);
        if let Ok(steered) = pressed(&run, heading, now_ms) {
            run = steered;
        }
        if run.phase == Phase::Ready {
            continue;
        }
        now_ms += step_interval_ms(&run);
        let next = tick(&run, now_ms).unwrap();
        if let Phase::Over { .. } = next.phase {
            assert_eq!(next.train, run.train, "a crash moves nothing");
            return (next, riders);
        }
        if run.platform == Some(next.train[0]) {
            riders = riders.checked_add(1).unwrap();
        } else {
            assert_eq!(next.platform, run.platform, "a platform waits");
        }
        assert_stepped(&run, &next, riders);
        run = next;
    }
    (run, riders)
}

#[test]
fn random_runs_keep_the_rules_after_every_step() {
    let runs: Vec<(Run, usize)> = (0..RANDOM_RUN_COUNT).map(random_run).collect();
    let crashed = runs
        .iter()
        .filter(|(run, _)| run.phase.kind() == PhaseKind::Over)
        .count();
    let riders_max = runs.iter().map(|(_, riders)| *riders).max().unwrap();
    assert!(crashed > 0, "no run crashed");
    assert!(
        riders_max > RIDERS_AT_FLOOR,
        "no run came to the floor of the interval: {riders_max} riders"
    );
}

#[test]
fn a_seed_gives_one_run() {
    for seed in 0..RANDOM_RUN_COUNT {
        assert_eq!(random_run(seed), random_run(seed), "seed: {seed}");
    }
}

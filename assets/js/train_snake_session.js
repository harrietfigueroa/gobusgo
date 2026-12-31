// A session of Train Snake as the games' worker holds it: one run at a time,
// and how many riders the best of the other runs picked up. The rules are the
// core's, handed in as the games' binding, and the seed of each run and the id of
// its finish come from what is handed in beside it. Nothing else here reads
// anything but its arguments: a call takes the session, what happened, and the
// time in milliseconds of a clock that never goes back, and returns a step,
// `{session, answers, wake}`: the next session, what to send the page in
// order, and when to call `wake`, if at all.
//
// Only a running run wakes, at the time of its next step. The run itself is
// never sent to be stored; how many riders it picked up is, at each rider past
// the best run, so a page that ends in the middle of a run keeps them. The end of
// a run sends its finish, whether it is the best run or not.

import {assertCondition, unreachable} from "#core/assert.js"
import {NO_FINISH, finishOf} from "./game_finish.js"
import {AnswerKind, FinishKind, HighScoreList, TrainSnakeActionKind, TrainSnakeValueKind} from "./games_messages.js"
import {WakeKind} from "./games_worker_sessions.js"

const NO_WAKE = Object.freeze({kind: WakeKind.none})

function assertRiderCount(riderCount) {
  assertCondition(Number.isSafeInteger(riderCount), `train snake session: a best run is a whole number of riders: ${String(riderCount)}`)
  assertCondition(riderCount >= 0, `train snake session: a best run has no fewer than 0 riders: ${riderCount}`)
}

/**
 * Train Snake for the games' worker, over the rules of `binding`, the games'
 * loaded WebAssembly binding. `drawSeed` gives the seed of each run, a whole
 * number under 2^32, and `drawRunId` a text that no other run has.
 */
export function trainSnakeGame({binding, drawSeed, drawRunId}) {
  const OutcomeKind = binding.trainSnakeOutcomeKindNames()
  const PhaseKind = binding.trainSnakePhaseKindNames()
  const PlayRefusal = binding.trainSnakePlayRefusalNames()

  function isBestRun({run, riderCountToBeat}) {
    return binding.trainSnakeRiderCount(run) > riderCountToBeat
  }

  function bestRiderCountOf({run, riderCountToBeat}) {
    const riderCount = binding.trainSnakeRiderCount(run)
    return Math.max(riderCount, riderCountToBeat)
  }

  // How long ago the train's last step was made, at most the interval to the
  // next one. The step before a crash was made a whole interval or more ago,
  // so a crashed train stands in its cells.
  function stepAgeMsOf({run, nowMs}) {
    const {phase} = run
    const stepIntervalMs = binding.trainSnakeStepIntervalMs(run)

    switch (phase.kind) {
      case PhaseKind.ready:
        return 0
      case PhaseKind.paused:
        return phase.waitedMs
      case PhaseKind.running:
      case PhaseKind.over:
        return Math.min(nowMs - phase.steppedAtMs, stepIntervalMs)
      default:
        return unreachable(phase.kind, "train snake session: a run in an unknown phase")
    }
  }

  function stateOf({session, nowMs}) {
    const {run, finishKey} = session
    const {kind, ending} = run.phase
    const previousTrain = binding.trainSnakePreviousTrain(run)
    const state = {
      kind,
      train: Array.from(run.train),
      previousTrain: Array.from(previousTrain),
      heading: binding.trainSnakeHeading(run),
      platform: run.platform,
      riderCount: binding.trainSnakeRiderCount(run),
      stepIntervalMs: binding.trainSnakeStepIntervalMs(run),
      stepAgeMs: stepAgeMsOf({run, nowMs}),
      bestRiderCount: bestRiderCountOf(session),
      isBestRun: isBestRun(session)
    }

    if (kind === PhaseKind.over) {
      return {...state, ending, finishKey}
    }

    return state
  }

  function stateAnswer({session, nowMs}) {
    const state = stateOf({session, nowMs})
    return {kind: AnswerKind.state, state}
  }

  function wakeOf({run}) {
    if (run.phase.kind !== PhaseKind.running) {
      return NO_WAKE
    }

    const stepIntervalMs = binding.trainSnakeStepIntervalMs(run)
    return {kind: WakeKind.due, atMs: run.phase.steppedAtMs + stepIntervalMs}
  }

  function stepOf({session, answers}) {
    return {session, answers, wake: wakeOf(session)}
  }

  function unchanged(session) {
    return stepOf({session, answers: []})
  }

  function drawn({session, nowMs}) {
    return stepOf({session, answers: [stateAnswer({session, nowMs})]})
  }

  function withNewRun({riderCountToBeat, nowMs}) {
    const seed = drawSeed()
    const run = binding.trainSnakeNewRun(seed)
    const finishKey = {list: HighScoreList.trainSnake, finishId: drawRunId()}
    return drawn({session: {run, finishKey, riderCountToBeat}, nowMs})
  }

  function start({options, nowMs}) {
    const {bestRiderCount} = options
    assertRiderCount(bestRiderCount)
    return withNewRun({riderCountToBeat: bestRiderCount, nowMs})
  }

  // Storage gives this run's own riders back once they are stored, so only a
  // count above them is another run's to beat.
  function reopen({session, action, nowMs}) {
    const {bestRiderCount} = action
    assertRiderCount(bestRiderCount)

    if (bestRiderCount <= binding.trainSnakeRiderCount(session.run)) {
      return drawn({session, nowMs})
    }

    const riderCountToBeat = Math.max(session.riderCountToBeat, bestRiderCount)
    return drawn({session: {...session, riderCountToBeat}, nowMs})
  }

  function newRun({session, action, nowMs}) {
    const {bestRiderCount} = action
    assertRiderCount(bestRiderCount)

    if (session.run.phase.kind !== PhaseKind.over) {
      return unchanged(session)
    }

    const heldBest = bestRiderCountOf(session)
    return withNewRun({riderCountToBeat: Math.max(heldBest, bestRiderCount), nowMs})
  }

  // The session after `outcome`, a change of its run, drawn where the rules
  // accept the change.
  function settled({session, outcome, nowMs}) {
    if (outcome.kind === OutcomeKind.refused) {
      return unchanged(session)
    }

    return drawn({session: {...session, run: outcome.run}, nowMs})
  }

  // A turn of a running train is seen at its next step, so it is held and
  // nothing is drawn.
  function turn({session, action, nowMs}) {
    const outcome = binding.trainSnakeTurn(session.run, {heading: action.heading, nowMs})
    const isQueued = outcome.kind === OutcomeKind.accepted && session.run.phase.kind === PhaseKind.running

    if (isQueued) {
      return unchanged({...session, run: outcome.run})
    }

    return settled({session, outcome, nowMs})
  }

  function act({session, action, nowMs}) {
    switch (action.kind) {
      case TrainSnakeActionKind.turn:
        return turn({session, action, nowMs})
      case TrainSnakeActionKind.pause:
        return settled({session, outcome: binding.trainSnakePause(session.run, nowMs), nowMs})
      case TrainSnakeActionKind.resume:
        return settled({session, outcome: binding.trainSnakeResume(session.run, nowMs), nowMs})
      case TrainSnakeActionKind.newRun:
        return newRun({session, action, nowMs})
      case TrainSnakeActionKind.reopen:
        return reopen({session, action, nowMs})
      default:
        return unreachable(action.kind, "train snake session: an action of unknown kind")
    }
  }

  // The answers that store what the step to `next` came to: the riders of the
  // best run, and the finish of a run it ended.
  function storeAnswersOf({session, next}) {
    const riderCount = binding.trainSnakeRiderCount(next.run)
    const isBoarded = riderCount > binding.trainSnakeRiderCount(session.run)
    const isBestStored = isBoarded && isBestRun(next)
    const answers = []

    if (isBestStored) {
      answers.push({kind: AnswerKind.store, value: {kind: TrainSnakeValueKind.best, riderCount}, finish: NO_FINISH})
    }

    if (next.run.phase.kind !== PhaseKind.over) {
      return answers
    }

    const finish = finishOf({...next.finishKey, score: riderCount})

    if (finish.kind === FinishKind.finished) {
      answers.push({kind: AnswerKind.store, value: {kind: TrainSnakeValueKind.none}, finish})
    }

    return answers
  }

  function wake({session, nowMs}) {
    const outcome = binding.trainSnakeTick(session.run, nowMs)

    // A browser's timer can fire a fraction of a millisecond early.
    if (outcome.kind === OutcomeKind.refused) {
      assertCondition(outcome.reason === PlayRefusal.notDue, `train snake session: a wake finds a running run: ${outcome.reason}`)
      return unchanged(session)
    }

    const next = {...session, run: outcome.run}
    const step = drawn({session: next, nowMs})
    const stored = storeAnswersOf({session, next})
    return {...step, answers: [...step.answers, ...stored]}
  }

  return Object.freeze({
    /** The first step of a session of `options`, `{bestRiderCount}`: a run that waits for its first press. */
    start,
    /** The step of what the rider did, an `action` of a `TrainSnakeActionKind`. */
    act,
    /** The step of a wake that is due: the train moves one cell. */
    wake
  })
}

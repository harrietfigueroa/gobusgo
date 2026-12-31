// What this browser keeps of Blackjack: one record, of the run and of the hand
// dealt last. Everything here is pure: what storage holds is handed in.
//
// Only a record's shape is judged here. Its cards and its actions are text that
// nothing here reads, so a record of the right shape can still be one that the
// rules refuse. The cards hold the dealer's hidden one, so nothing here puts a
// record in an error's text.
//
// Nothing of a run is undone, so of two records of one run the one of more hands
// is ahead, and then the one of more actions. Of two runs neither is: the one in
// storage stands.

/** The version of a record's shape. */
export const RUN_RECORD_VERSION = 1

/** What storage holds of Blackjack: `{kind: none}`, or `{kind: found, record}`. */
export const StoredRunKind = Object.freeze({none: "none", found: "found"})

export const NO_STORED_RUN = Object.freeze({kind: StoredRunKind.none})

/**
 * What a write of a record comes to: it is stored, it is left out since storage
 * holds a record it was not made from, or storage refused it and keeps none.
 */
export const RunWriteKind = Object.freeze({stored: "stored", behind: "behind", failed: "failed"})

const HANDS_NONE = 0
const ACTIONS_NONE = 0

function isObject(value) {
  return typeof value === "object" && value !== null
}

function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0
}

function isHand(value) {
  if (!isObject(value)) {
    return false
  }

  const {bet, cards, actions} = value
  const checks = [isCount(bet), typeof cards === "string", typeof actions === "string"]
  return !checks.includes(false)
}

/**
 * What `value`, parsed from storage, holds: a record is `{version, runId,
 * handNumber, chipsBefore, hand}`, whose `hand` is `{bet, cards, actions}`, or
 * `null` before the first deal, and any other value reads as none.
 */
export function storedRunOf(value) {
  if (!isObject(value)) {
    return NO_STORED_RUN
  }

  const {version, runId, handNumber, chipsBefore, hand} = value
  const checks = [
    version === RUN_RECORD_VERSION,
    typeof runId === "string",
    isCount(handNumber),
    isCount(chipsBefore),
    hand === null || isHand(hand)
  ]

  if (checks.includes(false)) {
    return NO_STORED_RUN
  }

  const undealt = {version, runId, handNumber, chipsBefore, hand: null}

  if (hand === null) {
    return {kind: StoredRunKind.found, record: undealt}
  }

  const {bet, cards, actions} = hand
  return {kind: StoredRunKind.found, record: {...undealt, hand: {bet, cards, actions}}}
}

// How far a run is played. A run not yet dealt has the number of its first hand,
// and is behind that hand.
function progressOf({handNumber, hand}) {
  if (hand === null) {
    return {handCount: HANDS_NONE, actionCount: ACTIONS_NONE}
  }

  return {handCount: handNumber, actionCount: hand.actions.length}
}

function fieldsOf({runId, handNumber, chipsBefore, hand}) {
  if (hand === null) {
    return [runId, handNumber, chipsBefore]
  }

  return [runId, handNumber, chipsBefore, hand.bet, hand.cards, hand.actions]
}

/** Whether `record` and `other` are the same record. */
export function isSameRecord({record, other}) {
  const fields = fieldsOf(record)
  const otherFields = fieldsOf(other)
  return JSON.stringify(fields) === JSON.stringify(otherFields)
}

/** Whether `record` is an earlier point of the run of `other`. */
export function isEarlierRecord({record, other}) {
  if (record.runId !== other.runId) {
    return false
  }

  const progress = progressOf(record)
  const otherProgress = progressOf(other)

  if (progress.handCount !== otherProgress.handCount) {
    return progress.handCount < otherProgress.handCount
  }

  return progress.actionCount < otherProgress.actionCount
}

/**
 * Whether the record of `value`, `{record, madeFrom}`, is not to be written over
 * `stored`, what storage holds at that moment. It is written over nothing, over
 * the very record it was made from, and over an earlier one of its own run.
 */
export function isWriteBehind({stored, value}) {
  if (stored.kind === StoredRunKind.none) {
    return false
  }

  const {record, madeFrom} = value
  const isUnchanged = madeFrom.kind === StoredRunKind.found && isSameRecord({record: stored.record, other: madeFrom.record})
  const isWritable = isUnchanged || isEarlierRecord({record: stored.record, other: record})
  return !isWritable
}

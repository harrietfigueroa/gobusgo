// What this browser keeps of Solitaire: one record, of the latest deal stored and
// how far it is played. Everything here is pure: what storage holds is handed in.
//
// Only a record's shape is judged here. Its deal and its moves are text that
// nothing here reads, so a record of the right shape can still be one that the
// rules refuse.
//
// Two tabs can hold two games, or one game at two points, and
// `isRecordAhead` is the one rule for which of two is ahead. A record is written
// over no record that is ahead of it, so the tab that is behind takes the
// other's game on.

import {SolitaireAgreementKind} from "./games_messages.js"

/** The version of a record's shape. */
export const RECORD_VERSION = 1

/** What storage holds of Solitaire: `{kind: none}`, or `{kind: found, record}`. */
export const StoredGameKind = Object.freeze({none: "none", found: "found"})

export const NO_STORED_GAME = Object.freeze({kind: StoredGameKind.none})

/** The agreement of a rider who was asked about no game. */
export const NO_AGREEMENT = Object.freeze({kind: SolitaireAgreementKind.none})

/**
 * What a write of a record comes to: it is stored, it is left out since the
 * record storage holds is ahead, or storage refused it.
 */
export const GameWriteKind = Object.freeze({stored: "stored", behind: "behind", failed: "failed"})

function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0
}

/**
 * What `value`, parsed from storage, holds: a record is `{version, dealNumber,
 * deal, moves, revision, elapsedMs, isWon}`, with whole numbers, two texts, and
 * a boolean, and any other value reads as none.
 */
export function storedGameOf(value) {
  const isObject = typeof value === "object" && value !== null

  if (!isObject) {
    return NO_STORED_GAME
  }

  const {version, dealNumber, deal, moves, revision, elapsedMs, isWon} = value
  const checks = [
    version === RECORD_VERSION,
    isCount(dealNumber),
    typeof deal === "string",
    typeof moves === "string",
    isCount(revision),
    isCount(elapsedMs),
    typeof isWon === "boolean"
  ]

  if (checks.includes(false)) {
    return NO_STORED_GAME
  }

  return {kind: StoredGameKind.found, record: {version, dealNumber, deal, moves, revision, elapsedMs, isWon}}
}

/**
 * Whether `record` is ahead of `other`, by what the two say of themselves: the
 * one of the later deal is, then a won one, then the one of the higher revision,
 * then the one of more time played. Two alike are not ahead of each other. A
 * revision comes before time, since the clock of a tab left open runs while the
 * rider plays in another.
 */
export function isRecordAhead({record, other}) {
  if (record.dealNumber !== other.dealNumber) {
    return record.dealNumber > other.dealNumber
  }

  if (record.isWon !== other.isWon) {
    return record.isWon
  }

  if (record.revision !== other.revision) {
    return record.revision > other.revision
  }

  return record.elapsedMs > other.elapsedMs
}

/** Whether `agreed` is to end the game of the deal `dealNumber`. */
export function isAgreedToEnd({agreed, dealNumber}) {
  return agreed.kind === SolitaireAgreementKind.deal && agreed.dealNumber === dealNumber
}

function isStarted({moves, elapsedMs}) {
  return moves !== "" || elapsedMs > 0
}

/**
 * Whether the game of `record` is gone on with, and not that of `other`, by a
 * rider who has `agreed` to end one: where it is ahead, and where `other` is a
 * later deal not begun, dealt before the rider was asked about the started game
 * of `record`.
 */
export function isRecordPreferred({record, other, agreed}) {
  if (isRecordAhead({record, other})) {
    return true
  }

  const isInPlay = isStarted(record) && !record.isWon
  const isUnasked = isInPlay && !isAgreedToEnd({agreed, dealNumber: record.dealNumber})
  const isLaterDeal = other.dealNumber > record.dealNumber
  const isDealUnplayed = isLaterDeal && !isStarted(other)
  return isUnasked && isDealUnplayed
}

function isSameRecord({record, other}) {
  for (const [name, field] of Object.entries(record)) {
    if (other[name] !== field) {
      return false
    }
  }

  return true
}

/**
 * Whether the record of `value`, `{record, refused, agreed}`, is not to be
 * written over `stored`, what storage holds at that moment, since the stored
 * record is preferred to it. A stored record that is the very one the rules
 * refused is preferred to nothing; one that another tab wrote in its place since
 * then can be.
 */
export function isBehind({stored, value}) {
  if (stored.kind === StoredGameKind.none) {
    return false
  }

  const {record, refused, agreed} = value
  const isRefused = refused.kind === StoredGameKind.found && isSameRecord({record: stored.record, other: refused.record})

  if (isRefused) {
    return false
  }

  return isRecordPreferred({record: stored.record, other: record, agreed})
}

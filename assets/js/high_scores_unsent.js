// The scores of this browser that are in no high score list yet, as the page
// changes them. Each call reads what storage holds at that moment, applies one
// rule to it, and writes the result in the same task, so a window changes what
// another one stored last and not what it read before.

import {finishNoted, givenScoresOf, initialsGiven, openDropped, scoreAnswered} from "./high_scores_progress.js"
import {storedSettings} from "./stored_settings.js"

const ENTRY_ID_BYTE_COUNT = 16
const HEXADECIMAL_RADIX = 16
const BYTE_DIGIT_COUNT = 2

/** An entry id, 128 bits of the browser's secure random source as 32 lowercase hexadecimal digits. */
export function drawEntryId() {
  const bytes = crypto.getRandomValues(new Uint8Array(ENTRY_ID_BYTE_COUNT))
  let entryId = ""

  for (const byte of bytes) {
    entryId += byte.toString(HEXADECIMAL_RADIX).padStart(BYTE_DIGIT_COUNT, "0")
  }

  return entryId
}

/** The unsent scores that `settings`, the stored settings, keep, with each entry id from `drawEntryId`. */
export function openUnsentScores({settings, drawEntryId}) {
  return Object.freeze({
    /** The unsent scores of every list under its name, each `{open, given}`. */
    read() {
      return settings.readHighScores().unsent
    },

    /** Whether they outlast the page. Where storage refuses them, the page alone keeps them. */
    isStored() {
      return settings.isHighScoresStored()
    },

    /** The scores that wait for an answer, `{entryId, list, score, initials}`, to be sent on each live connection. */
    listGiven() {
      return givenScoresOf(settings.readHighScores())
    },

    /** Notes `finish`, and returns `opened`, `outdone`, `seen`, or `unfit`, as a `HighScoreChangeKind` under `kind`. */
    note(finish) {
      const entryId = drawEntryId()
      return settings.changeHighScores((scores) => finishNoted({scores, finish, entryId}))
    },

    /** Gives the open score `entryId` of `list` its `initials`, and returns `given`, with the score `sending`, `waiting`, or `unknown`. */
    giveInitials({list, entryId, initials}) {
      return settings.changeHighScores((scores) => initialsGiven({scores, list, entryId, initials}))
    },

    /** Drops the open score `entryId` of `list`, skipped or no longer one the list takes, and returns `dropped` or `unknown`. */
    drop({list, entryId}) {
      return settings.changeHighScores((scores) => openDropped({scores, list, entryId}))
    },

    /**
     * Takes `answer`, a reply or an answer of the server, for the score `entryId`
     * of `list`, and returns `settled`, `reopened`, `kept`, or `unknown`. A
     * refused reply can name neither, so for a reply they are those of the score
     * that was sent.
     */
    takeAnswer({list, entryId, answer}) {
      const nextEntryId = drawEntryId()
      return settings.changeHighScores((scores) => scoreAnswered({scores, list, entryId, answer, nextEntryId}))
    }
  })
}

/** The unsent scores of this browser's local storage. */
export const unsentScores = openUnsentScores({settings: storedSettings, drawEntryId})

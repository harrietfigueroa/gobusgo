// Checks what the browser keeps of Solitaire: which stored values have a
// record's shape, which of two records is ahead, whether a record is written
// over what storage holds at that moment, and the deal and the moves as text.
// Records are stand-ins, as none of these rules plays a deal. Run it with
// `node test/scripts/solitaire_progress_check.mjs`; it exits non-zero on the
// first case that differs.

import {deepStrictEqual, strictEqual, throws} from "node:assert/strict"
import {SolitaireAgreementKind} from "../../assets/js/games_messages.js"
import {NO_AGREEMENT, NO_STORED_GAME, RECORD_VERSION, StoredGameKind, isBehind, isRecordAhead, isRecordPreferred, storedGameOf} from "../../assets/js/solitaire_progress.js"
import {cardsOf, movesOf, textOfCards, textOfMoves} from "../../assets/js/solitaire_record_text.js"

const CARD_COUNT = 52
const DEAL_TEXT = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
const NO_NUMBER = -1
const TURN_CODE = 257
const TURN_TEXT = "EB"
// The most a move of the core is, and the most two digits write.
const CARRY_CODE_MAX = 3583
const CODE_MAX = 4095
const MOVE_CODES = Object.freeze([0, TURN_CODE, CARRY_CODE_MAX, CODE_MAX])
const MOVES_TEXT = "AAEB3///"
const DIGIT_COUNT = 64
const MOVE_CODE_COUNT = 4096
const LARGE_NUMBER = 1_000_000_000
const played = {version: RECORD_VERSION, dealNumber: 3, deal: DEAL_TEXT, moves: TURN_TEXT, revision: 5, elapsedMs: 9000, isWon: false}

function found(record) {
  return {kind: StoredGameKind.found, record}
}

function agreedTo(dealNumber) {
  return {kind: SolitaireAgreementKind.deal, dealNumber}
}

function numbered(_value, index) {
  return index
}

function writeCardPastDigits() {
  textOfCards([DIGIT_COUNT])
}

function writeMovePastDigits() {
  textOfMoves([MOVE_CODE_COUNT])
}

// A record as storage gives it back, and with a field that none has.
const playedText = JSON.stringify(played)
const playedValue = JSON.parse(playedText)
deepStrictEqual(storedGameOf(playedValue), found(played), "a record reads as it was written")
deepStrictEqual(storedGameOf({...played, score: 1}), found(played), "a field no record has is left out")
deepStrictEqual(storedGameOf({...played, deal: "?", moves: "!"}), found({...played, deal: "?", moves: "!"}), "a text is for the rules to judge")

const unreadValues = [
  {name: "null", value: null},
  {name: "text", value: "game"},
  {name: "a number", value: 3},
  {name: "a list", value: []},
  {name: "an empty object", value: {}},
  {name: "another version", value: {...played, version: RECORD_VERSION + 1}},
  {name: "no deal number", value: {...played, dealNumber: undefined}},
  {name: "a negative deal number", value: {...played, dealNumber: -1}},
  {name: "a deal number past the whole numbers a double holds", value: {...played, dealNumber: Number.MAX_SAFE_INTEGER + 1}},
  {name: "a deal that is a list", value: {...played, deal: [0, 1]}},
  {name: "moves that are null", value: {...played, moves: null}},
  {name: "a revision that is text", value: {...played, revision: "5"}},
  {name: "a revision that is a fraction", value: {...played, revision: 1.5}},
  {name: "a negative time", value: {...played, elapsedMs: -1}},
  {name: "a time that is null", value: {...played, elapsedMs: null}},
  {name: "a win that is a number", value: {...played, isWon: 1}}
]

for (const {name, value} of unreadValues) {
  deepStrictEqual(storedGameOf(value), NO_STORED_GAME, `a stored value reads as no game: ${name}`)
}

// Which of two records is ahead: each is ahead of `played` by one number and
// behind it by every number that counts for less.
const orderedCases = [
  {name: "a later deal", record: {...played, dealNumber: 4, revision: 0, elapsedMs: 0}, other: {...played, isWon: true}},
  {name: "a win", record: {...played, isWon: true, revision: 1, elapsedMs: 0}, other: played},
  {name: "a higher revision", record: {...played, revision: 6, elapsedMs: 0}, other: played},
  {name: "more time played", record: {...played, elapsedMs: 9001}, other: played}
]

for (const {name, record, other} of orderedCases) {
  strictEqual(isRecordAhead({record, other}), true, `${name} is ahead`)
  strictEqual(isRecordAhead({record: other, other: record}), false, `and the other is behind ${name}`)
  strictEqual(isBehind({stored: found(record), value: {record: other, refused: NO_STORED_GAME, agreed: NO_AGREEMENT}}), true, `${name} is not written over`)
  strictEqual(isBehind({stored: found(other), value: {record, refused: NO_STORED_GAME, agreed: agreedTo(other.dealNumber)}}), false, `${name} is written`)
}

strictEqual(isRecordAhead({record: played, other: {...played}}), false, "two alike are not ahead of each other")
strictEqual(isBehind({stored: NO_STORED_GAME, value: {record: played, refused: NO_STORED_GAME, agreed: NO_AGREEMENT}}), false, "a record is written where there is none")
strictEqual(isBehind({stored: found(played), value: {record: {...played}, refused: NO_STORED_GAME, agreed: NO_AGREEMENT}}), false, "and over one alike")

// A started game against a later deal that is not begun, by a rider who was
// asked about no game, that game, or another.
const unplayed = {...played, dealNumber: 4, moves: "", revision: 0, elapsedMs: 0}
const preferredCases = [
  {name: "a started game", record: played, isPreferred: true},
  {name: "one undone to its deal", record: {...played, moves: ""}, isPreferred: true},
  {name: "a game asked about", record: played, agreed: agreedTo(played.dealNumber), isPreferred: false},
  {name: "a game after the one asked about", record: played, agreed: agreedTo(played.dealNumber - 1), isPreferred: true},
  {name: "a win", record: {...played, isWon: true}, isPreferred: false},
  {name: "a deal not begun", record: {...unplayed, dealNumber: 3}, isPreferred: false},
  {name: "a started game, once the later deal is begun", record: played, other: {...unplayed, moves: TURN_TEXT}, isPreferred: false},
  {name: "a later deal", record: {...unplayed, dealNumber: 5}, isPreferred: true}
]

for (const {name, record, other = unplayed, agreed = NO_AGREEMENT, isPreferred} of preferredCases) {
  strictEqual(isRecordPreferred({record, other, agreed}), isPreferred, `gone on with: ${name}`)
  strictEqual(isBehind({stored: found(record), value: {record: other, refused: NO_STORED_GAME, agreed}}), isPreferred, `kept in storage: ${name}`)
}

// A record the rules refused.
{
  const damaged = {...played, dealNumber: LARGE_NUMBER, deal: "?"}
  const value = {record: {...played, dealNumber: 1, revision: 0}, refused: found(damaged), agreed: NO_AGREEMENT}
  strictEqual(isBehind({stored: found({...damaged}), value}), false, "a refused record is written over, whatever its deal number is")
  strictEqual(isBehind({stored: found(played), value}), true, "a record another tab wrote in its place is not")
  strictEqual(isBehind({stored: found({...damaged, revision: 6}), value}), true, "nor is any but the very one refused")
}

// The deal and the moves as text.
{
  const cards = Array.from({length: CARD_COUNT}, numbered)
  strictEqual(textOfCards(cards), DEAL_TEXT, "a deal is a character a card")
  deepStrictEqual(cardsOf(DEAL_TEXT), cards, "and is read back")
  strictEqual(textOfMoves(MOVE_CODES), MOVES_TEXT, "a move is two characters")
  deepStrictEqual(movesOf(MOVES_TEXT), Array.from(MOVE_CODES), "and is read back")
  strictEqual(textOfMoves([]), "", "a game with no move has no text")
  deepStrictEqual(movesOf(""), [], "which reads as no move")
  deepStrictEqual(cardsOf("A?é"), [0, NO_NUMBER, NO_NUMBER], "a character that is no digit is no card")
  deepStrictEqual(movesOf("?AA?EB"), [NO_NUMBER, NO_NUMBER, TURN_CODE], "nor is it part of a move")
  deepStrictEqual(movesOf("EBE"), [TURN_CODE, NO_NUMBER], "half a move is none")
  throws(writeCardPastDigits, {message: /one digit/}, "a card past the digits")
  throws(writeMovePastDigits, {message: /two digits/}, "a move past two digits")
}

console.log("solitaire progress: all cases pass")

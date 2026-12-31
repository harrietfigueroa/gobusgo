// Checks the rules of the high scores on the page, over the kept scores of a
// browser. The first part plays each case by hand; the second takes every event,
// alone and after every other, to every state worth a name, where none may throw,
// break a rule of the page, or leave it waiting for ever. Run it with
// `node test/scripts/high_scores_state_check.mjs`; it exits non-zero on the first
// case that differs.

import {deepStrictEqual, ok, strictEqual, throws} from "node:assert/strict"
import {AssertionError} from "../../assets/js/core/assert.js"
import {FinishKind, HighScoreList} from "../../assets/js/games_messages.js"
import {HighScoreAnswerKind, HighScoreRefusal} from "../../assets/js/high_scores_progress.js"
import {
  FocusKind,
  LinkKind,
  SEND_BURST_COUNT,
  SEND_INTERVAL_MS,
  SILENCE_MS_MAX,
  PRESS_GUARD_MS,
  ViewEffectKind,
  ViewEventKind,
  caretIndexOf,
  finishShownOf,
  isKeptChange,
  isTimerNeeded
} from "../../assets/js/high_scores_state.js"
import {
  BLOCKED_TEXT,
  HEADING_TEXT,
  HINT_TEXT,
  LOADING_TEXT,
  NO_TEXT,
  OFFLINE_TEXT,
  OWN_ROW_TEXT,
  SAVING_TEXT,
  SHORT_TEXT,
  TOP_TEN_TEXT,
  UNAVAILABLE_TEXT,
  captionText,
  enteredText,
  notEnteredText,
  placeAsReadText,
  refusedText,
  scoreText,
  unansweredText,
  waitingText
} from "../../assets/js/high_scores_text.js"
import {BrowserStorage, INITIALS, OTHER_INITIALS, ROW_COUNT, SCORE, idOf, idsFrom, lists, pageOver, unsentOver} from "./high_scores_page.mjs"

const {sudokuEasy, sudokuMedium, trainSnake, solitaire, blackjack} = HighScoreList
const {entered, notEntered, refused, received, busy, unavailable} = HighScoreAnswerKind
const SECOND_MS = 1000
const FIRST_ROW_SCORE = 100
const ROW_SCORE_STEP = 10
// The place of `SCORE` among the rows of `tenRows`, and the tenth's score.
const PLACE = 4
const TENTH_SCORE = 190
const NO_LIST = 7

function kindOf({kind}) {
  return kind
}

function isSend({kind}) {
  return kind === ViewEffectKind.send
}

function sentIdOf({sending: {entryId}}) {
  return entryId
}

function isRead({kind}) {
  return kind === ViewEffectKind.read
}

function isFocus({kind}) {
  return kind === ViewEffectKind.focus
}

function isMarked({markText}) {
  return markText !== NO_TEXT
}

function isChosen(choice) {
  return choice.isChosen
}

// Ten rows of a timed list, the best first.
function tenRows() {
  const rows = []

  for (let index = 0; index < ROW_COUNT; index += 1) {
    rows.push({initials: OTHER_INITIALS, score: FIRST_ROW_SCORE + index * ROW_SCORE_STEP})
  }

  return rows
}

// A reply to a read, with `named` for the lists it names and no row in the others.
function replyOf(named = {}) {
  const shown = {}

  for (const list of lists) {
    shown[list] = {kind: "open", rows: []}
  }

  return {lists: {...shown, ...named}}
}

const solitaireReply = replyOf({[solitaire]: {kind: "open", rows: tenRows()}})

function effectOf({effects, kind}) {
  const found = effects.filter((effect) => effect.kind === kind)
  const kinds = Array.from(effects, kindOf)
  strictEqual(found.length, 1, `one ${kind} among ${kinds.join(", ")}`)
  return found[0]
}

function hasNone({effects, kind, name}) {
  const kinds = Array.from(effects, kindOf)
  strictEqual(kinds.includes(kind), false, name)
}

function link({page, link: kind = LinkKind.live}) {
  return page.act({kind: ViewEventKind.linked, link: kind})
}

function open({page, list = solitaire, isFromGame = false}) {
  return page.act({kind: ViewEventKind.opened, list, isFromGame})
}

function readLists({page, reply = solitaireReply, number = page.state().readNumber}) {
  return page.act({kind: ViewEventKind.listsRead, number, reply})
}

// A live page with its lists read and the screen open at Solitaire.
function readyPage(options) {
  const page = pageOver(options)
  link({page})
  open({page})
  readLists({page})
  return page
}

function askedPage(options) {
  const page = readyPage(options)
  page.finish()
  readLists({page})
  page.pass(SECOND_MS)
  return page
}

function type({page, text = INITIALS}) {
  return page.act({kind: ViewEventKind.typed, text})
}

function save({page, text = INITIALS}) {
  type({page, text})
  return page.act({kind: ViewEventKind.savePicked})
}

function savedPage(options) {
  const page = askedPage(options)
  save({page})
  return page
}

function givenOf({page, list = solitaire}) {
  return page.unsent.read()[list].given
}

function answer({page, list = solitaire, entryId = givenOf({page, list}).entryId, ...fields}) {
  return page.act({kind: ViewEventKind.answered, answer: {list, entryId, ...fields}})
}

function reply({page, list = solitaire, entryId = givenOf({page, list}).entryId, ...fields}) {
  return page.act({kind: ViewEventKind.replied, list, entryId, reply: {list, entryId, ...fields}})
}

// What the server answers to `savedPage`'s score.
function enteredFields() {
  const rows = tenRows()
  rows.splice(PLACE - 1, 0, {initials: INITIALS, score: SCORE})
  return {kind: entered, place: PLACE, initials: INITIALS, score: SCORE, rows: rows.slice(0, ROW_COUNT)}
}

// The lists read, late, malformed, and never.
{
  const page = pageOver()
  hasNone({effects: link({page}), kind: ViewEffectKind.read, name: "a page that starts asks for no list"})
  const {number} = effectOf({effects: open({page}), kind: ViewEffectKind.read})
  strictEqual(page.shown().messageText, LOADING_TEXT, "an opening reads the lists")
  strictEqual(page.focusTarget(), FocusKind.heading, "with focus on the heading")
  hasNone({effects: page.act({kind: ViewEventKind.finished}), kind: ViewEffectKind.read, name: "one read at a time"})
  readLists({page, number})
  const {rows, messageText, captionText: caption} = page.shown()
  strictEqual(messageText, NO_TEXT, "which are shown once they are read")
  strictEqual(caption, captionText(solitaire), "under their caption")
  deepStrictEqual(rows[0], {place: 1, initialsText: OTHER_INITIALS, scoreText: "1:40", markText: NO_TEXT, spokenText: OTHER_INITIALS}, "a row")
  page.act({kind: ViewEventKind.listPicked, list: trainSnake})
  deepStrictEqual(page.shown().rows[ROW_COUNT - 1], {place: ROW_COUNT, initialsText: "---", scoreText: NO_TEXT, markText: NO_TEXT, spokenText: "empty"}, "a row with no score")
}

{
  const page = pageOver()
  link({page})
  open({page})
  page.pass(SILENCE_MS_MAX - 1)
  strictEqual(page.shown().messageText, LOADING_TEXT, "a reply is waited for")
  page.pass(1)
  strictEqual(page.shown().messageText, UNAVAILABLE_TEXT, "for 20 seconds")
  strictEqual(page.shown().isRetryOffered, true, "and the lists can be read again")
  const first = page.state().readNumber
  const {number} = effectOf({effects: page.act({kind: ViewEventKind.retryPicked}), kind: ViewEffectKind.read})
  strictEqual(page.shown().messageText, LOADING_TEXT, "which waits again")
  strictEqual(page.shown().isRetryOffered, false, "with nothing to press meanwhile")
  readLists({page, number: first})
  strictEqual(page.shown().messageText, NO_TEXT, "a late reply is read all the same")
  readLists({page, number, reply: replyOf({[solitaire]: {kind: "unavailable"}})})
  strictEqual(page.shown().messageText, UNAVAILABLE_TEXT, "until the next one")
  readLists({page, number: first})
  strictEqual(page.shown().messageText, UNAVAILABLE_TEXT, "after which an earlier one says nothing")
}

{
  const [best, second] = tenRows()
  const unreadable = [
    {name: "no reply", reply: null},
    {name: "text", reply: "lists"},
    {name: "no lists", reply: {}},
    {name: "lists that are none", reply: {lists: 7}},
    {name: "no such list", reply: {lists: {}}},
    {name: "a list that is unavailable", reply: replyOf({[solitaire]: {kind: "unavailable"}})},
    {name: "a list of a later release", reply: replyOf({[solitaire]: {kind: "closed", rows: []}})},
    {name: "no rows", reply: replyOf({[solitaire]: {kind: "open"}})},
    {name: "rows that are none", reply: replyOf({[solitaire]: {kind: "open", rows: {length: 0}}})},
    {name: "a row that is none", reply: replyOf({[solitaire]: {kind: "open", rows: [null]}})},
    {name: "eleven rows", reply: replyOf({[solitaire]: {kind: "open", rows: [best, ...tenRows()]}})},
    {name: "initials of another form", reply: replyOf({[solitaire]: {kind: "open", rows: [{...best, initials: "<b>"}]}})},
    {name: "a score that is text", reply: replyOf({[solitaire]: {kind: "open", rows: [{...best, score: "100"}]}})},
    {name: "a score of none", reply: replyOf({[solitaire]: {kind: "open", rows: [{...best, score: 0}]}})},
    {name: "the worst first", reply: replyOf({[solitaire]: {kind: "open", rows: [second, best]}})}
  ]

  for (const {name, reply: damaged} of unreadable) {
    const page = pageOver()
    link({page})
    open({page})
    readLists({page, reply: damaged})
    strictEqual(page.shown().messageText, UNAVAILABLE_TEXT, `${name}: is not shown as an empty list`)
    strictEqual(page.shown().isRetryOffered, true, `${name}: and can be read again`)
    page.finish()
    strictEqual(page.shown().entry, null, `${name}: and asks for no initials`)
  }

  const page = pageOver()
  link({page})
  open({page})
  readLists({page, reply: replyOf({[solitaire]: {kind: "open", rows: [best, {...best, initials: INITIALS}, second]}})})
  strictEqual(page.shown().messageText, NO_TEXT, "equal scores are in order")
}

// The page live, not live, and live again, and a server without the high scores.
{
  const page = pageOver()
  open({page})
  strictEqual(page.shown().messageText, OFFLINE_TEXT, "a page that is not live")
  strictEqual(page.shown().isRetryOffered, false, "with nothing to try")
  effectOf({effects: link({page}), kind: ViewEffectKind.read})
  readLists({page})
  strictEqual(page.shown().rows.length, ROW_COUNT, "reads the lists once it is")
  link({page, link: LinkKind.offline})
  strictEqual(page.shown().messageText, OFFLINE_TEXT, "a connection is lost")
  strictEqual(page.shown().rows.length, 0, "with its list")
  effectOf({effects: link({page}), kind: ViewEffectKind.read})
  strictEqual(page.shown().messageText, LOADING_TEXT, "which is read again once the page is live")
  readLists({page})
  strictEqual(page.shown().rows.length, ROW_COUNT, "before it is shown")
  hasNone({effects: link({page}), kind: ViewEffectKind.read, name: "the same link again changes nothing"})
  link({page, link: LinkKind.unserved})
  strictEqual(page.shown().messageText, UNAVAILABLE_TEXT, "an older server has no lists")
  strictEqual(page.shown().isRetryOffered, false, "and is asked for none")
  const effects = page.finish()
  hasNone({effects, kind: ViewEffectKind.read, name: "nor at a finish"})
  strictEqual(page.shown().noteText, waitingText({isOffline: false, hasInitials: false, isStored: true}), "the score is kept")
}

// A read that is on its way as the connection is lost.
{
  const page = pageOver()
  link({page})
  open({page})
  const first = page.state().readNumber
  link({page, link: LinkKind.offline})
  const {number} = effectOf({effects: link({page}), kind: ViewEffectKind.read})
  ok(number > first, "is asked for again")
  readLists({page, number: first})
  strictEqual(page.shown().messageText, LOADING_TEXT, "and a reply from before the page came live is not read")
  page.pass(SILENCE_MS_MAX)
  strictEqual(page.shown().messageText, UNAVAILABLE_TEXT, "and waited for from then on")
}

// A finish that enters, and the initials.
{
  const page = readyPage()
  effectOf({effects: page.finish(), kind: ViewEffectKind.read})
  const {entry, rows, noteText} = page.shown()
  deepStrictEqual(entry, {resultText: scoreText({list: solitaire, score: SCORE}), placeText: placeAsReadText(PLACE), letters: NO_TEXT, hintText: HINT_TEXT, isRefused: false}, "a finish that enters is asked for its initials")
  deepStrictEqual(rows, [], "in the list's place")
  strictEqual(noteText, NO_TEXT, "with no other word")
  strictEqual(page.focusTarget(), FocusKind.field, "and focus is in the field")
  deepStrictEqual(page.offeredLists(), [solitaire], "the Games tab offers it")
  readLists({page})

  const typings = [
    {text: "a", letters: "A", name: "a lower case letter is raised"},
    {text: "Ab", letters: "AB", name: "as the next is"},
    {text: "AB1", letters: "AB", name: "a digit is dropped"},
    {text: "AB c", letters: "ABC", name: "and a space"},
    {text: "ABCD", letters: "ABC", name: "a fourth letter is dropped"},
    {text: " 1.x-y z!", letters: "XYZ", name: "a paste gives its first three letters"},
    {text: "\u{1F600}q", letters: "Q", name: "a picture is no letter"},
    {text: "éßıſK", letters: NO_TEXT, name: "nor is one that is not from A to Z, though its capital be one"},
    {text: "é", letters: "E", name: "a letter with its accent apart is that letter"},
    {text: "", letters: NO_TEXT, name: "a field can be emptied"}
  ]

  for (const {text, letters, name} of typings) {
    type({page, text})
    strictEqual(page.shown().entry.letters, letters, name)
  }

  const carets = [
    {text: "ada", caretIndex: 1, expected: 1, name: "a letter raised in the middle leaves the caret after it"},
    {text: "a1da", caretIndex: 2, expected: 1, name: "a character that is dropped takes the caret back"},
    {text: "ADXA", caretIndex: 3, expected: 3, name: "a letter put in before the last stays before the caret"},
    {text: "ADAX", caretIndex: 4, expected: 3, name: "a fourth letter leaves the caret at the end"},
    {text: " ada", caretIndex: 0, expected: 0, name: "a caret at the start stays there"}
  ]

  for (const {text, caretIndex, expected, name} of carets) {
    strictEqual(caretIndexOf({text, caretIndex}), expected, name)
  }

  for (const text of ["", "ad"]) {
    type({page, text})
    const effects = page.act({kind: ViewEventKind.savePicked})
    strictEqual(page.shown().entry.hintText, SHORT_TEXT, `${text.length} letters are too few`)
    strictEqual(page.shown().entry.isRefused, true, "which the field is told of")
    effectOf({effects, kind: ViewEffectKind.focus})
    hasNone({effects, kind: ViewEffectKind.send, name: "and nothing is sent"})
  }

  strictEqual(page.shown().entry.letters, "AD", "the letters stay")
  type({page, text: "ada"})
  strictEqual(page.shown().entry.hintText, HINT_TEXT, "until the next one")
  const effects = page.act({kind: ViewEventKind.savePicked})
  const {sending} = effectOf({effects, kind: ViewEffectKind.send})
  deepStrictEqual(sending, {entryId: givenOf({page}).entryId, list: solitaire, score: SCORE, initials: INITIALS}, "three letters are saved and sent")
  strictEqual(page.shown().noteText, SAVING_TEXT, "which is said")
  strictEqual(page.shown().entry, null, "and the list is back")
  const savedState = page.state()
  strictEqual(isTimerNeeded(savedState), true, "the timer runs for its answer")
  hasNone({effects: page.act({kind: ViewEventKind.savePicked}), kind: ViewEffectKind.send, name: "a second press sends nothing"})
  deepStrictEqual(page.offeredLists(), [], "and nothing is offered any more")
  reply({page, kind: received})
  strictEqual(page.shown().noteText, SAVING_TEXT, "until its answer")
  const answered = answer({page, ...enteredFields()})
  strictEqual(page.shown().outcomeText, enteredText({list: solitaire, score: SCORE, place: PLACE}), "the place the server gave")
  strictEqual(page.shown().rows[PLACE - 1].markText, OWN_ROW_TEXT, "the rider's row is marked")
  strictEqual(page.shown().rows.filter(isMarked).length, 1, "and no other")
  effectOf({effects: answered, kind: ViewEffectKind.focus})
  strictEqual(page.focusTarget(), FocusKind.ownRow, "and has focus")
  strictEqual(page.shown().noteText, NO_TEXT, "nothing is kept")
  strictEqual(givenOf({page}), null, "nor waits")
  const answeredState = page.state()
  strictEqual(isTimerNeeded(answeredState), false, "nor needs the timer")
}

// Scores that do not enter: a tie with the tenth, a worse one, and a list that filled.
for (const {name, score} of [{name: "a tie with the tenth", score: TENTH_SCORE}, {name: "a worse one", score: TENTH_SCORE + 1}]) {
  const page = readyPage()
  page.finish({score})
  strictEqual(page.unsent.read()[solitaire].open.score, score, `${name}: and is kept until its list is read`)
  strictEqual(page.shown().outcomeText, NO_TEXT, `${name}: with nothing said of it`)
  readLists({page})
  strictEqual(page.shown().entry, null, `${name}: asks for no initials`)
  strictEqual(page.shown().outcomeText, notEnteredText({list: solitaire, score}), `${name}: and says so`)
  strictEqual(page.unsent.read()[solitaire].open, null, `${name}: and is dropped`)
}

{
  const page = readyPage()
  page.finish({score: TENTH_SCORE - 1})
  strictEqual(page.shown().entry.placeText, placeAsReadText(ROW_COUNT), "a score just better than the tenth is the tenth")
  const rows = tenRows()
  rows[ROW_COUNT - 1] = {initials: INITIALS, score: TENTH_SCORE - 1}
  readLists({page, reply: replyOf({[solitaire]: {kind: "open", rows}})})
  strictEqual(page.shown().entry, null, "until another takes the place")
  strictEqual(page.shown().outcomeText, notEnteredText({list: solitaire, score: TENTH_SCORE - 1}), "which is said")
  page.act({kind: ViewEventKind.closed})
  open({page})
  strictEqual(page.shown().outcomeText, NO_TEXT, "once")
}

// A list from before the page came live judges no score: the server can have started
// again with a list that an operator emptied.
{
  const page = pageOver()
  const own = {list: solitaire, finishId: "after"}
  const isTopTen = () => finishShownOf({state: page.state(), ...own}).isTopTen
  link({page})
  open({page})
  readLists({page})
  page.act({kind: ViewEventKind.closed})
  link({page, link: LinkKind.offline})
  hasNone({effects: link({page}), kind: ViewEffectKind.read, name: "a page with nothing to ask about reads no list as it comes live"})
  const effects = page.finish({score: TENTH_SCORE + 1, finishId: own.finishId})
  hasNone({effects, kind: ViewEffectKind.drop, name: "a score is not dropped by a list of an earlier connection"})
  effectOf({effects, kind: ViewEffectKind.read})
  readLists({page, reply: replyOf()})
  deepStrictEqual(page.offeredLists(), [solitaire], "and is asked for once the list is read")
  strictEqual(isTopTen(), true, "on the end screen too")
  link({page, link: LinkKind.offline})
  link({page})
  deepStrictEqual(page.offeredLists(), [], "no list of an earlier connection has a score offered")
  strictEqual(isTopTen(), false, "nor promises it a place")
  open({page})
  strictEqual(page.shown().entry, null, "nor has it asked for its initials")
  readLists({page})
  strictEqual(page.shown().outcomeText, notEnteredText({list: solitaire, score: TENTH_SCORE + 1}), "until the list is read, which can have filled")
}

{
  const storage = new BrowserStorage()
  const ids = idsFrom(0)
  const page = readyPage({storage, ids})
  const other = unsentOver({storage, ids})
  page.act({kind: ViewEventKind.closed})
  link({page, link: LinkKind.offline})
  link({page})
  other.note({kind: FinishKind.finished, finishId: "both", list: solitaire, score: SCORE})
  effectOf({effects: page.act({kind: ViewEventKind.keptChanged}), kind: ViewEffectKind.read})
}

// A reply and an answer judge the scores of the lists they bring alone.
{
  const page = savedPage()
  const rows = new Array(ROW_COUNT).fill({initials: OTHER_INITIALS, score: SCORE})
  const full = {kind: "open", rows}
  readLists({page, number: page.state().readNumber + 1, reply: replyOf({[solitaire]: {kind: "open", rows: tenRows()}, [trainSnake]: full})})
  page.finish({list: trainSnake, score: SCORE - 1})
  answer({page, ...enteredFields()})
  const openScore = () => page.unsent.read()[trainSnake].open
  strictEqual(openScore().score, SCORE - 1, "an answer drops no score of another list")
  readLists({page, number: page.state().readNumber + 1, reply: replyOf({[trainSnake]: {kind: "unavailable"}})})
  strictEqual(openScore().score, SCORE - 1, "nor does a list that cannot be read")
  readLists({page, number: page.state().appliedNumber + 1, reply: replyOf({[trainSnake]: full})})
  strictEqual(openScore(), null, "and one that is read does")
}

// Focus and the rider's own row, which goes and comes back with the list.
{
  const ownReply = replyOf({[solitaire]: {kind: "open", rows: enteredFields().rows}})
  const cases = [
    {name: "entered, then not live", happen: [(page) => answer({page, ...enteredFields()}), (page) => link({page, link: LinkKind.offline})], movedCount: 1},
    {name: "not live, then entered", happen: [(page) => link({page, link: LinkKind.offline}), (page) => answer({page, ...enteredFields()})], movedCount: 0}
  ]

  for (const {name, happen, movedCount} of cases) {
    const page = savedPage()
    let count = 0

    for (const step of happen) {
      const moves = step(page).filter(isFocus)
      count += moves.length
    }

    strictEqual(count, movedCount, `${name}: focus goes to the row as it enters, where it is shown`)
    strictEqual(page.shown().rows.length, 0, `${name}: no row is shown`)
    strictEqual(page.focusTarget(), FocusKind.heading, `${name}: so focus belongs on the heading`)
    hasNone({effects: link({page}), kind: ViewEffectKind.focus, name: `${name}: a page that comes live moves no focus`})
    hasNone({effects: readLists({page, reply: ownReply}), kind: ViewEffectKind.focus, name: `${name}: nor do the rows as they come back`})
    strictEqual(page.shown().rows[PLACE - 1].markText, OWN_ROW_TEXT, `${name}: with the row marked`)
    strictEqual(page.focusTarget(), FocusKind.ownRow, `${name}: which a control that goes gives focus to`)
    const effects = page.act({kind: ViewEventKind.listPicked, list: blackjack})
    hasNone({effects, kind: ViewEffectKind.focus, name: `${name}: another list leaves focus on its button`})
  }
}

{
  const page = pageOver()
  page.finish({list: blackjack})
  const {entryId} = page.unsent.read()[blackjack].open
  page.unsent.giveInitials({list: blackjack, entryId, initials: INITIALS})
  link({page})
  open({page})
  readLists({page})
  page.finish()
  save({page})
  answer({page, ...enteredFields()})
  const row = {initials: INITIALS, score: SCORE}
  const effects = answer({page, list: blackjack, kind: entered, place: 1, ...row, rows: [row]})
  strictEqual(givenOf({page, list: blackjack}), null, "a score of another list enters")
  hasNone({effects, kind: ViewEffectKind.focus, name: "and moves no focus from where the rider is"})
}

// Skip.
{
  const page = readyPage()
  page.finish()
  page.pass(PRESS_GUARD_MS - 1)
  page.act({kind: ViewEventKind.skipPicked})
  ok(page.shown().entry !== null, "a second press of what opened the field skips nothing")
  page.pass(1)
  const effects = page.act({kind: ViewEventKind.skipPicked})
  strictEqual(page.shown().entry, null, "a skip after it does")
  strictEqual(page.unsent.read()[solitaire].open, null, "and the score is gone")
  effectOf({effects, kind: ViewEffectKind.focus})
  strictEqual(page.focusTarget(), FocusKind.heading, "focus goes back to the heading")
  hasNone({effects: page.act({kind: ViewEventKind.skipPicked}), kind: ViewEffectKind.drop, name: "a skip of nothing"})
}

// Each reply and each answer that settles a score, for this one, for another, and
// from a page that has been closed and opened meanwhile.
{
  const score = SCORE
  const list = solitaire
  const cases = [
    {name: "not entered", fields: {kind: notEntered}, text: notEnteredText({list, score})},
    {name: "impossible", fields: {kind: refused, reason: "impossible"}, text: refusedText({list, score})},
    {name: "malformed", fields: {kind: refused, reason: "malformed"}, text: refusedText({list, score})},
    {name: "refused for a later release's reason", fields: {kind: refused, reason: "tooOld"}, text: refusedText({list, score})},
    {name: "entered with no place", fields: {...enteredFields(), place: null}, text: NO_TEXT},
    {name: "entered at another place", fields: {...enteredFields(), place: PLACE + 1}, text: NO_TEXT},
    {name: "entered past the list", fields: {...enteredFields(), place: ROW_COUNT + 1}, text: NO_TEXT},
    {name: "entered with no list", fields: {...enteredFields(), rows: null}, text: NO_TEXT},
    {name: "entered", fields: enteredFields(), text: enteredText({list, score, place: PLACE})},
    {name: "entered before with other initials", fields: {kind: entered, place: 1, initials: OTHER_INITIALS, score: FIRST_ROW_SCORE, rows: tenRows()}, text: enteredText({list, score: FIRST_ROW_SCORE, place: 1})}
  ]

  for (const {name, fields, text} of cases) {
    for (const hear of [answer, reply]) {
      const page = savedPage()
      const {entryId} = givenOf({page})
      hear({page, ...fields, entryId: idOf(0)})
      strictEqual(page.shown().noteText, SAVING_TEXT, `${name}: for another score`)
      hear({page, ...fields})
      strictEqual(givenOf({page}), null, `${name}: settles the score`)
      strictEqual(page.shown().outcomeText, text, `${name}: and says`)
      strictEqual(page.shown().noteText, NO_TEXT, `${name}: and nothing is kept`)
      const shown = page.shown()
      hear({page, ...fields, entryId})
      deepStrictEqual(page.shown(), shown, `${name}: and once`)
    }

    const late = savedPage()
    late.act({kind: ViewEventKind.closed})
    late.pass(SILENCE_MS_MAX)
    hasNone({effects: answer({page: late, ...fields}), kind: ViewEffectKind.focus, name: `${name}: a closed window takes no focus`})
    open({page: late, list: null})
    strictEqual(late.shown().outcomeText, text, `${name}: is said at the next opening`)
    strictEqual(late.focusTarget(), FocusKind.heading, `${name}: from the heading on`)
  }
}

// Refused initials: the score is asked for again, with no letters.
{
  const page = savedPage()
  const {entryId} = givenOf({page})
  answer({page, kind: refused, reason: HighScoreRefusal.initials})
  const {entry} = page.shown()
  deepStrictEqual([entry.hintText, entry.isRefused, entry.letters], [BLOCKED_TEXT, true, NO_TEXT], "refused initials are asked for again")
  strictEqual(page.focusTarget(), FocusKind.field, "in the field")
  answer({page, entryId, kind: refused, reason: HighScoreRefusal.initials})
  page.act({kind: ViewEventKind.savePicked})
  strictEqual(page.shown().entry.hintText, SHORT_TEXT, "a press with none says what is missing")
  type({page, text: "b"})
  strictEqual(page.shown().entry.hintText, HINT_TEXT, "and the next letter clears it")
  const {sending} = effectOf({effects: save({page, text: OTHER_INITIALS}), kind: ViewEffectKind.send})
  strictEqual(sending.initials, OTHER_INITIALS, "others are sent")
  ok(sending.entryId !== entryId, "under an id of their own")
}

{
  const page = savedPage()
  const effects = answer({page, kind: refused, reason: HighScoreRefusal.initials})
  effectOf({effects, kind: ViewEffectKind.read})
  const rows = new Array(ROW_COUNT).fill({initials: OTHER_INITIALS, score: 1})
  readLists({page, reply: replyOf({[solitaire]: {kind: "open", rows}})})
  strictEqual(page.shown().outcomeText, notEnteredText({list: solitaire, score: SCORE}), "refused initials of a score that has been passed meanwhile")
}

// Answers that leave the score where it is, and 20 seconds of none.
{
  const kinds = [busy, unavailable, "queued", undefined]

  for (const kind of kinds) {
    for (const hear of [answer, reply]) {
      const page = savedPage()
      const kept = givenOf({page})
      const {rows} = page.shown()
      hear({page, kind})
      deepStrictEqual(givenOf({page}), kept, `${kind}: the score is kept`)
      strictEqual(page.shown().noteText, unansweredText(true), `${kind}: which is said`)
      deepStrictEqual(page.shown().rows, rows, `${kind}: beside the list`)
      const effects = page.act({kind: ViewEventKind.retryPicked})
      strictEqual(effectOf({effects, kind: ViewEffectKind.send}).sending.entryId, kept.entryId, `${kind}: and it can be sent again, under its id`)
      hasNone({effects, kind: ViewEffectKind.read, name: `${kind}: with the list as it is`})
      answer({page, ...enteredFields()})
      strictEqual(page.focusTarget(), FocusKind.ownRow, `${kind}: and enters`)
    }
  }

  const page = savedPage()
  reply({page, kind: received})
  page.pass(SILENCE_MS_MAX - 1)
  strictEqual(page.shown().noteText, SAVING_TEXT, "an answer is waited for")
  page.pass(1)
  strictEqual(page.shown().noteText, unansweredText(true), "for 20 seconds")
  strictEqual(page.shown().isRetryOffered, true, "after which it can be sent again")
  answer({page, ...enteredFields()})
  strictEqual(page.shown().outcomeText, enteredText({list: solitaire, score: SCORE, place: PLACE}), "a late answer counts")
}

for (const damaged of [null, undefined, NO_LIST, "answer", [], {}, {list: "chess"}, {list: solitaire}, {list: "constructor", entryId: idOf(1), kind: entered}]) {
  const page = savedPage()
  page.act({kind: ViewEventKind.answered, answer: damaged})
  strictEqual(page.shown().noteText, SAVING_TEXT, `an answer that is none changes nothing: ${JSON.stringify(damaged)}`)
}

// The connection lost while a score is on its way, and while it is written.
{
  const page = savedPage()
  link({page, link: LinkKind.offline})
  strictEqual(page.shown().noteText, waitingText({isOffline: true, hasInitials: true, isStored: true}), "a score sent before the connection was lost")
  page.pass(SECOND_MS)
  hasNone({effects: link({page}), kind: ViewEffectKind.send, name: "is not sent twice at once"})
  strictEqual(page.shown().noteText, SAVING_TEXT, "and still waits")
  const {sending} = effectOf({effects: page.pass(SILENCE_MS_MAX), kind: ViewEffectKind.send})
  strictEqual(sending.entryId, givenOf({page}).entryId, "but once its 20 seconds are over")
  hasNone({effects: page.pass(SILENCE_MS_MAX), kind: ViewEffectKind.send, name: "and once on a connection"})
  link({page, link: LinkKind.offline})
  effectOf({effects: link({page}), kind: ViewEffectKind.send})
}

{
  const page = askedPage()
  type({page, text: "ad"})
  link({page, link: LinkKind.offline})
  strictEqual(page.shown().entry.letters, "AD", "a lost connection leaves the letters")
  const effects = save({page})
  hasNone({effects, kind: ViewEffectKind.send, name: "and they are saved without one"})
  strictEqual(page.shown().noteText, waitingText({isOffline: true, hasInitials: true, isStored: true}), "which is said")
  effectOf({effects: link({page}), kind: ViewEffectKind.send})
}

// A read that fails under the field.
{
  const page = readyPage()
  page.finish()
  type({page, text: "a"})
  page.pass(SILENCE_MS_MAX)
  strictEqual(page.shown().entry.letters, "A", "a read that fails leaves the letters too")
  page.act({kind: ViewEventKind.closed})
  open({page})
  strictEqual(page.shown().entry, null, "and nothing is asked anew by a list that is not read")
}

// A score finished with no connection.
{
  const page = pageOver()
  page.finish()
  const {open: {finishId}} = page.unsent.read()[solitaire]
  const own = {list: solitaire, finishId}
  const noteText = waitingText({isOffline: true, hasInitials: false, isStored: true})
  deepStrictEqual(finishShownOf({state: page.state(), ...own}), {buttonText: HEADING_TEXT, isTopTen: false, noteText}, "the end screen says that the score is kept")
  open({page})
  strictEqual(page.shown().noteText, noteText, "and so does the list")
  page.act({kind: ViewEventKind.closed})
  effectOf({effects: link({page}), kind: ViewEffectKind.read})
  deepStrictEqual(page.offeredLists(), [], "nothing is offered before the lists are read")
  readLists({page})
  deepStrictEqual(page.offeredLists(), [solitaire], "a score that still enters is")
  deepStrictEqual(finishShownOf({state: page.state(), ...own}), {buttonText: TOP_TEN_TEXT, isTopTen: true, noteText: NO_TEXT}, "on the end screen too")
  deepStrictEqual(finishShownOf({state: page.state(), list: solitaire, finishId: "another"}), {buttonText: HEADING_TEXT, isTopTen: false, noteText: NO_TEXT}, "of its own game alone")
  open({page})
  save({page})
  page.finish({finishId: "better", score: FIRST_ROW_SCORE})
  deepStrictEqual(finishShownOf({state: page.state(), list: solitaire, finishId: "better"}), {buttonText: HEADING_TEXT, isTopTen: false, noteText: NO_TEXT}, "a finish beside a score that waits is asked for later")
  answer({page, ...enteredFields()})
  strictEqual(page.shown().entry.resultText, scoreText({list: solitaire, score: FIRST_ROW_SCORE}), "once that one is settled")
}

// Lists chosen, the way back, and the window closed and opened.
{
  const page = pageOver()
  link({page})
  open({page, list: blackjack, isFromGame: true})
  readLists({page})
  strictEqual(page.shown().backText, "Back to Blackjack", "the finished game can be shown again")
  strictEqual(effectOf({effects: page.act({kind: ViewEventKind.backPicked}), kind: ViewEffectKind.goBack}).list, blackjack, "by its button")
  deepStrictEqual(page.shown().levels, [], "Blackjack has no levels")
  const effects = page.act({kind: ViewEventKind.listPicked, list: sudokuEasy})
  strictEqual(effectOf({effects, kind: ViewEffectKind.announce}).text, "Sudoku, fastest easy solves.", "a list that is chosen is said")
  hasNone({effects, kind: ViewEffectKind.focus, name: "and focus stays on its button"})
  strictEqual(page.shown().backText, "Back to Blackjack", "the way back stays")
  page.act({kind: ViewEventKind.listPicked, list: sudokuMedium})
  const chosenGames = page.shown().games.filter(isChosen)
  deepStrictEqual(chosenGames, [{list: sudokuEasy, text: "Sudoku", isChosen: true}], "one game is chosen")
  const chosenLevels = page.shown().levels.filter(isChosen)
  deepStrictEqual(chosenLevels, [{list: sudokuMedium, text: "Medium", isChosen: true}], "and one level")
  page.act({kind: ViewEventKind.closed})
  open({page, list: null})
  strictEqual(page.shown().captionText, captionText(sudokuMedium), "an opening of no list is at the last")
  strictEqual(page.shown().backText, NO_TEXT, "with no game to go back to")
  hasNone({effects: page.act({kind: ViewEventKind.backPicked}), kind: ViewEffectKind.goBack, name: "nor a way"})
  throws(() => open({page, list: "chess"}), AssertionError, "a list there is not cannot be opened")
  throws(() => page.act({kind: ViewEventKind.listPicked, list: "chess"}), AssertionError, "nor chosen")
  throws(() => page.act({kind: "none"}), AssertionError, "and an event there is not is no event")
}

{
  const page = askedPage()
  type({page, text: "ad"})
  page.act({kind: ViewEventKind.listPicked, list: blackjack})
  strictEqual(page.shown().entry, null, "a rider can leave the field for another list")
  page.act({kind: ViewEventKind.listPicked, list: solitaire})
  strictEqual(page.shown().entry.letters, NO_TEXT, "and comes back to an empty one")
  save({page})
  answer({page, ...enteredFields()})
  page.act({kind: ViewEventKind.listPicked, list: solitaire})
  strictEqual(page.shown().rows[PLACE - 1].markText, OWN_ROW_TEXT, "the chosen list pressed again changes nothing")
  readLists({page, number: page.state().readNumber + 1, reply: replyOf({[solitaire]: {kind: "open", rows: enteredFields().rows}})})
  strictEqual(page.shown().rows[PLACE - 1].markText, OWN_ROW_TEXT, "nor does the same list read again")
  readLists({page, number: page.state().appliedNumber + 1})
  strictEqual(page.shown().outcomeText, NO_TEXT, "but a list that has changed takes the place back")
  strictEqual(page.shown().rows.filter(isMarked).length, 0, "and the mark")
}

// Another window that settles, replaces, or gives the score that is asked for.
{
  const storage = new BrowserStorage()
  const ids = idsFrom(0)
  const page = askedPage({storage, ids})
  const other = unsentOver({storage, ids})
  type({page})
  other.note({kind: FinishKind.finished, finishId: "better", list: solitaire, score: FIRST_ROW_SCORE - 1})
  const effects = page.act({kind: ViewEventKind.savePicked})
  hasNone({effects, kind: ViewEffectKind.send, name: "initials for a score that another window has bettered"})
  const {entry} = page.shown()
  deepStrictEqual([entry.resultText, entry.placeText, entry.letters], [scoreText({list: solitaire, score: FIRST_ROW_SCORE - 1}), placeAsReadText(1), INITIALS], "are not sent with the better one before the rider has seen it")
  const {entryId} = other.read()[solitaire].open
  other.giveInitials({list: solitaire, entryId, initials: OTHER_INITIALS})
  page.act({kind: ViewEventKind.keptChanged})
  strictEqual(page.shown().entry, null, "one that another window saved is not asked for")
  strictEqual(page.shown().noteText, unansweredText(true), "and waits")
  other.takeAnswer({list: solitaire, entryId, answer: {kind: entered}})
  page.act({kind: ViewEventKind.retryPicked})
  strictEqual(page.shown().noteText, NO_TEXT, "until it is settled there")
}

// A game that two windows show finished is noted by one of them, and the other hears
// of it as a change of what is kept.
{
  const storage = new BrowserStorage()
  const ids = idsFrom(0)
  const page = pageOver({storage, ids})
  const other = unsentOver({storage, ids})
  link({page})
  other.note({kind: FinishKind.finished, finishId: "both", list: solitaire, score: FIRST_ROW_SCORE - 1})
  const reads = page.act({kind: ViewEventKind.keptChanged}).filter(isRead)
  strictEqual(reads.length, 1, "a score that another window kept has its list read where it was not")
  readLists({page})
  const {isTopTen} = finishShownOf({state: page.state(), list: solitaire, finishId: "both"})
  strictEqual(isTopTen, true, "and is asked for its initials here too")
  hasNone({effects: page.act({kind: ViewEventKind.keptChanged}), kind: ViewEffectKind.read, name: "a list that was read"})
}

// Six kept scores on one connection, and more within the page's limit.
{
  const page = pageOver()

  for (const list of lists) {
    page.finish({list})
    const {entryId} = page.unsent.read()[list].open
    page.unsent.giveInitials({list, entryId, initials: INITIALS})
  }

  const sends = link({page}).filter(isSend)
  strictEqual(sends.length, SEND_BURST_COUNT, "every kept score is sent as the page comes live")
  const sentIds = Array.from(sends, sentIdOf)
  strictEqual(new Set(sentIds).size, SEND_BURST_COUNT, "each once")
  open({page, list: blackjack})
  reply({page, list: blackjack, kind: busy})
  hasNone({effects: page.act({kind: ViewEventKind.retryPicked}), kind: ViewEffectKind.send, name: "a seventh waits"})
  strictEqual(page.shown().noteText, SAVING_TEXT, "on its way")
  hasNone({effects: page.pass(SEND_INTERVAL_MS - 1), kind: ViewEffectKind.send, name: "for the time a send takes to earn"})
  strictEqual(effectOf({effects: page.pass(1), kind: ViewEffectKind.send}).sending.list, blackjack, "and is sent by itself")
}

{
  const page = pageOver()

  for (const list of lists) {
    page.finish({list})
    page.unsent.giveInitials({list, entryId: page.unsent.read()[list].open.entryId, initials: INITIALS})
  }

  link({page})
  link({page, link: LinkKind.offline})
  page.pass(SILENCE_MS_MAX)
  open({page, list: blackjack})
  page.pass(SEND_INTERVAL_MS - SILENCE_MS_MAX)
  strictEqual(effectOf({effects: link({page}), kind: ViewEffectKind.send}).sending.list, blackjack, "the list on the screen goes first")
}

// Storage that is blocked or full: the texts say what is so.
for (const {name, storage} of [{name: "blocked", storage: null}, {name: "full", storage: Object.assign(new BrowserStorage(), {isFull: true})}]) {
  const page = pageOver({storage})
  open({page})
  page.finish()
  strictEqual(page.shown().noteText, waitingText({isOffline: true, hasInitials: false, isStored: false}), `${name}: the page alone keeps the score`)
  link({page})
  readLists({page})
  save({page})
  answer({page, kind: unavailable})
  strictEqual(page.shown().noteText, unansweredText(false), `${name}: and one that was sent`)
}

// Words said within a second of others are said with them, where they still stand.
{
  const page = pageOver()
  link({page})
  open({page})
  const {text} = effectOf({effects: readLists({page, reply: null}), kind: ViewEffectKind.announce})
  strictEqual(text, `${captionText(solitaire)}. ${UNAVAILABLE_TEXT}`, "the caption is said again beside what follows it at once")
  page.pass(SECOND_MS)
  const {text: next} = effectOf({effects: page.act({kind: ViewEventKind.retryPicked}), kind: ViewEffectKind.announce})
  strictEqual(next, LOADING_TEXT, "and not a second later")
  page.pass(SECOND_MS)
  const {text: last} = effectOf({effects: readLists({page}), kind: ViewEffectKind.announce})
  strictEqual(last, NO_TEXT, "words that are over leave the live region")
}

// Every event, alone and after every other, in every state worth a name. A page
// holds its rules at each step, and nothing throws.
const placedPages = {
  started: () => pageOver(),
  "open, not live": () => {
    const page = pageOver()
    open({page})
    return page
  },
  "open, not live, a score kept": () => {
    const page = pageOver()
    page.finish()
    open({page})
    return page
  },
  "open, an older server": () => {
    const page = pageOver()
    page.finish()
    link({page, link: LinkKind.unserved})
    open({page})
    return page
  },
  "live, closed": () => {
    const page = pageOver()
    link({page})
    return page
  },
  "live, closed, a score offered": () => {
    const page = pageOver()
    link({page})
    page.finish()
    readLists({page})
    return page
  },
  reading: () => {
    const page = pageOver()
    link({page})
    open({page})
    return page
  },
  read: () => readyPage(),
  "opened from its game": () => {
    const page = readyPage()
    open({page, isFromGame: true})
    return page
  },
  "a read that failed": () => {
    const page = pageOver()
    link({page})
    open({page})
    page.pass(SILENCE_MS_MAX)
    return page
  },
  asked: () => askedPage(),
  "asked, two letters": () => {
    const page = askedPage()
    save({page, text: "AD"})
    return page
  },
  "asked, three letters": () => {
    const page = askedPage()
    type({page})
    return page
  },
  "asked, the connection lost": () => {
    const page = askedPage()
    type({page})
    link({page, link: LinkKind.offline})
    return page
  },
  "asked again": () => {
    const page = savedPage()
    answer({page, kind: refused, reason: HighScoreRefusal.initials})
    return page
  },
  saving: () => savedPage(),
  "saving, a better one open": () => {
    const page = savedPage()
    page.finish({finishId: "better", score: FIRST_ROW_SCORE})
    return page
  },
  "saving, closed": () => {
    const page = savedPage()
    page.act({kind: ViewEventKind.closed})
    return page
  },
  "saved, the connection lost": () => {
    const page = savedPage()
    link({page, link: LinkKind.offline})
    return page
  },
  unanswered: () => {
    const page = savedPage()
    answer({page, kind: busy})
    return page
  },
  "in the list": () => {
    const page = savedPage()
    answer({page, ...enteredFields()})
    return page
  },
  "in the list, the connection lost": () => {
    const page = savedPage()
    answer({page, ...enteredFields()})
    link({page, link: LinkKind.offline})
    return page
  },
  "in the list, live again": () => {
    const page = savedPage()
    answer({page, ...enteredFields()})
    link({page, link: LinkKind.offline})
    link({page})
    return page
  },
  "a score that the list left out": () => {
    const page = readyPage()
    page.finish({score: TENTH_SCORE})
    return page
  },
  "not in the list": () => {
    const page = savedPage()
    answer({page, kind: notEntered})
    return page
  },
  "storage blocked": () => askedPage({storage: null})
}

const oldId = idOf(0)
const firstId = idOf(1)
const events = [
  {kind: ViewEventKind.linked, link: LinkKind.live},
  {kind: ViewEventKind.linked, link: LinkKind.offline},
  {kind: ViewEventKind.linked, link: LinkKind.unserved},
  {kind: ViewEventKind.finished},
  {kind: ViewEventKind.opened, list: null, isFromGame: false},
  {kind: ViewEventKind.opened, list: solitaire, isFromGame: true},
  {kind: ViewEventKind.opened, list: trainSnake, isFromGame: false},
  {kind: ViewEventKind.closed},
  {kind: ViewEventKind.listPicked, list: solitaire},
  {kind: ViewEventKind.listPicked, list: sudokuMedium},
  {kind: ViewEventKind.savePicked},
  {kind: ViewEventKind.skipPicked},
  {kind: ViewEventKind.retryPicked},
  {kind: ViewEventKind.backPicked},
  {kind: ViewEventKind.typed, text: ""},
  {kind: ViewEventKind.typed, text: "xyz"},
  {kind: ViewEventKind.listsRead, number: 0, reply: solitaireReply},
  {kind: ViewEventKind.listsRead, number: 1, reply: solitaireReply},
  {kind: ViewEventKind.listsRead, number: 2, reply: replyOf()},
  {kind: ViewEventKind.listsRead, number: 2, reply: null},
  {kind: ViewEventKind.replied, list: solitaire, entryId: firstId, reply: undefined},
  {kind: ViewEventKind.answered, answer: null},
  {kind: ViewEventKind.keptChanged},
  {kind: ViewEventKind.woke}
]

for (const fields of [{kind: received}, {kind: busy}, {kind: unavailable}, {kind: "queued"}, {kind: notEntered}, {kind: refused, reason: "malformed"}, {kind: refused, reason: "impossible"}, {kind: refused, reason: HighScoreRefusal.initials}, enteredFields()]) {
  for (const entryId of [firstId, oldId]) {
    events.push({kind: ViewEventKind.replied, list: solitaire, entryId, reply: fields})
    events.push({kind: ViewEventKind.answered, answer: {...fields, list: solitaire, entryId}})
  }
}

const eventKinds = Array.from(events, kindOf)

for (const kind of Object.values(ViewEffectKind)) {
  const isChange = [ViewEffectKind.give, ViewEffectKind.drop, ViewEffectKind.take].includes(kind)
  strictEqual(isKeptChange({kind}), isChange, `whether ${kind} changes what is kept`)
}

for (const kind of Object.values(ViewEventKind)) {
  ok(eventKinds.includes(kind), `the events have one that is ${kind}`)
}

let pairCount = 0

for (const [name, place] of Object.entries(placedPages)) {
  for (const first of events) {
    for (const second of events) {
      const page = place()

      try {
        page.act(first)
        page.act(second)
        page.pass(SILENCE_MS_MAX + SEND_INTERVAL_MS)
      } catch (error) {
        throw new Error(`${name}: ${JSON.stringify(first)}, then ${JSON.stringify(second)}`, {cause: error})
      }

      const {messageText, noteText} = page.shown()
      const isEnded = messageText !== LOADING_TEXT && noteText !== SAVING_TEXT
      strictEqual(isEnded, true, `${name}: nothing waits for ever after ${JSON.stringify(first)}, then ${JSON.stringify(second)}`)
      pairCount += 1
    }
  }
}

console.log(`high scores state: all cases pass, ${pairCount} pairs of events among them`)

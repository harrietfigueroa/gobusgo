// Checks what carries out the rules of the high scores on the page, over the kept
// scores of a browser and stand-ins for the window's hook, the screen, and the
// timers, each of which notes its calls in one log: the order of an event's effects,
// one change of what is kept settled before any other event, nothing sent but by the
// page's hook as it is now, a hook replaced in one task and one that is gone, one
// timer and none that nothing needs, a window that is closed and one that is only
// hidden, the lists the Games tab offers, and what the end of a game shows. Run it with
// `node test/scripts/high_scores_session_check.mjs`; it exits non-zero on the first
// case that differs.

import {deepStrictEqual, ok, strictEqual} from "node:assert/strict"
import {FinishKind, GameName, HighScoreList} from "../../assets/js/games_messages.js"
import {HighScoreAnswerKind, HighScoreChangeKind} from "../../assets/js/high_scores_progress.js"
import {createHighScores} from "../../assets/js/high_scores_session.js"
import {LinkKind, NO_FINISH_SHOWN, PRESS_GUARD_MS, SILENCE_MS_MAX, ViewEventKind, shownOf} from "../../assets/js/high_scores_state.js"
import {
  HEADING_TEXT,
  LOADING_TEXT,
  NO_TEXT,
  OFFLINE_TEXT,
  SAVING_TEXT,
  TOP_TEN_TEXT,
  UNAVAILABLE_TEXT,
  enteredText
} from "../../assets/js/high_scores_text.js"
import {BrowserStorage, Clock, INITIALS, ROW_COUNT, SCORE, idsFrom, lists, unsentOver} from "./high_scores_page.mjs"

const {solitaire, blackjack} = HighScoreList
const LAST_INDEX = -1
const READ = "high-scores:read"
const ADD = "high-scores:add"
const LIST_GAMES = {
  [HighScoreList.sudokuEasy]: GameName.sudoku,
  [HighScoreList.sudokuMedium]: GameName.sudoku,
  [HighScoreList.sudokuHard]: GameName.sudoku,
  [HighScoreList.trainSnake]: GameName.trainSnake,
  [solitaire]: GameName.solitaire,
  [blackjack]: GameName.blackjack
}

function emptyReply() {
  const shown = {}

  for (const list of lists) {
    shown[list] = {kind: "open", rows: []}
  }

  return {lists: shown}
}

function finishOf({list = solitaire, score = SCORE} = {}) {
  return {kind: FinishKind.finished, finishId: `${list} ${score}`, list, score}
}

function entriesOf({log, kind}) {
  return log.filter((entry) => entry.kind === kind)
}

function kindOf({kind}) {
  return kind
}

function isSaving({kind, text}) {
  return kind === "say" && text.includes(SAVING_TEXT)
}

function isAnswered({kind, shown}) {
  return kind === "draw" && shown.outcomeText !== NO_TEXT
}

function hostNameOf({host}) {
  return host
}

// The high scores of one page, with the log of what they asked for.
function pageOf({storage = new BrowserStorage()} = {}) {
  const log = []
  const clock = new Clock()
  const timers = new Map()
  const unsent = unsentOver({storage, ids: idsFrom(0)})
  let timerCount = 0
  const highScores = createHighScores({
    unsentScores: {
      ...unsent,
      giveInitials(given) {
        log.push({kind: "give"})
        return unsent.giveInitials(given)
      },
      drop(dropped) {
        log.push({kind: "drop"})
        return unsent.drop(dropped)
      }
    },
    now: () => clock.nowMs,
    timers: {
      start({callback, afterMs}) {
        timerCount += 1
        timers.set(timerCount, {callback, atMs: clock.nowMs + afterMs})
        return timerCount
      },
      stop(id) { timers.delete(id) }
    }
  })
  const screen = {
    draw(state) { log.push({kind: "draw", state, shown: shownOf(state), unsent: unsent.read()}) },
    say(text) { log.push({kind: "say", text}) },
    focus() { log.push({kind: "focus"}) }
  }

  // A hook of the page, whose window the check opens and closes.
  function hostOf(name) {
    const host = {
      name,
      link: LinkKind.live,
      isShown: false,
      // Whether the server knows the events of the high scores.
      isKnown: true,
      // Whether the window's session starts.
      isStarting: true,
      // The lists of each offer to the Games tab, in order.
      offers: [],
      readLink: () => host.link,
      isServed: () => host.isKnown,
      push(event) { log.push({kind: "push", host: name, ...event}) },
      showScores() {
        host.isShown = true

        if (host.isStarting) {
          highScores.show(screen)
        }
      },
      showGame(game) {
        host.isShown = false
        log.push({kind: "game", game})
        highScores.paused()
      },
      isScoresShown: () => host.isShown,
      offer(lists) { host.offers.push(lists) }
    }
    return host
  }

  return {
    log,
    clock,
    timers,
    unsent,
    highScores,
    screen,
    hostOf,

    pushes(event) {
      return entriesOf({log, kind: "push"}).filter(({name}) => name === event)
    },

    lastRead() {
      return this.pushes(READ).at(LAST_INDEX)
    },

    lastSaid() {
      return entriesOf({log, kind: "say"}).at(LAST_INDEX).text
    },

    lastDraw() {
      return entriesOf({log, kind: "draw"}).at(LAST_INDEX)
    },

    shown() {
      return this.lastDraw().shown
    },

    pass(ms) {
      clock.moveTo(clock.nowMs + ms)

      for (const [id, {callback, atMs}] of timers) {
        if (atMs <= clock.nowMs) {
          timers.delete(id)
          callback()
        }
      }
    }
  }
}

function open({page, host, list = solitaire, isFromGame = false}) {
  page.highScores.attach(host)
  page.highScores.open({list, isFromGame})
}

// A page with the screen open and asked for the initials of a score.
function askedPage(options) {
  const page = pageOf(options)
  const host = page.hostOf("first")
  page.unsent.note(finishOf())
  open({page, host})
  page.lastRead().onReply(emptyReply())
  page.clock.moveTo(page.clock.nowMs + PRESS_GUARD_MS)
  ok(page.shown().entry !== null, "the field is shown")
  return {page, host}
}

function save({page, text = INITIALS}) {
  page.highScores.send({kind: ViewEventKind.typed, text})
  page.highScores.send({kind: ViewEventKind.savePicked})
}

function savedPage(options) {
  const asked = askedPage(options)
  save(asked)
  return asked
}

function enteredAnswer({entryId, list = solitaire}) {
  const row = {initials: INITIALS, score: SCORE}
  return {kind: HighScoreAnswerKind.entered, list, entryId, place: 1, ...row, rows: [row]}
}

{
  const page = pageOf()
  const {highScores} = page
  highScores.follow()
  deepStrictEqual(page.log, [], "a page with no hook asks for nothing")
  const host = page.hostOf("first")
  open({page, host})
  strictEqual(page.shown().messageText, LOADING_TEXT, "the lists are read as the screen opens")
  strictEqual(page.pushes(READ).length, 1, "once")
  deepStrictEqual(page.pushes(READ)[0].payload, {}, "with no parameter")
  strictEqual(page.timers.size, 1, "and one timer waits for them")
  const kinds = Array.from(page.log, kindOf)
  deepStrictEqual(kinds, ["draw", "push", "say", "focus"], "what is shown is drawn before anything else is done")
  page.pushes(READ)[0].onReply(emptyReply())
  strictEqual(page.shown().rows.length, ROW_COUNT, "the reply is shown")
  strictEqual(page.timers.size, 0, "and nothing waits any more")
}

// A change of what is kept is settled before anything is drawn, sent, or heard.
{
  const {page, host} = askedPage()
  const {unsent: {[solitaire]: {open: {entryId}}}} = page.lastDraw()
  const count = page.log.length

  // A host that answers at once brings its reply in the middle of the effects.
  host.push = (event) => {
    page.log.push({kind: "push", host: "first", ...event})

    if (event.name === ADD) {
      event.onReply({kind: HighScoreAnswerKind.received, list: solitaire, entryId})
      page.highScores.takeAnswer(enteredAnswer({entryId}))
    }
  }
  save({page})
  const after = page.log.slice(count)
  const adds = entriesOf({log: after, kind: "push"})
  strictEqual(adds.length, 1, "a score is sent once")
  deepStrictEqual(adds[0].payload, {entryId, list: solitaire, score: SCORE, initials: INITIALS}, "with its four fields")

  for (const {state, unsent} of entriesOf({log: page.log, kind: "draw"})) {
    deepStrictEqual(state.kept.unsent, unsent, "what is drawn is of the scores as they are kept")
  }

  const index = after.indexOf(adds[0])
  const before = after.slice(0, index)
  const saving = entriesOf({log: before, kind: "draw"}).at(LAST_INDEX)
  strictEqual(saving.shown.noteText, SAVING_TEXT, "the send is drawn first")
  const savingIndex = after.findIndex(isSaving)
  const answeredIndex = after.findIndex(isAnswered)
  ok(savingIndex >= 0, "the send is said")
  ok(savingIndex < answeredIndex, "and an answer that comes in between waits for the rest of its effects")
  strictEqual(page.shown().outcomeText, enteredText({list: solitaire, score: SCORE, place: 1}), "then it is shown")
  strictEqual(page.unsent.read()[solitaire].given, null, "and settled")
}

// Presses that come in the middle of the effects act as those made one at a time:
// what the first one changes is settled before the second is heard.
for (const kind of [ViewEventKind.savePicked, ViewEventKind.skipPicked]) {
  const {page} = askedPage()
  const {say} = page.screen
  page.screen.say = (text) => {
    page.screen.say = say
    say(text)
    save({page})
    page.highScores.send({kind})
  }
  page.highScores.send({kind: ViewEventKind.typed, text: NO_TEXT})
  page.highScores.send({kind: ViewEventKind.savePicked})
  strictEqual(page.pushes(ADD).length, 1, `${kind} after a save sends nothing more`)
  strictEqual(entriesOf({log: page.log, kind: "give"}).length, 1, `${kind} after a save gives nothing more`)
  strictEqual(entriesOf({log: page.log, kind: "drop"}).length, 0, `${kind} after a save drops nothing`)
  strictEqual(page.shown().noteText, SAVING_TEXT, `${kind} after a save leaves the score on its way`)
}

// Nothing goes to a server that does not know the events, or while the page is not live.
{
  for (const link of [LinkKind.unserved, LinkKind.offline]) {
    const page = pageOf()
    const host = page.hostOf("first")
    host.link = link
    page.unsent.note(finishOf())
    open({page, host})
    page.highScores.note(finishOf({list: blackjack}))
    page.pass(SILENCE_MS_MAX)
    strictEqual(entriesOf({log: page.log, kind: "push"}).length, 0, `a page that is ${link} sends nothing`)
    const messageText = {[LinkKind.unserved]: UNAVAILABLE_TEXT, [LinkKind.offline]: OFFLINE_TEXT}[link]
    strictEqual(page.shown().messageText, messageText, "and says so")
    host.link = LinkKind.live
    page.highScores.follow()
    strictEqual(page.pushes(READ).length, 1, "until it is live")
  }

  // The link is read before each event, so a page that has just lost it sends nothing.
  const {page, host} = askedPage()
  host.link = LinkKind.offline
  save({page})
  strictEqual(page.pushes(ADD).length, 0, "a save after the link is lost is not sent")
  ok(page.unsent.read()[solitaire].given !== null, "and is kept")
  host.link = LinkKind.live
  page.highScores.follow()
  strictEqual(page.pushes(ADD).length, 1, "and goes once it is back")
}

// LiveView mounts another hook on the list in the task that ends the one before.
{
  const {page, host} = savedPage()
  const [{payload: {entryId}, onReply}] = page.pushes(ADD)
  const readCount = page.pushes(READ).length
  const count = page.log.length
  const next = page.hostOf("second")
  next.isShown = true
  page.highScores.detach(host)
  page.highScores.attach(next)
  await null
  await null
  strictEqual(page.pushes(READ).length, readCount, "a hook replaced in one task reads nothing again")
  strictEqual(page.pushes(ADD).length, 1, "nor sends the score again")
  const sinceThen = page.log.slice(count)
  deepStrictEqual(entriesOf({log: sinceThen, kind: "say"}), [], "nor says a word")
  strictEqual(page.timers.size, 1, "one timer goes on")
  onReply({kind: HighScoreAnswerKind.received, list: solitaire, entryId})
  page.highScores.detach(host)
  page.highScores.takeAnswer(enteredAnswer({entryId}))
  strictEqual(page.unsent.read()[solitaire].given, null, "an answer to the first hook's send counts")
  strictEqual(page.timers.size, 0, "and ends the timer")
  page.highScores.note(finishOf({list: blackjack}))
  strictEqual(page.lastRead().host, "second", "and what is sent next goes by the hook that is there")
}

// A hook that ends with none after it leaves the page with no way to the server.
{
  const {page, host} = savedPage()
  const [{payload: {entryId}}] = page.pushes(ADD)
  page.highScores.detach(host)
  strictEqual(page.shown().messageText, NO_TEXT, "the next hook is waited for")
  await null
  await null
  strictEqual(page.shown().messageText, OFFLINE_TEXT, "until the task is over")
  page.highScores.send({kind: ViewEventKind.listPicked, list: blackjack})
  strictEqual(page.pushes(ADD).length, 1, "nothing is sent by a hook that is gone")
  const next = page.hostOf("second")
  next.isShown = true
  page.highScores.attach(next)
  strictEqual(page.pushes(ADD).length, 1, "the score is still on its way")
  page.pass(SILENCE_MS_MAX)
  const hosts = Array.from(page.pushes(ADD), hostNameOf)
  deepStrictEqual(hosts, ["first", "second"], "and goes again once its 20 seconds are over")
  strictEqual(page.pushes(ADD)[1].payload.entryId, entryId, "under the same id")
  strictEqual(page.timers.size, 1, "with one timer")
}

// A window that is hidden with its page has not closed.
{
  const {page, host} = askedPage()
  page.highScores.send({kind: ViewEventKind.typed, text: "AD"})
  page.highScores.paused()
  strictEqual(page.shown().entry.letters, "AD", "a page that is hidden keeps the letters")
  host.isShown = false
  page.highScores.paused()
  strictEqual(page.shown().entry, null, "a window that is closed does not")
  strictEqual(page.lastSaid(), NO_TEXT, "and leaves nothing to be read")
  strictEqual(page.timers.size, 0, "nor a timer")
  open({page, host})
  strictEqual(page.shown().entry.letters, NO_TEXT, "the field is empty at the next opening")
  page.highScores.leave()
  const count = page.log.length
  page.highScores.send({kind: ViewEventKind.keptChanged})
  strictEqual(page.log.length, count, "a screen that is gone is not drawn")
}

{
  const {page, host} = savedPage()
  host.isShown = false
  page.highScores.paused()
  strictEqual(page.timers.size, 1, "a score on its way keeps the timer of a closed window")
  page.pass(SILENCE_MS_MAX)
  strictEqual(page.timers.size, 0, "until its 20 seconds are over")
}

// Back shows the game of the list, and the window that shows it has left the scores.
for (const list of lists) {
  const page = pageOf()
  open({page, host: page.hostOf("first"), list, isFromGame: true})
  page.highScores.send({kind: ViewEventKind.backPicked})
  const [{game}] = entriesOf({log: page.log, kind: "game"})
  strictEqual(game, LIST_GAMES[list], `the game of ${list}`)
  strictEqual(page.shown().backText, NO_TEXT, "and the screen is closed")
}

// A session that did not start leaves the window with a message of its own.
{
  const page = pageOf()
  const host = page.hostOf("first")
  host.isStarting = false
  open({page, host})
  deepStrictEqual(page.log, [], "a screen that did not start is not opened")
}

// What a game's end does, and what another window does.
{
  const page = pageOf()
  page.highScores.attach(page.hostOf("first"))
  strictEqual(page.pushes(READ).length, 0, "a page with no score reads nothing")
  strictEqual(page.highScores.note(finishOf()).kind, HighScoreChangeKind.opened, "the outcome of a finish is the store's")
  strictEqual(page.pushes(READ).length, 1, "a finish reads the lists")
  page.pushes(READ)[0].onReply(emptyReply())
  strictEqual(page.highScores.note(finishOf()).kind, HighScoreChangeKind.seen, "one that is told of again")
  strictEqual(page.pushes(READ).length, 1, "reads nothing")
}

{
  const storage = new BrowserStorage()
  const {page} = askedPage({storage})
  const other = unsentOver({storage, ids: idsFrom(100)})
  other.drop({list: solitaire, entryId: other.read()[solitaire].open.entryId})
  page.highScores.follow()
  strictEqual(page.shown().entry, null, "a score that another window has settled is not asked for")
}

// The Games tab is told of the lists with a score to ask initials for, with the window
// closed: of each once the lists are read, of none while the page is not live, and by
// the hook that is there.
{
  const storage = new BrowserStorage()
  const page = pageOf({storage})
  const host = page.hostOf("first")
  const offered = () => host.offers.at(LAST_INDEX)
  page.unsent.note(finishOf())
  page.unsent.note(finishOf({list: blackjack}))
  page.highScores.attach(host)
  deepStrictEqual(offered(), [], "nothing is offered before the lists are read")
  page.lastRead().onReply(emptyReply())
  deepStrictEqual(offered(), [solitaire, blackjack], "a score that was kept is offered with no screen open")
  host.link = LinkKind.offline
  page.highScores.follow()
  deepStrictEqual(offered(), [], "a page that is not live offers none")
  host.link = LinkKind.live
  page.highScores.follow()
  page.lastRead().onReply(emptyReply())
  deepStrictEqual(offered(), [solitaire, blackjack], "and offers them again once it is")

  const other = unsentOver({storage, ids: idsFrom(100)})
  other.drop({list: solitaire, entryId: other.read()[solitaire].open.entryId})
  page.highScores.follow()
  deepStrictEqual(offered(), [blackjack], "one that another window has settled goes")

  const count = host.offers.length
  const next = page.hostOf("second")
  page.highScores.detach(host)
  page.highScores.attach(next)
  await null
  await null
  strictEqual(host.offers.length, count, "a hook that is gone is told nothing")
  deepStrictEqual(next.offers.at(LAST_INDEX), [blackjack], "and the one in its place what stands")

  page.highScores.open({list: blackjack, isFromGame: false})
  page.highScores.send({kind: ViewEventKind.typed, text: INITIALS})
  const typedCount = next.offers.length
  page.highScores.send({kind: ViewEventKind.savePicked})
  deepStrictEqual(next.offers.slice(typedCount), [[]], "a score that is sent is offered no more")
}

// The end of a game is shown what stands at each state: its own score asked for once
// the lists are read, kept while the page is not live, and settled by another window.
{
  const storage = new BrowserStorage()
  const page = pageOf({storage})
  const host = page.hostOf("first")
  const {finishId, list} = finishOf()
  const buttonTexts = []
  const stop = page.highScores.watch(() => { buttonTexts.push(page.highScores.finishShown({list, finishId}).buttonText) })
  const lastText = () => buttonTexts.at(LAST_INDEX)
  deepStrictEqual(page.highScores.finishShown({list, finishId}), NO_FINISH_SHOWN, "a page with no hook shows nothing")
  page.highScores.attach(host)
  page.highScores.note(finishOf())
  strictEqual(lastText(), HEADING_TEXT, "a score is not asked for before the lists are read")
  page.lastRead().onReply(emptyReply())
  strictEqual(lastText(), TOP_TEN_TEXT, "and is as they are")
  strictEqual(page.highScores.finishShown({list, finishId: "another"}).buttonText, HEADING_TEXT, "by its own finish alone")
  host.link = LinkKind.offline
  page.highScores.follow()
  strictEqual(lastText(), HEADING_TEXT, "nor while the page is not live")
  ok(page.highScores.finishShown({list, finishId}).noteText !== NO_TEXT, "when a line says that it is kept")
  host.link = LinkKind.live
  page.highScores.follow()
  page.lastRead().onReply(emptyReply())
  strictEqual(lastText(), TOP_TEN_TEXT, "and is asked for again once the page is")

  const other = unsentOver({storage, ids: idsFrom(100)})
  other.drop({list, entryId: other.read()[list].open.entryId})
  page.highScores.follow()
  strictEqual(lastText(), HEADING_TEXT, "one that another window has settled is not")
  host.isKnown = false
  deepStrictEqual(page.highScores.finishShown({list, finishId}), NO_FINISH_SHOWN, "a server that does not know the events has nothing shown")

  const {length: count} = buttonTexts
  stop()
  page.highScores.follow()
  strictEqual(buttonTexts.length, count, "an end screen that is gone is told nothing")
}

console.log("high scores session: all cases pass")

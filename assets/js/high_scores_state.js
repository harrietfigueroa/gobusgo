// The rules of the high scores on the page: what their screen shows, when a
// score is asked for its initials, when one is sent and sent again, what a screen
// reader is told, and where focus goes. Everything here is pure. The state is the
// page's, from its start on, with the screen open or closed, and an event brings
// its time by the page's clock and the scores this browser keeps at that moment.
//
// Those scores are changed by effects alone. An event that asks for such a change is
// settled by the `keptChanged` that follows it, so nothing is said or sent in between.
//
// A send is over at its answer, or after 20 seconds with none, whatever becomes of
// the connection, since a page that lost only the browser's network can still be
// answered. Until then its score is not sent again. An answer names the score and
// not the send, so a late one settles the score all the same.
//
// The server's replies and answers are any value at all. A list that breaks the
// form of one is not read, and a list that is not read is never shown as empty.

import {assertCondition, unreachable} from "#core/assert.js"
import {HighScoreList} from "./games_messages.js"
import {HighScoreAnswerKind, HighScoreRefusal, isBetterScore, isInitials, isScore} from "./high_scores_progress.js"
import {
  BLOCKED_TEXT,
  EMPTY_INITIALS_TEXT,
  EMPTY_SPOKEN_TEXT,
  GAME_CHOICES,
  HEADING_TEXT,
  HINT_TEXT,
  LEVEL_CHOICES,
  LOADING_TEXT,
  NO_TEXT,
  OFFLINE_TEXT,
  OWN_ROW_TEXT,
  SAVING_TEXT,
  SHORT_TEXT,
  TOP_TEN_TEXT,
  UNAVAILABLE_TEXT,
  backText,
  captionText,
  enteredText,
  gameText,
  notEnteredText,
  placeAsReadText,
  refusedText,
  scoreText,
  spokenText,
  unansweredText,
  waitingText
} from "./high_scores_text.js"

/** What the page can ask the server: nothing while it is not live, nothing of a server without `data-high-scores`, or the high scores. */
export const LinkKind = Object.freeze({offline: "offline", unserved: "unserved", live: "live"})

/**
 * What reaches the high scores, each with `atMs`, its time by the page's clock, and
 * `kept`, `{unsent, isStored}` of `unsentScores` as it is now:
 *
 * - `{kind: linked, link}`: the `LinkKind` of the page, at each change of it.
 * - `{kind: finished}`: a finish was noted.
 * - `{kind: opened, list, isFromGame}`: the window opens on the screen, at `list`,
 *   or at the one shown last where that is `null`; from the finished game of the
 *   list or not.
 * - `{kind: closed}`: the window is closed, or goes back to a game. A page that is
 *   only hidden has not closed it.
 * - `{kind: listPicked, list}`, `{kind: savePicked}`, `{kind: skipPicked}`,
 *   `{kind: retryPicked}`, and `{kind: backPicked}`: a press of a button.
 * - `{kind: typed, text}`: the whole text of the field, at each change of it.
 * - `{kind: listsRead, number, reply}`: the reply to the `read` of that number.
 * - `{kind: replied, list, entryId, reply}`: the reply to a `send`.
 * - `{kind: answered, answer}`: a pushed `high-scores:answer`.
 * - `{kind: keptChanged}`: what is kept was changed, by an effect or by another
 *   window.
 * - `{kind: woke}`: the timer ran out.
 */
export const ViewEventKind = Object.freeze({
  linked: "linked",
  finished: "finished",
  opened: "opened",
  closed: "closed",
  listPicked: "listPicked",
  savePicked: "savePicked",
  skipPicked: "skipPicked",
  retryPicked: "retryPicked",
  backPicked: "backPicked",
  typed: "typed",
  listsRead: "listsRead",
  replied: "replied",
  answered: "answered",
  keptChanged: "keptChanged",
  woke: "woke"
})

/**
 * What an event asks for, once its state is drawn, in order:
 *
 * - `{kind: read, number}`: a `high-scores:read`.
 * - `{kind: send, sending}`: a `high-scores:add` of `sending`.
 * - `{kind: give, list, entryId, initials}`, `{kind: drop, list, entryId}`, and
 *   `{kind: take, list, entryId, answer}`: `giveInitials`, `drop`, and
 *   `takeAnswer` of `unsentScores`. Once the effects are carried out, one
 *   `keptChanged` follows them before any other event.
 * - `{kind: startTimer, afterMs}`: the page's one timer, in place of the one that
 *   runs. One that is not needed any more changes nothing as it ends.
 * - `{kind: announce, text}`: words for a screen reader, or none, which empties the
 *   live region.
 * - `{kind: focus}`: focus on the target `focusTargetOf` gives.
 * - `{kind: goBack, list}`: the window shows the finished game of `list` again.
 */
export const ViewEffectKind = Object.freeze({
  read: "read",
  send: "send",
  give: "give",
  drop: "drop",
  take: "take",
  startTimer: "startTimer",
  announce: "announce",
  focus: "focus",
  goBack: "goBack"
})

/** Where focus belongs: the heading, the field of the initials, or the rider's own row. */
export const FocusKind = Object.freeze({heading: "heading", field: "field", ownRow: "ownRow"})

/** How long the answer to a read or to a send is waited for. */
export const SILENCE_MS_MAX = 20 * 1000

/** How many scores the page sends at once at the most, which is the server's burst for a page. */
export const SEND_BURST_COUNT = 6

/**
 * How long the page takes to earn one more send. The server gives a page one each
 * 20 seconds by the time they reach it, so a send may be 5 seconds longer on its
 * way than the one after it.
 */
export const SEND_INTERVAL_MS = 25 * 1000

/**
 * How long a button that can come under a pointer that has just pressed is not
 * heard: Skip after the field appears, since it drops the score, and the button of a
 * finished game after its words change. It is the default time of a double click on
 * Windows.
 * https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setdoubleclicktime — checked 2026-12-29
 */
export const PRESS_GUARD_MS = 500

/** What the end of a game shows where there is nothing to lead to, in the form of `finishShownOf`. */
export const NO_FINISH_SHOWN = Object.freeze({buttonText: NO_TEXT, isTopTen: false, noteText: NO_TEXT})

// Words written into the live region over others this soon after them would be all
// that a screen reader says, so the two are written together.
const SAID_TOGETHER_MS = 1000

const ROW_COUNT = 10
const INITIALS_LENGTH = 3
const CREDIT_MS_MAX = SEND_BURST_COUNT * SEND_INTERVAL_MS
const LETTER_PATTERN = /^[A-Za-z]$/
const OPEN_KIND = "open"
const NO_ID = ""
const NEVER_MS = Infinity
const NO_PLACE = 0
const lists = Object.freeze(Object.values(HighScoreList))
const NONE = Object.freeze([])
const NO_OUTCOME = Object.freeze({text: NO_TEXT, place: NO_PLACE, entryId: NO_ID})
const NOTHING_SAID = Object.freeze({lines: NONE, text: NO_TEXT, atMs: 0})
const keptChanges = Object.freeze([ViewEffectKind.give, ViewEffectKind.drop, ViewEffectKind.take])
const settlingKinds = Object.freeze([HighScoreAnswerKind.entered, HighScoreAnswerKind.notEntered, HighScoreAnswerKind.refused])

function byList(value) {
  const record = {}

  for (const list of lists) {
    record[list] = value
  }

  return record
}

/** The high scores of a page that starts, before it is live, over what the browser keeps. */
export function startedPage({atMs, kept}) {
  return {
    link: LinkKind.offline,
    kept,
    // Whether each list has come since the page came live, with no failed read after
    // it, and its rows as they came last, on any connection, or `null`. A server can
    // start again with fewer scores, so rows of an earlier connection drop no score and
    // open no field. A field that is open goes by them until the list is read.
    lists: byList({isRead: false, rows: null}),
    readNumber: 0,
    appliedNumber: 0,
    readAtMs: NEVER_MS,
    // The scores on their way, `{entryId, finishId, list, score, atMs}`, and the entry
    // ids of those that are to go on this connection.
    sends: NONE,
    dueIds: NONE,
    credit: {ms: CREDIT_MS_MAX, atMs},
    isOpen: false,
    list: HighScoreList.sudokuEasy,
    backList: null,
    // What the field holds, `{entryId, letters, isShort, sinceMs}`, or `null`.
    entry: null,
    // What came of a score of each list, until the rider has seen it.
    outcomes: byList(NO_OUTCOME),
    blockedFinishIds: byList(NO_ID),
    savedEntryId: NO_ID,
    lines: NONE,
    said: NOTHING_SAID,
    focus: FocusKind.heading,
    // Whether focus is to go to its target even where that is the one it was.
    isFocusDue: false,
    timerAtMs: NEVER_MS
  }
}

/** The state after `event`, and the effects it asks for, in order. */
export function transition({state: before, event}) {
  const {atMs, kept} = event
  const step = stepOf({state: expired({state: {...before, kept}, atMs}), event})

  if (step.effects.some(isKeptChange)) {
    return step
  }

  const sent = sending({state: withEntry({state: step.state, atMs}), atMs})
  const said = saying({state: sent.state, atMs})
  const focused = focusing(said.state)
  const timed = timing({state: focused.state, event})
  return {state: timed.state, effects: [...step.effects, ...sent.effects, ...said.effects, ...focused.effects, ...timed.effects]}
}

function stepOf({state, event}) {
  switch (event.kind) {
    case ViewEventKind.linked:
      return onLinked({state, event})
    case ViewEventKind.finished:
      return reading({state, atMs: event.atMs})
    case ViewEventKind.opened:
      return onOpened({state, event})
    case ViewEventKind.closed:
      return stepTo(closedFrom(state))
    case ViewEventKind.listPicked:
      return stepTo(pickedFrom({state, list: event.list}))
    case ViewEventKind.typed:
      return stepTo(typedFrom({state, text: event.text}))
    case ViewEventKind.savePicked:
      return onSave(state)
    case ViewEventKind.skipPicked:
      return onSkip({state, event})
    case ViewEventKind.retryPicked:
      return onRetry({state, event})
    case ViewEventKind.backPicked:
      return onBack(state)
    case ViewEventKind.listsRead:
      return onListsRead({state, event})
    case ViewEventKind.replied:
      return onHeard({state, event, list: event.list, entryId: event.entryId, answer: {...event.reply}})
    case ViewEventKind.answered:
      return onAnswered({state, event})
    case ViewEventKind.keptChanged:
      return onKeptChanged({state, event})
    case ViewEventKind.woke:
      return stepTo(state)
    default:
      return unreachable(event.kind, "high scores: an event of unknown kind")
  }
}

/**
 * Where focus belongs, a `FocusKind`, for the focus of a control that is gone too: the
 * field where `shownOf` gives an entry, the rider's own row where it gives one that is
 * marked for the score saved last, and the heading otherwise.
 */
export function focusTargetOf(state) {
  const {outcomes, list, savedEntryId} = state
  const {entry, rows} = shownOf(state)
  const isSavedHere = outcomes[list].entryId === savedEntryId && rows.some(isOwnRow)

  if (entry !== null) {
    return FocusKind.field
  }

  if (isSavedHere) {
    return FocusKind.ownRow
  }

  return FocusKind.heading
}

/**
 * What the open screen shows, with `NO_TEXT` for a text that is not there:
 *
 * - `captionText`, and the buttons that choose a list, `games` and, under Sudoku,
 *   `levels`, each `{list, text, isChosen}`.
 * - `outcomeText`, `noteText`, and `messageText`: what came of a score, what becomes
 *   of the one that is kept, and what stands in the list's place.
 * - `isRetryOffered` and `backText`: the two buttons that come and go.
 * - `entry`, the field and what is around it, in the list's place, `{resultText,
 *   placeText, letters, hintText, isRefused}`, or `null`. `letters` is the whole
 *   text the field has.
 * - `rows`, ten or none, `{place, initialsText, scoreText, markText, spokenText}`.
 *   `spokenText` is what a screen reader is to hear in place of the initials.
 */
export function shownOf(state) {
  const {list, backList, entry, outcomes} = state
  const shown = {
    captionText: captionText(list),
    games: choicesOf({choices: GAME_CHOICES, chosenText: gameText(list), list}),
    levels: NONE,
    outcomeText: outcomes[list].text,
    noteText: NO_TEXT,
    messageText: NO_TEXT,
    isRetryOffered: isRetryOffered(state),
    backText: NO_TEXT,
    entry: null,
    rows: NONE
  }

  if (LEVEL_CHOICES.some((choice) => choice.list === list)) {
    shown.levels = choicesOf({choices: LEVEL_CHOICES, chosenText: NO_TEXT, list})
  }

  if (backList !== null) {
    shown.backText = backText(backList)
  }

  if (entry !== null) {
    shown.entry = entryShownOf(state)
    return shown
  }

  shown.noteText = noteTextOf(state)
  shown.messageText = messageTextOf(state)

  if (shown.messageText === NO_TEXT) {
    shown.rows = rowsOf(state)
  }

  return shown
}

/**
 * What the end of a game shows of its score, by the list and the id of its finish:
 * the text of its second button, whether that asks for initials, `isTopTen`, and a
 * line, `noteText`, or `NO_TEXT`. Only its own finish counts: where a better one is
 * held, or a score of the list waits for its answer, the button opens the list.
 */
export function finishShownOf({state, list, finishId}) {
  const {open} = state.kept.unsent[list]
  const isOwn = open !== null && open.finishId === finishId
  const shown = {buttonText: HEADING_TEXT, isTopTen: isOwn && isOffered({state, list}), noteText: NO_TEXT}

  if (shown.isTopTen) {
    shown.buttonText = TOP_TEN_TEXT
  } else if (isOwn) {
    shown.noteText = askedNoteOf({state, list})
  }

  return shown
}

/** The lists with a score that the Games tab offers: each takes it, as it was read since the page came live, and it waits for its initials. */
export function offeredListsOf(state) {
  return lists.filter((list) => isOffered({state, list}))
}

/** Whether an effect changes what is kept, so that a `keptChanged` is to follow. */
export function isKeptChange({kind}) {
  return keptChanges.includes(kind)
}

/** Whether the page's timer has anything to wake for. */
export function isTimerNeeded({timerAtMs}) {
  return timerAtMs !== NEVER_MS
}

/** Where the caret of the field goes once its `text` gives way to its letters, by the letters before it. */
export function caretIndexOf({text, caretIndex}) {
  return lettersOf(text.slice(0, caretIndex)).length
}

function stepTo(state) {
  return {state, effects: NONE}
}

function choicesOf({choices, chosenText, list: shownList}) {
  return Array.from(choices, ({list, text}) => ({list, text, isChosen: list === shownList || text === chosenText}))
}

// The place of `score` among `rows`. It is after an equal one, since the earlier of
// two equal scores is the better.
function placeIn({list, rows, score}) {
  let place = 1

  for (const row of rows) {
    if (!isBetterScore({list, score, other: row.score})) {
      place += 1
    }
  }

  return place
}

// Whether `list` as it was read last has ten scores as good as `score`.
function isPassedBy({state, list, score}) {
  const {rows} = state.lists[list]
  return rows !== null && placeIn({list, rows, score}) > ROW_COUNT
}

// Whether the open score of `list` can be asked for its initials: the list as it was
// read last takes it, and no other score of the list waits for its answer.
function isAskable({state, list}) {
  const {open, given} = state.kept.unsent[list]
  const isWaiting = open !== null && given === null
  const isJudged = isWaiting && state.lists[list].rows !== null
  return isJudged && !isPassedBy({state, list, score: open.score})
}

function isOffered({state, list}) {
  const isShown = state.link === LinkKind.live && state.lists[list].isRead
  const isFree = isShown && !isSending({state, list})
  return isFree && isAskable({state, list})
}

// Whether a score of `list` is on its way, or is to go on this connection. Its
// answer can come after another window has settled it.
function isSending({state, list}) {
  const {given} = state.kept.unsent[list]
  const isDue = given !== null && state.dueIds.includes(given.entryId)
  return isDue || state.sends.some((send) => send.list === list)
}

function isAnyUnsent({unsent}) {
  return lists.some((list) => unsent[list].open !== null || unsent[list].given !== null)
}

// The field stays through a lost connection and a read that fails, so neither takes
// the letters from a rider who is writing them.
function withEntry({state, atMs}) {
  const {isOpen, list, entry} = state
  const {open} = state.kept.unsent[list]
  const isStarting = isOpen && isOffered({state, list})

  if (entry !== null) {
    if (isAskable({state, list})) {
      return {...state, entry: {...entry, entryId: open.entryId}}
    }
  } else if (isStarting) {
    return {...state, entry: {entryId: open.entryId, letters: NO_TEXT, isShort: false, sinceMs: atMs}}
  }

  return {...state, entry: null}
}

// What is said of an open score that cannot be asked for its initials now.
function askedNoteOf({state, list}) {
  const {link, kept, readAtMs} = state
  const {open, given} = kept.unsent[list]
  const isWaiting = open !== null && given === null
  const isRead = state.lists[list].isRead || readAtMs !== NEVER_MS
  const isJudged = link === LinkKind.live && isRead
  const isSaid = isWaiting && !isJudged

  if (isSaid) {
    return waitingText({isOffline: link === LinkKind.offline, hasInitials: false, isStored: kept.isStored})
  }

  return NO_TEXT
}

function noteTextOf(state) {
  const {list, link, kept} = state
  const isLive = link === LinkKind.live
  const isSaving = isLive && isSending({state, list})

  if (isSaving) {
    return SAVING_TEXT
  }

  if (kept.unsent[list].given === null) {
    return askedNoteOf({state, list})
  }

  if (isLive) {
    return unansweredText(kept.isStored)
  }

  return waitingText({isOffline: link === LinkKind.offline, hasInitials: true, isStored: kept.isStored})
}

function messageTextOf(state) {
  const {link, list, readAtMs} = state

  if (link === LinkKind.offline) {
    return OFFLINE_TEXT
  }

  if (link === LinkKind.live) {
    if (state.lists[list].isRead) {
      return NO_TEXT
    }

    if (readAtMs !== NEVER_MS) {
      return LOADING_TEXT
    }
  }

  return UNAVAILABLE_TEXT
}

function isUnanswered({state, list}) {
  return state.kept.unsent[list].given !== null && !isSending({state, list})
}

function isRetryOffered(state) {
  const {link, list, entry} = state
  const isDue = isUnanswered({state, list}) || messageTextOf(state) === UNAVAILABLE_TEXT
  const isHeard = link === LinkKind.live && entry === null
  return isHeard && isDue
}

function entryShownOf({entry, list, lists: listStates, kept, blockedFinishIds}) {
  const {open} = kept.unsent[list]
  const place = placeIn({list, rows: listStates[list].rows, score: open.score})
  let hintText = HINT_TEXT

  if (entry.isShort) {
    hintText = SHORT_TEXT
  } else if (open.finishId === blockedFinishIds[list]) {
    hintText = BLOCKED_TEXT
  }

  return {
    resultText: scoreText({list, score: open.score}),
    placeText: placeAsReadText(place),
    letters: entry.letters,
    hintText,
    isRefused: hintText !== HINT_TEXT
  }
}

function rowsOf({list, lists: listStates, outcomes}) {
  const shown = []

  for (const {initials, score} of listStates[list].rows) {
    shown.push({place: shown.length + 1, initialsText: initials, scoreText: scoreText({list, score}), markText: NO_TEXT, spokenText: initials})
  }

  while (shown.length < ROW_COUNT) {
    shown.push({place: shown.length + 1, initialsText: EMPTY_INITIALS_TEXT, scoreText: NO_TEXT, markText: NO_TEXT, spokenText: EMPTY_SPOKEN_TEXT})
  }

  for (const row of shown) {
    if (row.place === outcomes[list].place) {
      row.markText = OWN_ROW_TEXT
    }
  }

  return shown
}

function isOwnRow({markText}) {
  return markText !== NO_TEXT
}

function isWords(text) {
  return text !== NO_TEXT
}

// The lines a screen reader is told of as they come. The hint of the field is read
// with the field.
function linesOf(state) {
  if (!state.isOpen) {
    return NONE
  }

  const {captionText: caption, outcomeText, noteText, messageText, entry} = shownOf(state)
  const lines = [caption, outcomeText, noteText, messageText]

  if (entry !== null) {
    lines.push(entry.resultText, entry.placeText)

    if (entry.isRefused) {
      lines.push(entry.hintText)
    }
  }

  return lines.filter(isWords)
}

// What is said is each line that was not there before, with those said less than a
// second ago that still stand. Once no line of the live region stands, it is
// emptied, so that the same words are news when they come again.
function saying({state, atMs}) {
  const {lines: earlier, said} = state
  const lines = linesOf(state)
  const next = {...state, lines}
  const fresh = lines.filter((line) => !earlier.includes(line))
  const standing = lines.filter((line) => said.lines.includes(line))
  const isStanding = standing.length > 0 || said.text === NO_TEXT
  const isQuiet = fresh.length === 0 && isStanding

  if (isQuiet) {
    return stepTo(next)
  }

  let spoken = fresh

  if (atMs - said.atMs < SAID_TOGETHER_MS) {
    spoken = lines.filter((line) => fresh.includes(line) || standing.includes(line))
  }

  const text = spokenText(spoken)
  return {state: {...next, said: {lines: spoken, text, atMs}}, effects: [{kind: ViewEffectKind.announce, text}]}
}

// Focus moves as the field comes and goes, and where it is due. The rider's row that
// goes with the list and comes back moves none, since the rider can be elsewhere.
function focusing(state) {
  const focus = focusTargetOf(state)
  const isAtField = focus === FocusKind.field
  const wasAtField = state.focus === FocusKind.field
  const isMoved = state.isFocusDue || isAtField !== wasAtField
  const isDue = isMoved && state.isOpen
  const next = {...state, focus, isFocusDue: false}

  if (isDue) {
    return {state: next, effects: [{kind: ViewEffectKind.focus}]}
  }

  return stepTo(next)
}

// `state` without the read and the sends whose answer has not come in time. A read
// that failed leaves no list shown.
function expired({state, atMs}) {
  const next = {...state, sends: state.sends.filter((send) => atMs - send.atMs < SILENCE_MS_MAX)}

  if (atMs - state.readAtMs < SILENCE_MS_MAX) {
    return next
  }

  return unread(next)
}

// `state` with no list read and no read on its way.
function unread(state) {
  const next = {...state, readAtMs: NEVER_MS, lists: {}}

  for (const list of lists) {
    next.lists[list] = {...state.lists[list], isRead: false}
  }

  return next
}

// Sends the given scores that are due and not on their way, as far as the page's
// sends go, the shown list's first.
function sending({state, atMs}) {
  const {credit, kept, list: shownList} = state

  if (state.link !== LinkKind.live) {
    return stepTo({...state, dueIds: NONE})
  }

  const sends = [...state.sends]
  const dueIds = []
  const effects = []
  let ms = Math.min(credit.ms + atMs - credit.atMs, CREDIT_MS_MAX)

  for (const list of new Set([shownList, ...lists])) {
    const {given} = kept.unsent[list]
    const isDue = given !== null && state.dueIds.includes(given.entryId)

    if (isDue) {
      const {entryId, finishId, score, initials} = given
      const isOnItsWay = sends.some((send) => send.entryId === entryId)
      const isHeld = isOnItsWay || ms < SEND_INTERVAL_MS

      if (isHeld) {
        dueIds.push(entryId)
      } else {
        ms -= SEND_INTERVAL_MS
        sends.push({entryId, finishId, list, score, atMs})
        effects.push({kind: ViewEffectKind.send, sending: {entryId, list, score, initials}})
      }
    }
  }

  return {state: {...state, sends, dueIds, credit: {ms, atMs}}, effects}
}

// Starts the timer for the first moment at which something is to be done with no
// other event: a read or a send is given up, or a send that waits is earned.
function timing({state, event}) {
  const {credit, sends, readAtMs, dueIds, timerAtMs: runsAtMs} = state
  let timerAtMs = readAtMs + SILENCE_MS_MAX

  for (const send of sends) {
    timerAtMs = Math.min(timerAtMs, send.atMs + SILENCE_MS_MAX)
  }

  const isPaced = dueIds.length > 0 && credit.ms < SEND_INTERVAL_MS

  if (isPaced) {
    timerAtMs = Math.min(timerAtMs, credit.atMs + SEND_INTERVAL_MS - credit.ms)
  }

  const isRunning = timerAtMs === runsAtMs && event.kind !== ViewEventKind.woke
  const isSet = isRunning || timerAtMs === NEVER_MS

  if (isSet) {
    return stepTo({...state, timerAtMs})
  }

  // A browser's timer counts whole milliseconds.
  const afterMs = Math.ceil(timerAtMs - event.atMs)
  return {state: {...state, timerAtMs}, effects: [{kind: ViewEffectKind.startTimer, afterMs}]}
}

// `state` with a read of the lists on its way, where the page can ask for one.
function reading({state, atMs}) {
  const isAsked = state.link === LinkKind.live && state.readAtMs === NEVER_MS

  if (!isAsked) {
    return stepTo(state)
  }

  const readNumber = state.readNumber + 1
  return {state: {...state, readNumber, readAtMs: atMs}, effects: [{kind: ViewEffectKind.read, number: readNumber}]}
}

function withOutcome({state, list, outcome}) {
  return {...state, outcomes: {...state.outcomes, [list]: outcome}}
}

// Drops the open score of each list of `toldLists`, those whose rows have just come,
// that does not take it. The rider is told of one whose list is on the screen.
function dropping({state, toldLists}) {
  const effects = []
  let next = state

  for (const list of toldLists) {
    const {open} = state.kept.unsent[list]
    const isPassed = open !== null && isPassedBy({state, list, score: open.score})

    if (isPassed) {
      const isShown = state.isOpen && state.list === list
      effects.push({kind: ViewEffectKind.drop, list, entryId: open.entryId})

      if (isShown) {
        next = withOutcome({state, list, outcome: {...NO_OUTCOME, text: notEnteredText({list, score: open.score})}})
      }
    }
  }

  return {state: next, effects}
}

function onLinked({state, event}) {
  const {link, atMs} = event
  const {unsent} = state.kept

  if (link === state.link) {
    return stepTo(state)
  }

  const isReadDue = state.isOpen || isAnyUnsent({unsent})
  // A reply that was asked for before this is passed over.
  const linked = {...unread(state), link, appliedNumber: state.readNumber, dueIds: []}

  if (link !== LinkKind.live) {
    return stepTo(linked)
  }

  for (const list of lists) {
    if (unsent[list].given !== null) {
      linked.dueIds.push(unsent[list].given.entryId)
    }
  }

  if (isReadDue) {
    return reading({state: linked, atMs})
  }

  return stepTo(linked)
}

// A score that another window kept is judged by a list this page may not have read
// since it came live.
function onKeptChanged({state, event}) {
  const {unsent} = state.kept
  const isUnjudged = lists.some((list) => unsent[list].open !== null && !state.lists[list].isRead)

  if (isUnjudged) {
    return reading({state, atMs: event.atMs})
  }

  return stepTo(state)
}

// The screen forgets what came of the list it leaves, which the rider has seen.
function leaving(state) {
  return {...withOutcome({state, list: state.list, outcome: NO_OUTCOME}), entry: null, savedEntryId: NO_ID}
}

function closedFrom(state) {
  if (state.isOpen) {
    return {...leaving(state), isOpen: false, backList: null}
  }

  return state
}

function onOpened({state, event}) {
  const {list, isFromGame, atMs} = event
  const opened = {...closedFrom(state), isOpen: true, isFocusDue: true}

  if (list !== null) {
    assertCondition(lists.includes(list), `high scores: an opening at the list ${String(list)}`)
    opened.list = list
  }

  if (isFromGame) {
    opened.backList = list
  }

  return reading({state: opened, atMs})
}

function pickedFrom({state, list}) {
  assertCondition(lists.includes(list), `high scores: a choice of the list ${String(list)}`)

  const isChange = state.isOpen && list !== state.list

  if (isChange) {
    return {...leaving(state), list}
  }

  return state
}

// The first three letters of `text`, as capitals. A keyboard and a paste can bring
// more of them, and other characters in between.
function lettersOf(text) {
  let letters = NO_TEXT

  for (const character of text) {
    if (LETTER_PATTERN.test(character)) {
      letters += character.toUpperCase()
    }
  }

  return letters.slice(0, INITIALS_LENGTH)
}

function typedFrom({state, text}) {
  const {entry, blockedFinishIds, list} = state
  const letters = lettersOf(text)
  const isChange = entry !== null && entry.letters !== letters

  if (isChange) {
    return {...state, entry: {...entry, letters, isShort: false}, blockedFinishIds: {...blockedFinishIds, [list]: NO_ID}}
  }

  return state
}

// The initials go to the score that the field was drawn for. One that another window
// has changed since is not changed again, and the screen follows it.
function onSave(state) {
  const {list, entry, dueIds} = state

  if (entry === null) {
    return stepTo(state)
  }

  const {entryId, letters: initials} = entry

  if (initials.length < INITIALS_LENGTH) {
    return stepTo({...state, entry: {...entry, isShort: true}, isFocusDue: true})
  }

  return {
    state: {...state, savedEntryId: entryId, dueIds: [...dueIds, entryId]},
    effects: [{kind: ViewEffectKind.give, list, entryId, initials}]
  }
}

function onSkip({state, event}) {
  const {list, entry} = state
  const isHeard = entry !== null && event.atMs - entry.sinceMs >= PRESS_GUARD_MS

  if (isHeard) {
    return {state, effects: [{kind: ViewEffectKind.drop, list, entryId: entry.entryId}]}
  }

  return stepTo(state)
}

// The one button sends the score again and reads the lists again, whichever of the
// two there is to do. It is gone once it is pressed.
function onRetry({state, event}) {
  const {list} = state
  const isHeard = state.isOpen && isRetryOffered(state)

  if (!isHeard) {
    return stepTo(state)
  }

  const next = {...state, isFocusDue: true}

  if (isUnanswered({state, list})) {
    const {entryId} = state.kept.unsent[list].given
    next.savedEntryId = entryId
    next.dueIds = [...state.dueIds, entryId]
  }

  if (state.lists[list].isRead) {
    return stepTo(next)
  }

  return reading({state: next, atMs: event.atMs})
}

function onBack(state) {
  if (state.backList === null) {
    return stepTo(state)
  }

  return {state, effects: [{kind: ViewEffectKind.goBack, list: state.backList}]}
}

function isRow({initials, score}) {
  return isInitials(initials) && isScore(score)
}

function rowFrom(value) {
  const {initials, score} = {...value}
  return {initials, score}
}

// Whether `value` is what a list shows, at most ten rows with the best first, and its
// `rows` where it is.
function rowsFrom({list, value}) {
  const isList = Array.isArray(value) && value.length <= ROW_COUNT

  if (!isList) {
    return {isRead: false}
  }

  const rows = Array.from(value, rowFrom)

  for (const [index, {score}] of rows.entries()) {
    const better = rows.slice(0, index)
    const isRanked = isRow(rows[index]) && placeIn({list, rows: better, score}) === index + 1

    if (!isRanked) {
      return {isRead: false}
    }
  }

  return {isRead: true, rows}
}

function isSame({value, other}) {
  return JSON.stringify(value) === JSON.stringify(other)
}

// A reply that comes after its 20 seconds is read too, and one that comes after a
// later one's is not. A place that a score entered at stands while the list does.
function onListsRead({state, event}) {
  const {number, reply} = event

  if (number <= state.appliedNumber) {
    return stepTo(state)
  }

  const {lists: shown} = {...reply}
  const read = {...state, appliedNumber: number, lists: {}, outcomes: {}}
  const toldLists = []

  for (const list of lists) {
    const {kind, rows: value} = {...{...shown}[list]}
    const {rows} = state.lists[list]
    const outcome = state.outcomes[list]
    read.lists[list] = {rows, isRead: false}
    read.outcomes[list] = outcome

    if (kind === OPEN_KIND) {
      read.lists[list] = {rows, ...rowsFrom({list, value})}
    }

    if (read.lists[list].isRead) {
      toldLists.push(list)
    }

    const isMoved = outcome.place !== NO_PLACE && !isSame({value: read.lists[list].rows, other: rows})

    if (isMoved) {
      read.outcomes[list] = NO_OUTCOME
    }
  }

  if (number === state.readNumber) {
    read.readAtMs = NEVER_MS
  }

  return dropping({state: read, toldLists})
}

function onAnswered({state, event}) {
  const answer = {...event.answer}
  const {list, entryId} = answer

  if (lists.includes(list)) {
    return onHeard({state, event, list, entryId, answer})
  }

  return stepTo(state)
}

// What a reply or an answer, of any kind, does to the score it names. It counts for a
// score that is on its way from this page, or that is kept as given.
function onHeard({state, event, list, entryId, answer}) {
  const {kind, reason} = answer
  const {given} = state.kept.unsent[list]
  const sent = state.sends.filter((send) => send.entryId === entryId && send.list === list)
  const meant = [...sent]
  const isKept = given !== null && given.entryId === entryId

  if (isKept) {
    meant.push(given)
  }

  const isFinal = meant.length > 0 && kind !== HighScoreAnswerKind.received

  if (!isFinal) {
    return stepTo(state)
  }

  const heard = {...state, sends: state.sends.filter((send) => !sent.includes(send))}

  if (!settlingKinds.includes(kind)) {
    return stepTo(heard)
  }

  const settled = settledFrom({state: heard, event, list, score: meant[0], answer})
  return {state: settled.state, effects: [{kind: ViewEffectKind.take, list, entryId, answer: {kind, reason}}, ...settled.effects]}
}

// `state` with what came of `score`. The lists are read again but where the answer
// brings the list. An `entered` whose place, row, or list cannot be read has entered
// all the same, and the rider finds it in the list.
function settledFrom({state, event, list, score: {entryId, finishId, score}, answer}) {
  const {kind, reason, place} = answer
  const {isRead, rows} = rowsFrom({list, value: answer.rows})
  let {blockedFinishIds} = state
  let outcome = NO_OUTCOME

  if (kind === HighScoreAnswerKind.entered) {
    const isPlace = isRead && isScore(place)
    const isRanked = isPlace && isSame({value: rows[place - 1], other: rowFrom(answer)})

    if (isRanked) {
      outcome = {text: enteredText({list, score: answer.score, place}), place, entryId}
      const told = {...state, lists: {...state.lists, [list]: {isRead, rows}}}
      const dropped = dropping({state: told, toldLists: [list]})
      const entered = withOutcome({state: dropped.state, list, outcome})
      const isOwnShown = entryId === state.savedEntryId && focusTargetOf(entered) === FocusKind.ownRow
      return {state: {...entered, isFocusDue: isOwnShown}, effects: dropped.effects}
    }
  } else if (kind === HighScoreAnswerKind.notEntered) {
    outcome = {...NO_OUTCOME, text: notEnteredText({list, score})}
  } else if (reason === HighScoreRefusal.initials) {
    blockedFinishIds = {...blockedFinishIds, [list]: finishId}
  } else {
    outcome = {...NO_OUTCOME, text: refusedText({list, score})}
  }

  return reading({state: withOutcome({state: {...state, blockedFinishIds}, list, outcome}), atMs: event.atMs})
}

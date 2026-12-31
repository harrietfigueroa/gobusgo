// The high scores as the window of the games shows them, as one more session of it.
// This module holds the elements, hears the field and the presses, and moves focus.
// What is shown is what `shownOf` gives, and what a press does is worked out by the
// rules, which `highScores` carries out.
//
// What the server and storage hold goes in as text, never as HTML.

import {button, element} from "./dom_element.js"
import {
  HIDDEN_TEXT_CLASS_NAME,
  focusOn,
  group,
  hearPress,
  isOutOfReach,
  keepFocusedInView,
  titleHeader,
  writeAttribute,
  writeText
} from "./game_view_parts.js"
import {HIGH_SCORES_NAME, highScores} from "./high_scores_session.js"
import {FocusKind, ViewEventKind, caretIndexOf, focusTargetOf, shownOf} from "./high_scores_state.js"
import {
  GAMES_LABEL,
  GAME_CHOICES,
  HEADING_TEXT,
  INITIALS_LABEL,
  LEVELS_LABEL,
  LEVEL_CHOICES,
  NO_TEXT,
  RETRY_TEXT,
  SAVE_TEXT,
  SKIP_TEXT
} from "./high_scores_text.js"
import {unreachable} from "#core/assert.js"

const FIELD_ID = "high-scores-initials"
const HINT_ID = "high-scores-hint"
const CAPTION_ID = "high-scores-caption"
const ENTER_KEY = "Enter"
const ROW_COUNT = 10

const fieldAttributes = Object.freeze({
  id: FIELD_ID,
  type: "text",
  autocapitalize: "characters",
  autocomplete: "off",
  autocorrect: "off",
  spellcheck: "false",
  enterkeyhint: "done",
  "aria-describedby": HINT_ID
})

function choiceElements({label, choices}) {
  const root = group({className: "high-scores-choices", label})
  const buttons = new Map()

  for (const {list, text} of choices) {
    const choice = button({className: "high-scores-choice", text})
    hearPress(choice, () => { highScores.send({kind: ViewEventKind.listPicked, list}) })
    buttons.set(list, choice)
    root.append(choice)
  }

  return {root, buttons}
}

function entryElements() {
  const root = element({tag: "form", className: "high-scores-entry"})
  root.noValidate = true
  const result = element({tag: "p", className: "high-scores-result"})
  const place = element({tag: "p", className: "high-scores-place"})
  const label = element({tag: "label", className: "high-scores-label", text: INITIALS_LABEL})
  label.htmlFor = FIELD_ID
  const field = element({tag: "input", className: "high-scores-field"})

  for (const [name, value] of Object.entries(fieldAttributes)) {
    field.setAttribute(name, value)
  }

  const hint = element({tag: "p", className: "high-scores-hint"})
  hint.id = HINT_ID
  const actions = element({tag: "div", className: "high-scores-actions"})
  const skip = button({className: "high-scores-control", text: SKIP_TEXT})
  const save = button({className: "game-view-primary", text: SAVE_TEXT})
  save.type = "submit"
  actions.append(skip, save)
  root.append(result, place, label, field, hint, actions)
  return {root, result, place, field, hint, skip}
}

// The spoken word of a row with no score stands beside the dashes that are seen.
function rowElements() {
  const root = element({tag: "li", className: "high-scores-row"})
  const place = element({tag: "span", className: "high-scores-row-place"})
  const name = element({tag: "span", className: "high-scores-row-name"})
  const initials = element({tag: "span", className: "high-scores-row-initials"})
  const spoken = element({tag: "span", className: HIDDEN_TEXT_CLASS_NAME})
  const mark = element({tag: "span", className: "high-scores-row-mark"})
  const score = element({tag: "span", className: "high-scores-row-score"})
  name.append(initials, spoken, mark)
  root.append(place, name, score)
  return {root, place, initials, spoken, mark, score}
}

function listElements() {
  const root = element({tag: "ol", className: "high-scores-list"})
  // Safari leaves a list without markers out of what a screen reader hears of.
  // https://developer.mozilla.org/en-US/docs/Web/CSS/list-style#accessibility — checked 2026-12-30
  root.setAttribute("role", "list")
  root.setAttribute("aria-labelledby", CAPTION_ID)
  const rows = Array.from({length: ROW_COUNT}, rowElements)

  for (const row of rows) {
    root.append(row.root)
  }

  return {root, rows}
}

function viewElements() {
  const root = element({tag: "div", className: "high-scores"})
  const header = titleHeader({title: HEADING_TEXT})
  header.heading.tabIndex = -1
  header.caption.id = CAPTION_ID
  const games = choiceElements({label: GAMES_LABEL, choices: GAME_CHOICES})
  const levels = choiceElements({label: LEVELS_LABEL, choices: LEVEL_CHOICES})
  const outcome = element({tag: "p", className: "high-scores-outcome"})
  const note = element({tag: "p", className: "high-scores-note"})
  const message = element({tag: "p", className: "high-scores-note"})
  const retry = button({className: "game-view-primary", text: RETRY_TEXT})
  const entry = entryElements()
  const list = listElements()
  const back = button({className: "high-scores-control"})
  const status = element({tag: "p", className: HIDDEN_TEXT_CLASS_NAME})
  status.setAttribute("role", "status")
  const body = element({tag: "div", className: "high-scores-body"})
  body.append(games.root, levels.root, outcome, note, message, retry, entry.root, list.root, back)
  root.append(header.root, body, status)
  return {root, header, body, games, levels, outcome, note, message, retry, entry, list, back, status}
}

// Writes `text` into `target`, which is not there without one.
function drawText({target, text}) {
  target.toggleAttribute("hidden", text === NO_TEXT)
  writeText({target, text})
}

function drawChoices({elements: {root, buttons}, choices}) {
  root.toggleAttribute("hidden", choices.length === 0)

  for (const {list, isChosen} of choices) {
    writeAttribute({target: buttons.get(list), name: "aria-pressed", value: isChosen})
  }
}

function drawRow({elements, row}) {
  const {root, place, initials, spoken, mark, score} = elements
  const isSpokenApart = row.spokenText !== row.initialsText
  let spokenText = NO_TEXT

  if (isSpokenApart) {
    spokenText = row.spokenText
  }

  writeText({target: place, text: String(row.place)})
  writeText({target: initials, text: row.initialsText})
  writeAttribute({target: initials, name: "aria-hidden", value: isSpokenApart})
  writeText({target: spoken, text: spokenText})
  drawText({target: mark, text: row.markText})
  writeText({target: score, text: row.scoreText})
  drawOwn({root, isOwn: row.markText !== NO_TEXT})
}

// The rider's own row takes focus, and no other does.
function drawOwn({root, isOwn}) {
  root.toggleAttribute("data-own", isOwn)

  if (isOwn) {
    root.setAttribute("tabindex", "-1")
  } else {
    root.removeAttribute("tabindex")
  }
}

// Whether `target` is a row that is not, or not any more, the rider's own, which holds
// no focus.
function isOtherRow(target) {
  return target.matches(".high-scores-row:not([data-own])")
}

function drawList({elements: {root, rows: rowsOfList}, rows}) {
  root.toggleAttribute("hidden", rows.length === 0)

  for (const [index, row] of rows.entries()) {
    drawRow({elements: rowsOfList[index], row})
  }
}

function pressSkip() {
  highScores.send({kind: ViewEventKind.skipPicked})
}

function pressRetry() {
  highScores.send({kind: ViewEventKind.retryPicked})
}

function pressBack() {
  highScores.send({kind: ViewEventKind.backPicked})
}

// An Enter that is held from another screen, or after a save, presses nothing.
function pressKey(event) {
  const isHeldEnter = event.repeat && event.key === ENTER_KEY

  if (isHeldEnter) {
    event.preventDefault()
  }
}

function start({container}) {
  const elements = viewElements()
  const {root, header, body, entry, list, status} = elements
  let state = null
  let isComposing = false
  let endKeeping = null

  // Writes the letters into the field where they are not its text. Text that a
  // keyboard is still composing is the keyboard's until it is done.
  function writeField(letters) {
    const {field} = entry
    const hasFocus = document.activeElement === field
    const isHeld = isComposing && hasFocus
    const isSettled = isHeld || field.value === letters

    if (isSettled) {
      return
    }

    const caretIndex = caretIndexOf({text: field.value, caretIndex: field.selectionStart})
    field.value = letters

    // Only a field with focus has the rider's caret.
    if (hasFocus) {
      field.setSelectionRange(caretIndex, caretIndex)
    }
  }

  function drawEntry(shown) {
    entry.root.hidden = shown === null

    if (shown === null) {
      writeField(NO_TEXT)
      return
    }

    writeText({target: entry.result, text: shown.resultText})
    writeText({target: entry.place, text: shown.placeText})
    writeText({target: entry.hint, text: shown.hintText})
    writeAttribute({target: entry.field, name: "aria-invalid", value: shown.isRefused})
    writeField(shown.letters)
  }

  function focusTargetElement() {
    const target = focusTargetOf(state)

    switch (target) {
      case FocusKind.heading:
        return header.heading
      case FocusKind.field:
        return entry.field
      case FocusKind.ownRow:
        return list.root.querySelector("[data-own]")
      default:
        return unreachable(target, "high scores view: a focus target of unknown kind")
    }
  }

  function focus() {
    const target = focusTargetElement()

    if (target === header.heading) {
      root.scrollIntoView({block: "start"})
    }

    focusOn(target)
  }

  // The header is followed, and the pointers with it, only while the screen is open.
  function followOpening() {
    const isKept = endKeeping !== null

    if (state.isOpen === isKept) {
      return
    }

    if (state.isOpen) {
      endKeeping = keepFocusedInView({root, header: header.root, body})
    } else {
      endKeeping()
      endKeeping = null
    }
  }

  function draw(next) {
    const focused = document.activeElement
    state = next
    const shown = shownOf(state)
    writeText({target: header.caption, text: shown.captionText})
    drawChoices({elements: elements.games, choices: shown.games})
    drawChoices({elements: elements.levels, choices: shown.levels})
    drawText({target: elements.outcome, text: shown.outcomeText})
    drawText({target: elements.note, text: shown.noteText})
    drawText({target: elements.message, text: shown.messageText})
    elements.retry.hidden = !shown.isRetryOffered
    drawEntry(shown.entry)
    drawList({elements: list, rows: shown.rows})
    drawText({target: elements.back, text: shown.backText})
    followOpening()

    const hadFocus = state.isOpen && root.contains(focused)
    const isGone = isOutOfReach(focused) || isOtherRow(focused)
    const isLost = hadFocus && isGone

    if (isLost) {
      focus()
    }
  }

  function sendText() {
    highScores.send({kind: ViewEventKind.typed, text: entry.field.value})
  }

  function submit(event) {
    event.preventDefault()
    sendText()
    highScores.send({kind: ViewEventKind.savePicked})
  }

  function listen() {
    root.addEventListener("keydown", pressKey)
    entry.root.addEventListener("submit", submit)
    entry.field.addEventListener("input", sendText)
    entry.field.addEventListener("compositionstart", () => { isComposing = true })
    entry.field.addEventListener("compositionend", () => {
      isComposing = false
      sendText()
    })
    hearPress(entry.skip, pressSkip)
    hearPress(elements.retry, pressRetry)
    hearPress(elements.back, pressBack)
  }

  listen()
  container.append(root)
  highScores.show({draw, focus, say(text) { status.textContent = text }})
  return {
    resume() {
      // The screen opens, and moves focus, at the event that names its list.
    },
    pause() { highScores.paused() },
    destroy() { highScores.leave() }
  }
}

/** The high scores among the sessions of the window: their `name` and their `start` call. */
export const highScoresSession = Object.freeze({name: HIGH_SCORES_NAME, start})

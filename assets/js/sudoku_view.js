// The daily Sudoku as the window of the games plays it: the page of a
// session, which draws the states the games' worker sends and sends it what
// the rider does. This module holds the elements, moves focus, and reads and
// writes storage; what a press or a key does next is worked out by a pure
// transition, whose effects are applied here.
//
// Each cell of the board is a button in a grid cell, and one of them, the
// chosen cell's, takes the Tab key. The chosen cell stays while focus is
// elsewhere, so a press of the pad, or a digit key wherever focus is in the
// game, writes into it.

import {button, element} from "./dom_element.js"
import {startGame} from "./games_client.js"
import {GameName, SudokuActionKind} from "./games_messages.js"
import {writeMessage} from "./message.js"
import {storedSettings} from "./stored_settings.js"
import {ProgressChangeKind, dateOf} from "./sudoku_progress.js"
import {
  EntryMode,
  FocusTarget,
  ScreenKind,
  ViewEffectKind,
  ViewEventKind,
  focusTargetOf,
  isPaused,
  isPlaying,
  isSolved,
  isViewKey,
  openedView,
  transition
} from "./sudoku_view_state.js"
import {DIGITS, LEVELS, LEVEL_NAMES, NO_TEXT, SIDE_COUNT, cellLooks, dateText, restText, rowText, solvedText, timeText} from "./sudoku_view_text.js"
import {unreachable} from "#core/assert.js"

const TITLE = "Sudoku"
const PREPARING_TEXT = "Preparing the puzzle"
const PAUSED_TEXT = "Paused"
const PAUSE_TEXT = "Pause"
const RESUME_TEXT = "Resume"
const RETRY_TEXT = "Try again"
const SOLVED_MARK = " ✓"
const SOLVED_MARK_TEXT = ", solved"
const HIDDEN_TEXT_CLASS_NAME = "sr-only"
const MESSAGE_CLASS_NAME = "sudoku-message"
const TIME_NONE_MS = 0
const TAB_STOP = "0"
const NO_TAB_STOP = "-1"
const SVG_NAMESPACE = "http://www.w3.org/2000/svg"
const ICON_VIEW_BOX = "0 0 16 16"
const PAUSE_ICON_PATH = "M3 1H6.5V15H3Z M9.5 1H13V15H9.5Z"
const RESUME_ICON_PATH = "M3 1L14 8L3 15Z"
const ENTRY_MODE_NAMES = Object.freeze({[EntryMode.numbers]: "Numbers", [EntryMode.notes]: "Notes"})
const ENTRY_MODES = Object.freeze([EntryMode.numbers, EntryMode.notes])

// What stands over the board, or nothing while the board is shown.
const CoverKind = Object.freeze({none: "none", paused: "paused", preparing: "preparing", message: "message"})

// Writes happen where a value differs, since a tick of the clock draws the
// whole state again each second.
function writeText({target, text}) {
  if (target.textContent !== text) {
    target.replaceChildren(text)
  }
}

function writeAttribute({target, name, value}) {
  const text = String(value)

  if (target.getAttribute(name) !== text) {
    target.setAttribute(name, text)
  }
}

function group({className, label}) {
  const created = element({tag: "div", className})
  created.setAttribute("role", "group")
  created.setAttribute("aria-label", label)
  return created
}

function iconPath() {
  return document.createElementNS(SVG_NAMESPACE, "path")
}

function iconOf(path) {
  const icon = document.createElementNS(SVG_NAMESPACE, "svg")
  icon.setAttribute("viewBox", ICON_VIEW_BOX)
  icon.setAttribute("aria-hidden", "true")
  icon.classList.add("sudoku-clock-icon")
  icon.append(path)
  return icon
}

function headerElements() {
  const root = element({tag: "div", className: "sudoku-header"})
  const titles = element({tag: "div", className: "sudoku-titles"})
  const title = element({tag: "h2", className: "sudoku-title", text: TITLE})
  const date = element({tag: "p", className: "sudoku-date"})
  titles.append(title, date)
  const clock = element({tag: "div", className: "sudoku-clock"})
  const clockButton = button({className: "sudoku-clock-button"})
  const clockIconPath = iconPath()
  clockButton.append(iconOf(clockIconPath))
  const time = element({tag: "span", className: "sudoku-time"})
  clock.append(clockButton, time)
  root.append(titles, clock)
  return {root, date, clockButton, clockIconPath, time}
}

function levelElements() {
  const root = group({className: "sudoku-levels", label: "Level"})
  const buttons = new Map()

  for (const level of LEVELS) {
    const levelButton = button({className: "sudoku-level", text: LEVEL_NAMES[level]})
    const mark = element({tag: "span", className: "sudoku-level-mark", text: SOLVED_MARK})
    mark.setAttribute("aria-hidden", "true")
    const words = element({tag: "span", className: HIDDEN_TEXT_CLASS_NAME, text: SOLVED_MARK_TEXT})
    levelButton.append(mark, words)
    root.append(levelButton)
    buttons.set(level, {levelButton, solvedParts: [mark, words]})
  }

  return {root, buttons}
}

function boardElements() {
  const root = element({tag: "div", className: "sudoku-board"})
  root.setAttribute("role", "grid")
  root.setAttribute("aria-label", "Sudoku board")
  const cells = []

  for (let row = 0; row < SIDE_COUNT; row += 1) {
    const rowElement = element({tag: "div", className: "sudoku-row"})
    rowElement.setAttribute("role", "row")
    root.append(rowElement)

    for (let column = 0; column < SIDE_COUNT; column += 1) {
      const gridCell = element({tag: "div", className: "sudoku-grid-cell"})
      gridCell.setAttribute("role", "gridcell")
      const cellButton = button({className: "sudoku-cell"})
      cellButton.tabIndex = -1
      gridCell.append(cellButton)
      rowElement.append(gridCell)
      cells.push({gridCell, cellButton, drawContent: contentDrawing(cellButton)})
    }
  }

  return {root, cells}
}

function coverElements() {
  const root = element({tag: "div", className: "sudoku-cover"})
  root.tabIndex = -1
  const text = element({tag: "p", className: MESSAGE_CLASS_NAME})
  const coverButton = button({className: "sudoku-primary"})
  root.append(text, coverButton)
  return {root, text, coverButton}
}

function solvedElements() {
  const root = element({tag: "div", className: "sudoku-solved"})
  const headline = element({tag: "p", className: "sudoku-solved-headline"})
  const rest = element({tag: "p", className: "sudoku-solved-rest"})
  root.append(headline, rest)
  return {root, headline, rest}
}

function controlElements() {
  const root = element({tag: "div", className: "sudoku-controls"})
  const entry = element({tag: "div", className: "sudoku-entry"})
  const modes = group({className: "sudoku-modes", label: "Entry mode"})
  const modeButtons = new Map()

  for (const entryMode of ENTRY_MODES) {
    const modeButton = button({className: "sudoku-mode", text: ENTRY_MODE_NAMES[entryMode]})
    modes.append(modeButton)
    modeButtons.set(entryMode, modeButton)
  }

  const undo = button({className: "sudoku-edit", text: "Undo"})
  const erase = button({className: "sudoku-edit", text: "Erase"})
  entry.append(modes, undo, erase)
  const pad = group({className: "sudoku-pad", label: "Digits"})
  const digitButtons = new Map()

  for (const digit of DIGITS) {
    const digitButton = button({className: "sudoku-digit", text: String(digit)})
    pad.append(digitButton)
    digitButtons.set(digit, digitButton)
  }

  root.append(entry, pad)
  return {root, modeButtons, undo, erase, pad, digitButtons}
}

function viewElements() {
  const root = element({tag: "div", className: "sudoku"})
  const header = headerElements()
  const levels = levelElements()
  const board = boardElements()
  const cover = coverElements()
  const solved = solvedElements()
  const controls = controlElements()
  const status = element({tag: "p", className: HIDDEN_TEXT_CLASS_NAME})
  status.setAttribute("role", "status")

  const stage = element({tag: "div", className: "sudoku-stage"})
  stage.append(board.root, cover.root)
  const main = element({tag: "div", className: "sudoku-main"})
  main.append(levels.root, stage)
  const side = element({tag: "div", className: "sudoku-side"})
  side.append(solved.root, controls.root)
  const body = element({tag: "div", className: "sudoku-body"})
  body.append(main, side)
  root.append(header.root, body, status)
  return {root, header, body, levels, board, cover, solved, controls, status}
}

function coverKindOf(state) {
  if (isPaused(state)) {
    return CoverKind.paused
  }

  switch (state.screen.kind) {
    case ScreenKind.board:
      return CoverKind.none
    case ScreenKind.preparing:
      return CoverKind.preparing
    case ScreenKind.unavailable:
    case ScreenKind.failed:
      return CoverKind.message
    default:
      return unreachable(state.screen.kind, "sudoku view: a screen of unknown kind")
  }
}

function elapsedMsOf(state) {
  if (state.screen.kind === ScreenKind.board) {
    return state.screen.board.elapsedMs
  }

  return TIME_NONE_MS
}

function drawHeader({elements, state}) {
  const {date, clockButton, clockIconPath, time} = elements.header
  const elapsedMs = elapsedMsOf(state)
  writeText({target: date, text: dateText(state.date)})
  writeText({target: time, text: timeText(elapsedMs)})
  const isStopped = isPaused(state)
  const isRunnable = isStopped || isPlaying(state)
  clockButton.hidden = !isRunnable

  if (isStopped) {
    writeAttribute({target: clockIconPath, name: "d", value: RESUME_ICON_PATH})
    writeAttribute({target: clockButton, name: "aria-label", value: RESUME_TEXT})
  } else {
    writeAttribute({target: clockIconPath, name: "d", value: PAUSE_ICON_PATH})
    writeAttribute({target: clockButton, name: "aria-label", value: PAUSE_TEXT})
  }
}

function drawLevels({elements, state}) {
  for (const [level, {levelButton, solvedParts}] of elements.levels.buttons) {
    writeAttribute({target: levelButton, name: "aria-pressed", value: level === state.level})
    const isLevelSolved = state.solvedLevels.includes(level)

    for (const part of solvedParts) {
      part.hidden = !isLevelSolved
    }
  }
}

function notesElement(notes) {
  const created = element({tag: "span", className: "sudoku-notes"})

  for (const digit of DIGITS) {
    const note = document.createElement("span")

    if (notes.includes(digit)) {
      note.textContent = String(digit)
    }

    created.append(note)
  }

  return created
}

// The digit or the notes a cell shows, as one text that tells two contents
// apart.
function contentOf(look) {
  if (look.isFilled) {
    return String(look.digit)
  }

  if (look.notes.length > 0) {
    return `notes ${look.notes.join(" ")}`
  }

  return NO_TEXT
}

// Draws the digit or the notes of a cell in `cellButton` where they are not
// the ones it drew last.
function contentDrawing(cellButton) {
  let drawn = NO_TEXT

  return (look) => {
    const content = contentOf(look)

    if (content === drawn) {
      return
    }

    drawn = content

    if (look.isFilled) {
      cellButton.replaceChildren(content)
    } else {
      cellButton.replaceChildren(notesElement(look.notes))
    }
  }
}

function drawCell({cellElements, look, isChosen}) {
  const {gridCell, cellButton, drawContent} = cellElements
  writeAttribute({target: cellButton, name: "aria-label", value: look.name})
  writeAttribute({target: gridCell, name: "aria-selected", value: isChosen})
  writeAttribute({target: gridCell, name: "data-mark", value: look.mark})
  gridCell.toggleAttribute("data-given", look.isGiven)
  gridCell.toggleAttribute("data-repeated", look.isRepeated)

  if (isChosen) {
    writeAttribute({target: cellButton, name: "tabindex", value: TAB_STOP})
  } else {
    writeAttribute({target: cellButton, name: "tabindex", value: NO_TAB_STOP})
  }

  drawContent(look)
}

function drawBoard({elements, state}) {
  const {root, cells} = elements.board
  const isShown = coverKindOf(state) === CoverKind.none
  root.hidden = !isShown

  if (!isShown) {
    return
  }

  const looks = cellLooks({board: state.screen.board, cell: state.cell})

  for (const [cell, look] of looks.entries()) {
    drawCell({cellElements: cells[cell], look, isChosen: cell === state.cell})
  }
}

function drawCover({elements, state}) {
  const {root, text, coverButton} = elements.cover
  const kind = coverKindOf(state)
  root.hidden = kind === CoverKind.none
  const isFailed = state.screen.kind === ScreenKind.failed
  const isGoingOn = kind === CoverKind.paused
  coverButton.hidden = !(isFailed || isGoingOn)
  writeAttribute({target: root, name: "data-cover", value: kind})

  switch (kind) {
    case CoverKind.none:
      break
    case CoverKind.paused:
      writeText({target: text, text: PAUSED_TEXT})
      writeText({target: coverButton, text: RESUME_TEXT})
      break
    case CoverKind.preparing:
      writeText({target: text, text: PREPARING_TEXT})
      break
    case CoverKind.message:
      writeMessage({element: text, message: state.screen.message})
      writeText({target: coverButton, text: RETRY_TEXT})
      break
    default:
      unreachable(kind, "sudoku view: a cover of unknown kind")
  }
}

function drawSide({elements, state}) {
  const {solved, controls} = elements
  const isDone = isSolved(state)
  solved.root.hidden = !isDone
  controls.root.hidden = isDone

  if (isDone) {
    writeText({target: solved.headline, text: solvedText(state.screen.board)})
    writeText({target: solved.rest, text: restText(state.solvedLevels)})
    return
  }

  controls.root.inert = coverKindOf(state) !== CoverKind.none

  for (const [entryMode, modeButton] of controls.modeButtons) {
    writeAttribute({target: modeButton, name: "aria-pressed", value: entryMode === state.entryMode})
  }

  const isNoting = state.entryMode === EntryMode.notes
  controls.pad.toggleAttribute("data-notes", isNoting)

  for (const [digit, digitButton] of controls.digitButtons) {
    if (isNoting) {
      writeAttribute({target: digitButton, name: "aria-label", value: `Note ${digit}`})
    } else {
      writeAttribute({target: digitButton, name: "aria-label", value: `Enter ${digit}`})
    }
  }

  drawUndo({undo: controls.undo, screen: state.screen})
}

// The button that took back the last change keeps focus, which a disabled
// one loses.
function drawUndo({undo, screen}) {
  const isUndoable = screen.kind === ScreenKind.board && screen.board.canUndo
  writeAttribute({target: undo, name: "aria-disabled", value: !isUndoable})
}

function draw({elements, state}) {
  drawHeader({elements, state})
  drawLevels({elements, state})
  drawBoard({elements, state})
  drawCover({elements, state})
  drawSide({elements, state})
}

function isOutOfReach(target) {
  const isLeftOut = target.closest("[hidden], [inert]") !== null
  return isLeftOut || target.disabled === true
}

function focusTargetElement({elements, state}) {
  const target = focusTargetOf(state)

  switch (target) {
    case FocusTarget.cell:
      return elements.board.cells[state.cell].cellButton
    case FocusTarget.resume:
    case FocusTarget.retry:
      return elements.cover.coverButton
    case FocusTarget.cover:
      return elements.cover.root
    default:
      return unreachable(target, "sudoku view: a focus target of unknown kind")
  }
}

function today() {
  const now = new Date()
  return dateOf(now)
}

// The worker takes on a level from the newer of its own game and the record
// storage holds, so the actions that take one on carry what is stored as they
// are sent.
function withStored(action) {
  const isTakingOn = action.kind === SudokuActionKind.openLevel || action.kind === SudokuActionKind.resume

  if (isTakingOn) {
    return {...action, stored: storedSettings.readSudokuProgress()}
  }

  return action
}

// A key with Ctrl, Alt, or Meta is the browser's.
function isGameKey(event) {
  const isWithControl = event.ctrlKey || event.metaKey
  const isShortcut = isWithControl || event.altKey
  return isViewKey(event.key) && !isShortcut
}

function start({container, refreshStatus}) {
  const elements = viewElements()
  const date = today()
  const stored = storedSettings.openSudokuDay(date)
  const opened = openedView({date, stored})
  let {state} = opened
  let session = null

  function follow(step) {
    const focused = document.activeElement
    const isHeld = elements.root.contains(focused)
    state = step.state
    draw({elements, state})
    // The cover holds focus itself only while it has no button to hold it.
    const isUnplaced = focused === elements.cover.root || isOutOfReach(focused)
    const isLost = isHeld && isUnplaced

    if (isLost) {
      takeFocus()
    }

    for (const effect of step.effects) {
      applyEffect(effect)
    }
  }

  function send(event) {
    follow(transition({state, event}))
  }

  function takeFocus() {
    const target = focusTargetElement({elements, state})
    // WebKit refuses focus to an element shown since the last layout, and
    // reading a size makes one.
    target.getBoundingClientRect()
    target.focus()
  }

  function reopenSession(sessionDate) {
    session.act({kind: SudokuActionKind.reopen, date: sessionDate, stored: storedSettings.readSudokuProgress()})
  }

  // Where another tab is ahead on the level, the board goes on from there.
  function store(value) {
    const change = storedSettings.writeSudokuLevel(value)
    refreshStatus()

    if (change === ProgressChangeKind.behind) {
      reopenSession(value.date)
    }
  }

  // The worker judges what storage holds, read as it is asked to. The live
  // region is emptied, since a second failure in the same words is news too.
  function startSession({date: sessionDate, level}) {
    elements.status.textContent = NO_TEXT
    session = startGame({
      game: GameName.sudoku,
      options: {date: sessionDate, level, stored: storedSettings.readSudokuProgress()},
      onState(received) { send({kind: ViewEventKind.received, state: received}) },
      onStore: store,
      onFailure() { send({kind: ViewEventKind.failed}) }
    })
  }

  function applyEffect(effect) {
    switch (effect.kind) {
      case ViewEffectKind.start:
        startSession(effect)
        break
      case ViewEffectKind.reopen:
        reopenSession(effect.date)
        break
      case ViewEffectKind.act:
        session.act(withStored(effect.action))
        break
      case ViewEffectKind.announce:
        elements.status.textContent = effect.text
        break
      case ViewEffectKind.focus:
        takeFocus()
        break
      default:
        unreachable(effect.kind, "sudoku view: an effect of unknown kind")
    }
  }

  function turnClock() {
    if (isPaused(state)) {
      send({kind: ViewEventKind.resumed})
    } else {
      send({kind: ViewEventKind.paused})
    }
  }

  function goOn() {
    if (state.screen.kind === ScreenKind.failed) {
      send({kind: ViewEventKind.retried})
    } else {
      send({kind: ViewEventKind.resumed})
    }
  }

  // A screen reader can focus a cell the arrows did not reach.
  function followFocus(cell) {
    if (cell !== state.cell) {
      send({kind: ViewEventKind.cellPicked, cell})
    }
  }

  // Safari leaves focus off a button a pointer presses, and the keys are heard
  // only while focus is in the game.
  function hearPress(pressable, press) {
    pressable.addEventListener("click", () => {
      pressable.focus()
      press()
    })
  }

  function pressKey(event) {
    const isArrow = event.key.startsWith("Arrow")
    const isStrayArrow = isArrow && !elements.board.root.contains(event.target)
    const isUnheard = isStrayArrow || !isGameKey(event)

    if (isUnheard) {
      return
    }

    // A browser scrolls the window at an arrow, and WebKit can go back a page
    // at Backspace, held or not.
    event.preventDefault()

    // A held key repeats, which would write a digit and take it out again, so
    // only an arrow is heard while it is held.
    const isRepeatedEntry = event.repeat && !isArrow

    if (!isRepeatedEntry) {
      send({kind: ViewEventKind.keyPressed, key: event.key})
    }
  }

  // The header stays over what scrolls, so a control stops below it by its
  // height, which grows with the text.
  const headerResizes = new ResizeObserver(() => {
    elements.root.style.setProperty("--sudoku-header-height", `${elements.header.root.offsetHeight}px`)
  })

  // Firefox leaves a control that takes focus where it is while part of it
  // shows, under the header too.
  function showFocused(event) {
    event.target.scrollIntoView({block: "nearest", inline: "nearest"})
  }

  function listen() {
    const {root, header, body, levels, board, cover, controls} = elements
    root.addEventListener("keydown", pressKey)
    body.addEventListener("focusin", showFocused)
    headerResizes.observe(header.root)
    hearPress(header.clockButton, turnClock)
    hearPress(cover.coverButton, goOn)
    hearPress(controls.undo, () => { send({kind: ViewEventKind.undoPicked}) })
    hearPress(controls.erase, () => { send({kind: ViewEventKind.erasePicked}) })

    for (const [level, {levelButton}] of levels.buttons) {
      hearPress(levelButton, () => { send({kind: ViewEventKind.levelPicked, level}) })
    }

    for (const [cell, {cellButton}] of board.cells.entries()) {
      hearPress(cellButton, () => { send({kind: ViewEventKind.cellPicked, cell}) })
      cellButton.addEventListener("focus", () => { followFocus(cell) })
    }

    for (const [entryMode, modeButton] of controls.modeButtons) {
      hearPress(modeButton, () => { send({kind: ViewEventKind.entryModePicked, entryMode}) })
    }

    for (const [digit, digitButton] of controls.digitButtons) {
      hearPress(digitButton, () => { send({kind: ViewEventKind.digitPicked, digit}) })
    }
  }

  function resume() {
    const reopenedDate = today()
    const storedNow = storedSettings.openSudokuDay(reopenedDate)
    send({kind: ViewEventKind.reopened, date: reopenedDate, stored: storedNow})
  }

  listen()
  container.append(elements.root)
  follow(opened)
  return {
    pause() { send({kind: ViewEventKind.paused}) },
    resume,
    // Every listener is on an element of this session, which leaves the page
    // with it.
    destroy() {
      headerResizes.disconnect()
      session.destroy()
    }
  }
}

/** The Sudoku game: its `name`, its `status` call for the text of its row, and its `start` call, which returns the session. */
export const sudoku = Object.freeze({
  name: GameName.sudoku,
  status() {
    const stored = storedSettings.readSudokuProgress()
    return rowText({stored, date: today()})
  },
  start
})

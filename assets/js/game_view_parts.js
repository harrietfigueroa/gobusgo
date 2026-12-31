// The parts the views of the games share: the header that stays at the top of
// a game's window, and what each view does with the text, the presses, and the
// focus of its elements.

import {button, element} from "./dom_element.js"

/** The class of words that are read and not seen. */
export const HIDDEN_TEXT_CLASS_NAME = "sr-only"

/** What a button that goes on with a stopped game is named. */
export const RESUME_TEXT = "Resume"
const PAUSE_TEXT = "Pause"

const SVG_NAMESPACE = "http://www.w3.org/2000/svg"
const ICON_VIEW_BOX = "0 0 16 16"
const PAUSE_ICON_PATH = "M3 1H6.5V15H3Z M9.5 1H13V15H9.5Z"
const RESUME_ICON_PATH = "M3 1L14 8L3 15Z"
const NO_CLICK_COUNT = 0
const NO_POINTER_TYPE = ""

/** Writes `text` into `target` where it holds another, so a draw of what stands touches nothing. */
export function writeText({target, text}) {
  if (target.textContent !== text) {
    target.replaceChildren(text)
  }
}

/** Writes `value` into the attribute `name` of `target` where it holds another. */
export function writeAttribute({target, name, value}) {
  const text = String(value)

  if (target.getAttribute(name) !== text) {
    target.setAttribute(name, text)
  }
}

/** Writes `value` into the style `name` of `target`, a custom property too, where it holds another. */
export function writeStyle({target, name, value}) {
  if (target.style.getPropertyValue(name) !== value) {
    target.style.setProperty(name, value)
  }
}

/** An element of `className` that groups controls under the name `label`. */
export function group({className, label}) {
  const created = element({tag: "div", className})
  created.setAttribute("role", "group")
  created.setAttribute("aria-label", label)
  return created
}

/** An SVG element, with its `attributes` by name. */
export function svgElement({tag, attributes}) {
  const created = document.createElementNS(SVG_NAMESPACE, tag)

  for (const [name, value] of Object.entries(attributes)) {
    created.setAttribute(name, value)
  }

  return created
}

function clockIcon(path) {
  const attributes = {class: "game-view-clock-icon", viewBox: ICON_VIEW_BOX, "aria-hidden": "true"}
  const icon = svgElement({tag: "svg", attributes})
  icon.append(path)
  return icon
}

/**
 * A header that stays at the top of the window: its `root`, the `heading` with
 * `title`, and the `caption` under it.
 */
export function titleHeader({title}) {
  const root = element({tag: "div", className: "game-view-header"})
  const titles = element({tag: "div", className: "game-view-titles"})
  const heading = element({tag: "h2", className: "game-view-title", text: title})
  const caption = element({tag: "p", className: "game-view-caption"})
  titles.append(heading, caption)
  root.append(titles)
  return {root, heading, caption}
}

/**
 * The header of a game named `title`: its `root`; the `caption` under the
 * title; the `clockButton`, which stops and starts the game, with its icon's
 * path; and the `reading` the button lies over, the time or the score, which
 * is no part of the button's name.
 */
export function gameHeader({title}) {
  const {root, caption} = titleHeader({title})
  const clock = element({tag: "div", className: "game-view-clock"})
  const clockButton = button({className: "game-view-clock-button"})
  const clockIconPath = svgElement({tag: "path", attributes: {}})
  clockButton.append(clockIcon(clockIconPath))
  const reading = element({tag: "span", className: "game-view-reading"})
  clock.append(clockButton, reading)
  root.append(clock)
  return {root, caption, clockButton, clockIconPath, reading}
}

/** Draws the button of `header`: hidden where nothing `isRunnable`, and otherwise to resume a game that `isStopped` or to pause it. */
export function drawClockButton({header, isRunnable, isStopped}) {
  const {clockButton, clockIconPath} = header
  clockButton.hidden = !isRunnable

  if (isStopped) {
    writeAttribute({target: clockIconPath, name: "d", value: RESUME_ICON_PATH})
    writeAttribute({target: clockButton, name: "aria-label", value: RESUME_TEXT})
  } else {
    writeAttribute({target: clockIconPath, name: "d", value: PAUSE_ICON_PATH})
    writeAttribute({target: clockButton, name: "aria-label", value: PAUSE_TEXT})
  }
}

/**
 * Scrolls `target` into view. A control that is being pressed stays where it is,
 * so that the press ends on it and is a click.
 */
export function showInView(target) {
  const isPressed = target.matches(":active")

  if (!isPressed) {
    target.scrollIntoView({block: "nearest", inline: "nearest"})
  }
}

// Firefox leaves a control that takes focus where it is while part of it
// shows, under the header too.
function showFocused({target}) {
  showInView(target)
}

/**
 * Follows whether a pointer is down anywhere on the page, until `signal`
 * aborts. Returns the call that tells it.
 */
function followPointers(signal) {
  let isButtonDown = false
  let isTouched = false

  // A press can end where the page does not hear it, as under a menu of the
  // browser, and the next move tells it.
  function readButtons(event) {
    isButtonDown = event.buttons !== 0
  }

  // A finger that scrolls has its pointer canceled and stays down.
  function readTouches(event) {
    isTouched = event.touches.length > 0
  }

  const options = {capture: true, passive: true, signal}

  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) {
    window.addEventListener(type, readButtons, options)
  }

  for (const type of ["touchstart", "touchend", "touchcancel"]) {
    window.addEventListener(type, readTouches, options)
  }

  return () => isButtonDown || isTouched
}

/**
 * Whether `header`, which was `heightBefore` high, covers part of `control` by
 * having grown. A browser that anchors its scrolling keeps the control in place
 * as the header grows over it, so where it stands now is where it stood. One
 * that does not moves the control down with the header, which then covers
 * something by growing only as its window opens.
 *
 * https://drafts.csswg.org/css-scroll-anchoring/ — checked 2026-12-29
 */
function isCoveredByGrowth({control, header, heightBefore}) {
  const isOpening = heightBefore === 0
  const isAnchored = CSS.supports("overflow-anchor", "auto")
  const canCover = isOpening || isAnchored

  if (!canCover) {
    return false
  }

  const {top, bottom} = header.getBoundingClientRect()
  const controlTop = control.getBoundingClientRect().top
  const wasBelow = controlTop >= top + heightBefore
  return wasBelow && controlTop < bottom
}

/**
 * Keeps each control of `body` that takes focus with no press below `header`,
 * which stays over what scrolls: its height, which grows with the text, goes to
 * `root` as the controls' scroll margin. A header that grows over the focused
 * control has it shown again, unless a pointer is down, and any other control
 * stays where the rider scrolled it. Returns the call that ends it.
 */
export function keepFocusedInView({root, header, body}) {
  const listening = new AbortController()
  const isPointerDown = followPointers(listening.signal)
  // A header in a closed window has no height, so one that opens grows from 0.
  let heightBefore = 0

  const headerResizes = new ResizeObserver(() => {
    const focused = document.activeElement
    const isCovered = body.contains(focused) && isCoveredByGrowth({control: focused, header, heightBefore})
    heightBefore = header.offsetHeight
    root.style.setProperty("--game-view-header-height", `${heightBefore}px`)

    const isFreeToMove = isCovered && !isPointerDown()

    if (isFreeToMove) {
      showInView(focused)
    }
  })
  headerResizes.observe(header)
  body.addEventListener("focusin", showFocused, {signal: listening.signal})

  return () => {
    headerResizes.disconnect()
    listening.abort()
  }
}

/**
 * Calls `press` at each press of `pressable`. Safari leaves focus off a button
 * a pointer presses, and a game hears its keys only while focus is in it, so
 * the press takes focus there.
 */
export function hearPress(pressable, press) {
  pressable.addEventListener("click", () => {
    pressable.focus()
    press()
  })
}

/**
 * Whether a click was made with a pointer, by its `detail`, which counts a
 * pointer's clicks from 1, and its `pointerType`, which is empty for a click no
 * pointing device made. A keyboard and a script make a click that counts none.
 * A press through Firefox's accessibility service makes one with a `detail` of
 * 1 and an empty `pointerType`. A click whose event has no `pointerType`, as an
 * older browser sends, is judged by its `detail` alone.
 *
 * https://developer.mozilla.org/en-US/docs/Web/API/UIEvent/detail — checked 2026-12-27
 * https://www.w3.org/TR/pointerevents3/#event-attributes — checked 2026-12-27
 */
export function isPointerClick({detail, pointerType}) {
  const isCounted = detail !== NO_CLICK_COUNT
  const isOfPointerType = pointerType !== NO_POINTER_TYPE
  return isCounted && isOfPointerType
}

/** Whether focus has no use on `target`, which is hidden, inert, or disabled. */
export function isOutOfReach(target) {
  const isLeftOut = target.closest("[hidden], [inert]") !== null
  return isLeftOut || target.disabled === true
}

/** Moves focus to `target`, which can have been hidden until now. */
export function focusOn(target) {
  // WebKit refuses focus to an element shown since the last layout, and
  // reading a size makes one.
  target.getBoundingClientRect()
  target.focus()
}

/** Whether a key is pressed with Ctrl, Alt, or Meta, which makes it the browser's. */
export function isShortcut(event) {
  const isWithControl = event.ctrlKey || event.metaKey
  return isWithControl || event.altKey
}

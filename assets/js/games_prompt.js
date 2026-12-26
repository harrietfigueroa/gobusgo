// The prompt that says games are available, as the hook of its element. This
// module reads the page and storage, asks the rule for the step, and applies
// it: the prompt is shown once its key is stored, its text is written into
// the live region beside it, and focus stays where it is.
//
// It judges when it mounts, when the page becomes visible, when the viewport
// crosses the `md` breakpoint, and when one of the elements it watches
// changes: the release offer, the Games tab, the panel sheet, and the
// details view. An opening of the Games tab, whatever opened it, stores the
// key and ends the prompt. LiveView leaves the prompt's `hidden` attribute
// alone, so an instance mounted after an offline start reads from it whether
// the prompt is on the screen.
//
// An error thrown in a hook's callback stops LiveView's later patches of the
// page, so an element that is missing reads as one that is not shown, and
// storage that throws shows no prompt.

import {PromptStep, promptStep} from "./games_prompt_state.js"
import {OPEN_EVENT_NAME as PANEL_OPEN_EVENT_NAME} from "./panel_sheet"
import {storedSettings} from "./stored_settings"
import {dateOf} from "./sudoku_progress.js"
import {unreachable} from "#core/assert.js"

const OPEN_BUTTON_ID = "games-prompt-open"
const DISMISS_BUTTON_ID = "games-prompt-dismiss"
const ANNOUNCEMENT = "Games now available. Play one while you wait."
const NO_ANNOUNCEMENT = ""
const GAMES_LIST_ID = "games"
const GAMES_TAB_ID = "panel-tab-games"
const RELEASE_OFFER_ID = "release-update"
const SHEET_ID = "panel-sheet"
const DETAIL_ID = "panel-detail"
const DETAIL_BACK_ID = "panel-detail-back"
const REACHABLE_TAB_SELECTOR = '#panel-sheet [role="tab"][tabindex="0"]'
// The `md` breakpoint, from which the sheet stands beside the map.
const WIDE_QUERY = "(min-width: 48rem)"
// The custom property of the document's root element that raises the map's
// notices by the prompt's height and a gap, absent while the prompt takes
// no room.
const ROOM_PROPERTY = "--games-prompt-room"
const ROOM_GAP = "0.5rem"
// The attributes that say whether a watched element is shown, open, or
// expanded.
const WATCHED_ATTRIBUTES = Object.freeze(["hidden", "aria-selected", "data-expanded"])
const watchedIds = Object.freeze([RELEASE_OFFER_ID, GAMES_TAB_ID, SHEET_ID, DETAIL_ID])

function isPageVisible() {
  return document.visibilityState === "visible"
}

function isShown(id) {
  const element = document.getElementById(id)

  if (element === null) {
    return false
  }

  return !element.hidden
}

function isSheetExpanded() {
  const sheet = document.getElementById(SHEET_ID)

  if (sheet === null) {
    return false
  }

  return sheet.dataset.expanded === "true"
}

// Below the `md` breakpoint an expanded sheet, or one that shows an item's
// details, takes the part of the screen the prompt stands on.
function isMapCovered() {
  if (window.matchMedia(WIDE_QUERY).matches) {
    return false
  }

  return isSheetExpanded() || isShown(DETAIL_ID)
}

function isGamesTabOpen() {
  const tab = document.getElementById(GAMES_TAB_ID)

  if (tab === null) {
    return false
  }

  return tab.getAttribute("aria-selected") === "true"
}

function riderDate() {
  const now = new Date()
  return dateOf(now)
}

function focusElement(element) {
  if (element !== null) {
    element.focus({preventScroll: true})
  }
}

// The control of the sheet the keyboard reaches: the back button of the
// details view, which stands in place of the tabs, or a tab.
function sheetControl() {
  if (isShown(DETAIL_ID)) {
    return document.getElementById(DETAIL_BACK_ID)
  }

  return document.querySelector(REACHABLE_TAB_SELECTOR)
}

export const GamesPrompt = {
  mounted() {
    this.announcer = document.getElementById(this.el.dataset.announcerId)
    // Another instance can mount on the same element after this one is
    // destroyed, so every listener and observer ends with its instance.
    this.listening = new AbortController()
    const {signal} = this.listening
    this.el.addEventListener("click", (event) => { this.clickCallback(event) }, {signal})
    document.addEventListener("visibilitychange", () => { this.judge() }, {signal})
    window.matchMedia(WIDE_QUERY).addEventListener("change", () => { this.judge() }, {signal})
    this.observer = new MutationObserver(() => { this.judge() })

    for (const id of watchedIds) {
      const element = document.getElementById(id)

      if (element !== null) {
        this.observer.observe(element, {attributes: true, attributeFilter: WATCHED_ATTRIBUTES})
      }
    }

    this.resizeObserver = new ResizeObserver(() => { this.writeRoom() })
    this.resizeObserver.observe(this.el)
    this.judge()
  },

  destroyed() {
    this.end()
  },

  end() {
    this.listening.abort()
    this.observer.disconnect()
    this.resizeObserver.disconnect()
    document.documentElement.style.removeProperty(ROOM_PROPERTY)
  },

  // An element that is not displayed has no height.
  writeRoom() {
    const height = this.el.offsetHeight

    if (height === 0) {
      document.documentElement.style.removeProperty(ROOM_PROPERTY)
    } else {
      document.documentElement.style.setProperty(ROOM_PROPERTY, `calc(${height}px + ${ROOM_GAP})`)
    }
  },

  // Storage is read each time, since another tab can have shown the prompt.
  judge() {
    const wasShown = storedSettings.readGamesPromptShown()
    const isOpen = isGamesTabOpen()
    const isUnstoredOpen = isOpen && !wasShown

    if (isUnstoredOpen) {
      storedSettings.storeGamesPromptShown()
    }

    const step = promptStep({
      isShowing: !this.el.hidden,
      wasShown,
      date: riderDate(),
      isPageVisible: isPageVisible(),
      isOfferShown: isShown(RELEASE_OFFER_ID),
      isMapCovered: isMapCovered(),
      isGamesTabOpen: isOpen
    })

    this.apply(step)
  },

  apply(step) {
    switch (step) {
      case PromptStep.show:
        this.show()
        break
      case PromptStep.wait:
        break
      case PromptStep.never:
        this.hide()
        this.end()
        break
      default:
        unreachable(step, "games prompt: a step of unknown kind")
    }
  },

  // The stored key is what holds the prompt to one showing in a browser, so
  // it is shown only where storage keeps the key.
  show() {
    if (!this.el.hidden) {
      return
    }

    const isStored = storedSettings.storeGamesPromptShown()

    if (isStored) {
      this.el.hidden = false
      this.announce(ANNOUNCEMENT)
    } else {
      this.end()
    }
  },

  // Focus inside the prompt moves to the sheet, so a keyboard keeps a place
  // in the page.
  hide() {
    const isFocusInside = this.el.contains(document.activeElement)
    this.el.hidden = true
    this.announce(NO_ANNOUNCEMENT)

    if (isFocusInside) {
      focusElement(sheetControl())
    }
  },

  announce(text) {
    if (this.announcer !== null) {
      this.announcer.textContent = text
    }
  },

  clickCallback(event) {
    const button = event.target.closest("button")

    if (button === null) {
      return
    }

    switch (button.id) {
      case OPEN_BUTTON_ID:
        this.openGames()
        break
      case DISMISS_BUTTON_ID:
        this.hide()
        this.end()
        break
      default:
        unreachable(button.id, "games prompt: a press of an unknown button")
    }
  },

  // The sheet moves focus to a tab it opens only from inside itself, so it
  // is moved here.
  openGames() {
    const list = document.getElementById(GAMES_LIST_ID)

    if (list !== null) {
      list.dispatchEvent(new CustomEvent(PANEL_OPEN_EVENT_NAME, {bubbles: true}))
      focusElement(document.getElementById(GAMES_TAB_ID))
    }

    this.hide()
    this.end()
  }
}

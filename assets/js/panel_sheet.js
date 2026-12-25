// The panel sheet of a map page: which tab is open and whether the sheet is
// expanded, held in the browser alone. The server renders the first tab
// open and the sheet collapsed and leaves the attributes that carry the
// state to this hook across patches. A patch can add and remove tabs, so
// the hook reads them from the page when it uses them, and the first tab
// opens when the open one is gone. The sheet's details view stands in
// place of the tabs while it shows an item, and its back button returns to
// the tab that was open.

import {
  CHANGE_EVENT_NAME as DETAIL_CHANGE_EVENT_NAME,
  closeDetail,
  DESELECT_EVENT_NAME,
  DetailKind,
  PARENT_CLEAR_EVENT_NAME,
  backTitle,
  focusDetailTitle,
  hasParentDetail,
  showParentDetail
} from "./panel_detail"
import {keyboardInset} from "./keyboard_inset"
import {FocusMove, focusMove, movedIndex, settledTabs} from "./panel_tabs"
import {revealOffset} from "./reveal_offset"
import {unreachable} from "#core/assert.js"

const SHEET_ID = "panel-sheet"
const TAB_SELECTOR = "[role=tab]"
const PANEL_SELECTOR = "[role=tabpanel]"
const TAB_OR_PANEL_SELECTOR = `${TAB_SELECTOR}, ${PANEL_SELECTOR}`
const INSET_BOTTOM_PROPERTY = "--panel-sheet-inset-bottom"
const KEYBOARD_INSET_PROPERTY = "--keyboard-inset-bottom"
const EXPAND_LABEL = "Expand the panels"
const COLLAPSE_LABEL = "Collapse the panels"
const BACK_LABEL_PREFIX = "Back to "
// A drag of the handle shorter than this is a tap, which the click toggles.
const DRAG_DISTANCE_PIXELS_MIN = 24
// While it is dragged the sheet follows the pointer up to this share of the
// viewport's height.
const DRAG_HEIGHT_FRACTION_MAX = 0.9
// The room kept between an item the map shows for the details view and the
// sheet's edge, which keeps the item and its mark clear of the sheet.
const REVEAL_MARGIN_PIXELS = 96

// An element inside a panel dispatches this bubbling DOM event to have the
// sheet open that panel's tab and expand.
export const OPEN_EVENT_NAME = "gobusgo:panel-open"

// An element inside the sheet dispatches this bubbling DOM event to have
// the sheet collapse, so the map under it can be reached.
export const COLLAPSE_EVENT_NAME = "gobusgo:panel-collapse"

export const DragOutcome = Object.freeze({expand: "expand", collapse: "collapse", none: "none"})

// What a drag of the handle from `startY` to `endY`, in pixels from the top
// of the viewport, does: a drag up expands, a drag down collapses, and a
// shorter one is a tap.
export function dragOutcome({startY, endY}) {
  const distance = startY - endY

  if (distance >= DRAG_DISTANCE_PIXELS_MIN) {
    return DragOutcome.expand
  } else if (distance <= -DRAG_DISTANCE_PIXELS_MIN) {
    return DragOutcome.collapse
  } else {
    return DragOutcome.none
  }
}

// How far a sheet at `sheetRect` covers a viewport of `viewportWidth` by
// `viewportHeight` from its bottom and from its left: a sheet across the
// whole width covers the bottom, and a narrower one covers the left side.
export function coveredInsets({sheetRect, viewportWidth, viewportHeight}) {
  const startsAtLeft = sheetRect.left <= 0
  const spansWidth = startsAtLeft && sheetRect.right >= viewportWidth

  if (spansWidth) {
    return {left: 0, bottom: Math.max(0, viewportHeight - sheetRect.top)}
  } else {
    return {left: Math.max(0, sheetRect.right), bottom: 0}
  }
}

// How far the page's sheet covers the viewport, or nothing on a page that
// has no sheet.
export function sheetInsets() {
  const element = document.getElementById(SHEET_ID)

  if (element === null) {
    return {left: 0, bottom: 0}
  }

  return coveredInsets({
    sheetRect: element.getBoundingClientRect(),
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight
  })
}

// Moves `map` so the place at `lngLat`, the item the details view shows,
// stands beside the page's sheet rather than under it.
export function revealOnMap({map, lngLat}) {
  const container = map.getContainer()
  const point = map.project(lngLat)

  const offset = revealOffset({
    point,
    viewWidth: container.clientWidth,
    viewHeight: container.clientHeight,
    insets: sheetInsets(),
    marginPixels: REVEAL_MARGIN_PIXELS
  })

  const isMoved = offset.x !== 0 || offset.y !== 0

  if (isMoved) {
    map.panBy([offset.x, offset.y])
  }
}

// Whether `value` is neither null nor undefined, as `window.visualViewport`
// is in a browser without a visual viewport.
function isPresent(value) {
  if (value === null) {
    return false
  }

  return value !== undefined
}

function tabReading(tab) {
  return {isSelected: tab.getAttribute("aria-selected") === "true", isReachable: tab.tabIndex === 0}
}

// Which of `tabs`, the sheet's tab elements, stands open and which one the
// Tab key reaches.
function settledTabsOf(tabs) {
  const readings = Array.from(tabs, tabReading)
  return settledTabs(readings)
}

// Whether no element has focus: the document's body stands for none.
function isFocusLost() {
  const focused = document.activeElement
  return focused === null || focused === document.body
}

// Whether `element` has been removed or hidden, which leaves focus that was
// on it on the document's body.
function isGone(element) {
  if (!element.isConnected) {
    return true
  }

  return element.closest("[hidden]") !== null
}

export const PanelSheet = {
  mounted() {
    this.handle = this.el.querySelector("#panel-sheet-handle")
    this.drag = null
    this.dragged = false
    // The element of the sheet that had focus when a patch began, and the
    // tab or panel that held it, each null for none.
    this.focused = null
    this.focusHolder = null
    // Another instance of the hook can mount on the same elements after this
    // one is destroyed, so every listener ends with its instance.
    this.listening = new AbortController()
    const {signal} = this.listening

    this.handle.addEventListener("click", () => { this.toggleCallback() }, {signal})
    this.handle.addEventListener("pointerdown", (event) => { this.dragStart(event) }, {signal})
    this.handle.addEventListener("pointermove", (event) => { this.dragMove(event) }, {signal})
    this.handle.addEventListener("pointerup", (event) => { this.dragEnd(event) }, {signal})
    this.handle.addEventListener("pointercancel", () => { this.dragCancel() }, {signal})

    this.el.addEventListener("click", (event) => { this.clickCallback(event) }, {signal})
    this.el.addEventListener("keydown", (event) => { this.keydownCallback(event) }, {signal})
    this.el.addEventListener(OPEN_EVENT_NAME, (event) => { this.openPanelOf(event.target) }, {signal})
    this.el.addEventListener(COLLAPSE_EVENT_NAME, () => { this.collapseCallback() }, {signal})

    this.detail = this.el.querySelector("#panel-detail")
    // The element that had focus when the view last opened from hidden,
    // which a deselecting tap on the map gives focus back to, or null.
    this.focusOrigin = null

    if (this.detail !== null) {
      this.back = this.detail.querySelector("#panel-detail-back")
      this.back.addEventListener("click", () => { this.backCallback() }, {signal})
      window.addEventListener(DETAIL_CHANGE_EVENT_NAME, (event) => { this.followDetail(event.detail.shown) }, {signal})
      window.addEventListener(DESELECT_EVENT_NAME, () => { this.deselectCallback() }, {signal})
      window.addEventListener(PARENT_CLEAR_EVENT_NAME, () => { this.writeBackLabel() }, {signal})
    }

    this.resizeObserver = new ResizeObserver(() => { this.writeInset() })
    this.resizeObserver.observe(this.el)
    window.addEventListener("resize", () => { this.writeInset() }, {signal})

    // The visual viewport is absent from an old browser, which keeps the
    // sheet where it is.
    this.visualViewport = window.visualViewport
    this.hasVisualViewport = isPresent(this.visualViewport)

    if (this.hasVisualViewport) {
      this.visualViewport.addEventListener("resize", () => { this.writeKeyboardInset() }, {signal})
      this.visualViewport.addEventListener("scroll", () => { this.writeKeyboardInset() }, {signal})
    }

    this.settleTabs()
    this.writeKeyboardInset()
    this.writeInset()
  },

  beforeUpdate() {
    const focused = document.activeElement
    const isFocusInSheet = focused !== null && this.el.contains(focused)

    if (isFocusInSheet) {
      this.focused = focused
      this.focusHolder = focused.closest(TAB_OR_PANEL_SELECTOR)
    } else {
      this.focused = null
      this.focusHolder = null
    }
  },

  // Focus that a patch took goes back to the element that had it, or, with
  // its tab or panel removed, to the tab the keyboard reaches, so a
  // keyboard keeps its place.
  updated() {
    this.settleTabs()
    const {focused, focusHolder} = this
    this.focused = null
    this.focusHolder = null

    if (focused === null) {
      return
    }

    const isPanelRemoved = focusHolder !== null && !focusHolder.isConnected
    const move = focusMove({isLost: isFocusLost(), isShown: !isGone(focused), isPanelRemoved})

    switch (move) {
      case FocusMove.none:
        break
      case FocusMove.back:
        focused.focus({preventScroll: true})
        break
      case FocusMove.tab:
        this.reachableTab().focus()
        break
      default:
        unreachable(move, "panel sheet: a focus move of unknown kind")
    }
  },

  // The tab the Tab key reaches.
  reachableTab() {
    const tabs = this.tabs()
    const {reachableIndex} = settledTabsOf(tabs)
    return tabs[reachableIndex]
  },

  // The sheet's tabs, in the order they stand on the page now.
  tabs() {
    return Array.from(this.el.querySelectorAll(TAB_SELECTOR))
  },

  // The index of the tab `element` is or stands in, or -1 for any other.
  tabIndexOf(element) {
    const tab = element.closest(TAB_SELECTOR)
    return this.tabs().indexOf(tab)
  },

  clickCallback(event) {
    const index = this.tabIndexOf(event.target)

    if (index >= 0) {
      this.open(index)
    }
  },

  keydownCallback(event) {
    const index = this.tabIndexOf(event.target)

    if (index >= 0) {
      this.moveFocus({key: event.key, index, event})
    }

    if (event.key === "Escape") {
      this.collapseCallback()
    }
  },

  // Leaves one tab open with its panel shown, and one the keyboard reaches,
  // whatever tabs a patch added or removed. The sheet stays as expanded as
  // it was, and an item the details view shows stays shown, its back button
  // named for the tab that is open now.
  settleTabs() {
    const settled = settledTabsOf(this.tabs())
    this.writeTabs(settled)
    const isDetailShown = this.detail !== null && !this.detail.hidden

    if (isDetailShown) {
      this.writeBackLabel()
    }
  },

  // Writes the tab at `openIndex` open, with its panel shown and the others
  // hidden, and the one at `reachableIndex` as the one the Tab key reaches.
  writeTabs({openIndex, reachableIndex}) {
    for (const [index, tab] of this.tabs().entries()) {
      const isOpen = index === openIndex
      tab.setAttribute("aria-selected", String(isOpen))
      document.getElementById(tab.getAttribute("aria-controls")).hidden = isOpen === false

      if (index === reachableIndex) {
        tab.tabIndex = 0
      } else {
        tab.tabIndex = -1
      }
    }
  },

  // Opens the panel of the tab at `openIndex`, closes the others, and
  // expands the sheet. The open tab is the one a keyboard reaches. A tab
  // opened from the details view, as an alert line in it opens Alerts,
  // closes the view. A control that opened the tab from a panel it hides,
  // or from the view it empties, hands focus to the opened tab, so a
  // keyboard keeps its place.
  open(openIndex) {
    const focused = document.activeElement
    const wasFocusInSheet = focused !== null && this.el.contains(focused)
    closeDetail()
    this.writeTabs({openIndex, reachableIndex: openIndex})
    this.setExpanded(true)

    const isFocusDropped = wasFocusInSheet && isGone(focused)

    if (isFocusDropped) {
      this.tabs()[openIndex].focus()
    }
  },

  // Opens the tab of the panel that holds `element`.
  openPanelOf(element) {
    const panel = element.closest(PANEL_SELECTOR)

    if (panel === null) {
      return
    }

    const index = this.tabs().findIndex((tab) => tab.getAttribute("aria-controls") === panel.id)

    if (index >= 0) {
      this.open(index)
    }
  },

  // Shows the details view for an item, its back button named for what it
  // returns to, or hides it for none. Focus that is outside the view, on
  // the map, in the list of what is in view, or in a panel the view stands
  // in place of, moves to the back button, and the element that had it when
  // the view opened is kept for a deselecting tap to give it back to.
  followDetail(shown) {
    if (shown.kind === DetailKind.none) {
      this.detail.hidden = true
      return
    }

    const focused = document.activeElement

    if (this.detail.hidden) {
      this.focusOrigin = focused
    }

    this.writeBackLabel()
    this.detail.hidden = false
    this.setExpanded(true)

    const isFocusInDetail = focused !== null && this.detail.contains(focused)

    if (!isFocusInDetail) {
      this.back.focus({preventScroll: true})
    }
  },

  // A tap on the empty map closes the view, which returns to the open tab,
  // and gives focus back to the element that had it when the view opened,
  // where that element is still in the page and shown.
  deselectCallback() {
    const origin = this.focusOrigin
    this.focusOrigin = null
    closeDetail()

    const isOriginShown = origin !== null && !isGone(origin)

    if (isOriginShown) {
      origin.focus({preventScroll: true})
    }
  },

  // The open tab, read by the rule of `settledTabs`, so there is one even
  // between a patch that removes it and this hook's `updated`.
  openTab() {
    const tabs = this.tabs()
    const {openIndex} = settledTabsOf(tabs)
    return tabs[openIndex]
  },

  // Names the back button for what it returns to: the parent's title for
  // an item with a parent, and the open tab's name for any other.
  writeBackLabel() {
    const tabTitle = this.openTab().querySelector("[data-tab-label]").textContent
    this.back.setAttribute("aria-label", BACK_LABEL_PREFIX + backTitle(tabTitle))
  },

  // An item with a parent returns to that parent, and focus moves to its
  // title, which a screen reader reads, wherever focus was, since Safari
  // leaves a clicked back button unfocused.
  // https://developer.mozilla.org/en-US/docs/Web/HTML/Element/button#clicking_and_focus — checked 2026-11-24
  // Any other item closes the view: the tab it returns to is still the open
  // one, so closing the view shows it, and focus that was in the view moves
  // to that tab.
  backCallback() {
    if (hasParentDetail()) {
      showParentDetail()
      focusDetailTitle()
      return
    }

    const hasFocusInDetail = this.detail.contains(document.activeElement)
    this.focusOrigin = null
    closeDetail()

    if (hasFocusInDetail) {
      this.openTab().focus()
    }
  },

  // The arrow keys, Home, and End move focus among the tabs from the one at
  // `index`; Enter and Space then open the focused one, as a click does.
  moveFocus({key, index, event}) {
    const tabs = this.tabs()
    const target = movedIndex({key, index, count: tabs.length})

    if (target !== index) {
      event.preventDefault()
      tabs[index].tabIndex = -1
      tabs[target].tabIndex = 0
      tabs[target].focus()
    }
  },

  // A collapsed sheet hides its panels on a phone, so focus inside them
  // moves to the handle that brings them back, and so does focus in the
  // details view, which keeps only its back button and title.
  collapseCallback() {
    const body = this.el.querySelector("#panel-sheet-body")
    const focused = document.activeElement
    const isInDetail = this.detail !== null && this.detail.contains(focused)
    const hasFocusInBody = body.contains(focused) || isInDetail
    this.setExpanded(false)

    if (hasFocusInBody) {
      this.handle.focus()
    }
  },

  setExpanded(expanded) {
    this.el.dataset.expanded = String(expanded)
    this.handle.setAttribute("aria-expanded", String(expanded))

    if (expanded) {
      this.handle.setAttribute("aria-label", COLLAPSE_LABEL)
    } else {
      this.handle.setAttribute("aria-label", EXPAND_LABEL)
    }

    this.writeInset()
  },

  // A click that ends a drag has done its work in the drag.
  toggleCallback() {
    if (this.dragged) {
      this.dragged = false
    } else {
      this.setExpanded(this.el.dataset.expanded !== "true")
    }
  },

  dragStart(event) {
    this.handle.setPointerCapture(event.pointerId)
    this.dragged = false
    this.drag = {startY: event.clientY, startHeight: this.el.getBoundingClientRect().height}
  },

  // The sheet follows the pointer, with its panels shown, so the rider
  // sees what the drag opens.
  dragMove(event) {
    if (this.drag === null) {
      return
    }

    const heightMax = window.innerHeight * DRAG_HEIGHT_FRACTION_MAX
    const height = this.drag.startHeight + this.drag.startY - event.clientY
    const boundedHeight = Math.min(Math.max(height, 0), heightMax)
    this.el.dataset.dragging = "true"
    this.el.style.height = `${Math.round(boundedHeight)}px`
  },

  dragEnd(event) {
    if (this.drag === null) {
      return
    }

    const outcome = dragOutcome({startY: this.drag.startY, endY: event.clientY})
    this.dragCancel()

    if (outcome !== DragOutcome.none) {
      this.dragged = true
      this.setExpanded(outcome === DragOutcome.expand)
    }
  },

  dragCancel() {
    this.drag = null
    this.el.removeAttribute("data-dragging")
    this.el.style.height = ""
  },

  // The bottom the sheet covers, which the map's attribution and notices
  // stand above.
  writeInset() {
    const {bottom} = sheetInsets()
    document.documentElement.style.setProperty(INSET_BOTTOM_PROPERTY, `${Math.round(bottom)}px`)
  },

  // The height the on-screen keyboard covers, which a narrow viewport's
  // sheet stands above, so the field in it stays visible. The sheet's
  // position changes with the property, which no resize of the sheet
  // reports, so the inset is written again after it.
  writeKeyboardInset() {
    if (!this.hasVisualViewport) {
      return
    }

    const inset = keyboardInset({layoutHeight: window.innerHeight, visual: this.visualViewport})
    document.documentElement.style.setProperty(KEYBOARD_INSET_PROPERTY, `${inset}px`)
    this.writeInset()
  },

  destroyed() {
    this.resizeObserver.disconnect()
    this.listening.abort()
    document.documentElement.style.removeProperty(KEYBOARD_INSET_PROPERTY)
    document.documentElement.style.removeProperty(INSET_BOTTOM_PROPERTY)
  }
}

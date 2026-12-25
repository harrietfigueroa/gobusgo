// Checks which tab of the panel sheet stands open and which one the Tab key
// reaches after a patch, where focus goes after one, and which tab a key
// moves focus to, against cases written out by hand as the tabs and the
// focus a page holds after each patch. Run it with
// `node test/scripts/panel_tabs_check.mjs`; it exits non-zero on the first
// case that differs.

import {deepStrictEqual, throws} from "node:assert/strict"
import {AssertionError} from "../../assets/js/core/assert.js"
import {FocusMove, focusMove, movedIndex, settledTabs} from "../../assets/js/panel_tabs.js"

const open = {isSelected: true, isReachable: true}
const closed = {isSelected: false, isReachable: false}
const openLeft = {isSelected: true, isReachable: false}
const closedFocused = {isSelected: false, isReachable: true}

function settleNoTab() {
  settledTabs([])
}

function movePastLastTab() {
  movedIndex({key: "Home", index: 2, count: 2})
}

function moveBeforeFirstTab() {
  movedIndex({key: "Home", index: -1, count: 2})
}

const settledCases = [
  {name: "the first tab open, as the server renders it", tabs: [open, closed, closed], openIndex: 0, reachableIndex: 0},
  {name: "a tab the rider opened stays open", tabs: [closed, closed, open], openIndex: 2, reachableIndex: 2},
  {name: "a closed tab added before the open one", tabs: [closed, closed, closed, open], openIndex: 3, reachableIndex: 3},
  {name: "the open tab removed opens the first", tabs: [closed, closed], openIndex: 0, reachableIndex: 0},
  {name: "a first tab added open leaves the rider's open", tabs: [open, closed, open], openIndex: 2, reachableIndex: 2},
  {name: "a first tab added open as the open tab is removed", tabs: [open, closed], openIndex: 0, reachableIndex: 0},
  {name: "a tab the arrow keys focused stays the reachable one", tabs: [openLeft, closed, closedFocused], openIndex: 0, reachableIndex: 2},
  {name: "the focused tab removed leaves the open one reachable", tabs: [closed, openLeft, closed], openIndex: 1, reachableIndex: 1},
  {name: "the open tab removed while another has focus", tabs: [closed, closedFocused], openIndex: 0, reachableIndex: 1},
  {name: "a page of one tab whose open tab was removed", tabs: [closed], openIndex: 0, reachableIndex: 0}
]

for (const {name, tabs, openIndex, reachableIndex} of settledCases) {
  deepStrictEqual(settledTabs(tabs), {openIndex, reachableIndex}, name)
}

throws(settleNoTab, AssertionError, "a sheet with no tab is refused")

const focusCases = [
  {name: "focus the patch left alone stays", isLost: false, isShown: true, isPanelRemoved: false, move: FocusMove.none},
  {name: "focus on an element the patch moved goes back to it", isLost: true, isShown: true, isPanelRemoved: false, move: FocusMove.back},
  {name: "focus in a removed panel goes to a tab", isLost: true, isShown: false, isPanelRemoved: true, move: FocusMove.tab},
  {name: "focus on an element removed from a panel that stays is left", isLost: true, isShown: false, isPanelRemoved: false, move: FocusMove.none},
  {name: "focus that went elsewhere as its panel was removed stays there", isLost: false, isShown: false, isPanelRemoved: true, move: FocusMove.none}
]

for (const {name, isLost, isShown, isPanelRemoved, move} of focusCases) {
  deepStrictEqual(focusMove({isLost, isShown, isPanelRemoved}), move, name)
}

const keyCases = [
  {name: "the right arrow moves to the next tab", key: "ArrowRight", index: 1, count: 6, moved: 2},
  {name: "the right arrow wraps from the last tab", key: "ArrowRight", index: 5, count: 6, moved: 0},
  {name: "the left arrow moves to the tab before", key: "ArrowLeft", index: 1, count: 6, moved: 0},
  {name: "the left arrow wraps from the first tab", key: "ArrowLeft", index: 0, count: 6, moved: 5},
  {name: "Home moves to the first tab", key: "Home", index: 3, count: 6, moved: 0},
  {name: "End moves to the last tab", key: "End", index: 3, count: 6, moved: 5},
  {name: "Enter moves nothing", key: "Enter", index: 3, count: 6, moved: 3},
  {name: "an arrow moves nothing among one tab", key: "ArrowRight", index: 0, count: 1, moved: 0}
]

for (const {name, key, index, count, moved} of keyCases) {
  deepStrictEqual(movedIndex({key, index, count}), moved, name)
}

throws(movePastLastTab, AssertionError, "an index past the last tab is refused")
throws(moveBeforeFirstTab, AssertionError, "an index before the first tab is refused")

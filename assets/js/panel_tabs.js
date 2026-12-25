// The rules of the panel sheet's tabs. Everything here is pure: the tabs
// are given as values, in the order they stand on the page, so which one is
// open and which one a key reaches is a function of them alone.

import {assertCondition} from "#core/assert.js"

function isSelectedReading(tab) {
  return tab.isSelected
}

function isReachableReading(tab) {
  return tab.isReachable
}

/**
 * Which tab stands open and which one the Tab key reaches, of `tabs`, a list
 * of at least one `{isSelected, isReachable}` as the page holds them after a
 * patch.
 *
 * The last selected tab is the open one: a tab added at the front arrives
 * selected, as the first tab of a new page does, and stands before the one
 * the rider has open. With no tab selected, the open one was removed and
 * the first opens. The reachable tab is read the same way, and is the open
 * one where none is reachable.
 */
export function settledTabs(tabs) {
  assertCondition(tabs.length > 0, "a sheet has at least one tab")
  const selected = Array.from(tabs, isSelectedReading)
  const reachable = Array.from(tabs, isReachableReading)
  const openIndex = Math.max(selected.lastIndexOf(true), 0)
  const reachableIndex = reachable.lastIndexOf(true)

  if (reachableIndex >= 0) {
    return {openIndex, reachableIndex}
  } else {
    return {openIndex, reachableIndex: openIndex}
  }
}

/**
 * The index of the tab `key` moves focus to from `index` among `count`
 * tabs, or `index` itself for a key that moves nothing.
 */
export function movedIndex({key, index, count}) {
  assertCondition(index >= 0, `a tab's index is not negative: ${index}`)
  assertCondition(index < count, `a tab's index is under the count: ${index} of ${count}`)

  switch (key) {
    case "ArrowLeft":
      return (index - 1 + count) % count
    case "ArrowRight":
      return (index + 1) % count
    case "Home":
      return 0
    case "End":
      return count - 1
    default:
      return index
  }
}

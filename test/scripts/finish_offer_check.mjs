// Checks what the end of a game offers of the high scores, over stand-ins for the
// high scores of the page and for its clock: what is drawn for a game that is over,
// for one in play, and for a server that knows no high scores, a change that comes
// while the end screen is there, and which list a press opens, with the time after
// each change in which none is heard. Run it with
// `node test/scripts/finish_offer_check.mjs`; it exits non-zero on the first case
// that differs.

import {deepStrictEqual, strictEqual} from "node:assert/strict"
import {createFinishOffer} from "../../assets/js/finish_offer.js"
import {HighScoreList} from "../../assets/js/games_messages.js"
import {PRESS_GUARD_MS} from "../../assets/js/high_scores_state.js"
import {HEADING_TEXT, NO_TEXT, TOP_TEN_TEXT} from "../../assets/js/high_scores_text.js"

const {sudokuEasy, sudokuMedium} = HighScoreList
const EASY = Object.freeze({list: sudokuEasy, finishId: "2026-12-25 easy"})
const MEDIUM = Object.freeze({list: sudokuMedium, finishId: "2026-12-25 medium"})
const LAST_INDEX = -1
const SECOND_COUNT = 2
const THIRD_COUNT = 3
const NOTHING = Object.freeze({buttonText: NO_TEXT, isTopTen: false, noteText: NO_TEXT})
const PLAIN = Object.freeze({buttonText: HEADING_TEXT, isTopTen: false, noteText: NO_TEXT})
const TOP_TEN = Object.freeze({buttonText: TOP_TEN_TEXT, isTopTen: true, noteText: NO_TEXT})
const KEPT = Object.freeze({buttonText: HEADING_TEXT, isTopTen: false, noteText: "Your score is kept."})

// The offer of one game, with `shown` what the high scores say of any finish.
function offerOf(shown = PLAIN) {
  const asked = []
  const drawn = []
  const opened = []
  const watchers = new Set()
  const page = {
    shown,
    nowMs: 0,
    asked,
    drawn,
    opened,
    watchers,
    last: () => drawn.at(LAST_INDEX),
    pass(ms) { page.nowMs += ms },
    // The high scores change to `next`, as a read list or another window makes them.
    change(next) {
      page.shown = next

      for (const watcher of watchers) {
        watcher()
      }
    }
  }
  const highScores = {
    finishShown(finishKey) {
      asked.push(finishKey)
      return page.shown
    },
    watch(watcher) {
      watchers.add(watcher)
      return () => { watchers.delete(watcher) }
    }
  }
  page.offer = createFinishOffer({
    highScores,
    open(detail) { opened.push(detail) },
    now: () => page.nowMs,
    draw(next) { drawn.push(next) }
  })
  return page
}

function pressAfter({page, ms}) {
  page.pass(ms)
  page.offer.press()
}

{
  const page = offerOf()
  page.offer.show({})
  deepStrictEqual(page.last(), NOTHING, "a game in play offers nothing")
  page.change(TOP_TEN)
  deepStrictEqual(page.last(), NOTHING, "whatever the high scores come to")
  deepStrictEqual(page.asked, [], "and asks nothing of them")
}

{
  const page = offerOf()
  page.offer.show({finishKey: EASY})
  deepStrictEqual(page.last(), PLAIN, "a game that is over offers the high scores")
  deepStrictEqual(page.asked, [EASY], "by its own finish")
  page.change(TOP_TEN)
  deepStrictEqual(page.last(), TOP_TEN, "a change is drawn with no drawing of the game")
  page.change(KEPT)
  deepStrictEqual(page.last(), KEPT, "and the line about a score that is kept")
  page.offer.show({})
  deepStrictEqual(page.last(), NOTHING, "the game after it offers nothing")
  pressAfter({page, ms: PRESS_GUARD_MS})
  deepStrictEqual(page.opened, [], "and has no press to hear")
}

{
  const page = offerOf()
  page.offer.show({finishKey: EASY})
  pressAfter({page, ms: PRESS_GUARD_MS - 1})
  deepStrictEqual(page.opened, [], "the second click of the move that ended the game is not heard")
  pressAfter({page, ms: 1})
  deepStrictEqual(page.opened, [{list: sudokuEasy, isFromGame: true}], "a press opens the list of the game, with the way back")
}

// A press is for what the button read as the rider aimed at it.
for (const {name, change} of [
  {name: "other words", change(page) { page.change(TOP_TEN) }},
  {name: "another finished game", change(page) { page.offer.show({finishKey: MEDIUM}) }},
  {name: "a button that comes back", change(page) {
    page.change(NOTHING)
    page.change(PLAIN)
  }}
]) {
  const page = offerOf()
  page.offer.show({finishKey: EASY})
  page.nowMs += PRESS_GUARD_MS
  change(page)
  pressAfter({page, ms: PRESS_GUARD_MS - 1})
  deepStrictEqual(page.opened, [], `${name}: a press at once is not heard`)
  pressAfter({page, ms: 1})
  strictEqual(page.opened.length, 1, `${name}: one after it is`)
}

{
  const page = offerOf()
  page.offer.show({finishKey: EASY})
  pressAfter({page, ms: PRESS_GUARD_MS})
  page.offer.show({finishKey: {...EASY}})
  page.change({...PLAIN})
  page.offer.press()
  strictEqual(page.opened.length, SECOND_COUNT, "a drawing that changes nothing keeps no press out")
  page.change(KEPT)
  page.offer.press()
  strictEqual(page.opened.length, THIRD_COUNT, "nor does the line alone")
}

{
  const page = offerOf(NOTHING)
  page.offer.show({finishKey: EASY})
  deepStrictEqual(page.last(), NOTHING, "a server that knows no high scores has none offered")
  pressAfter({page, ms: PRESS_GUARD_MS})
  deepStrictEqual(page.opened, [], "by no press either")
}

// A finger that stays down over a change lifts from other words than it came for.
{
  const page = offerOf()
  page.offer.show({finishKey: EASY})
  page.pass(PRESS_GUARD_MS)
  page.offer.hold()
  page.change(TOP_TEN)
  pressAfter({page, ms: PRESS_GUARD_MS})
  deepStrictEqual(page.opened, [], "a press begun before a change is not heard, however long it is held")
  page.offer.press()
  strictEqual(page.opened.length, 1, "and the next one is")
  page.offer.hold()
  page.offer.press()
  strictEqual(page.opened.length, SECOND_COUNT, "as is one held over no change")
}

{
  const page = offerOf()
  page.offer.show({finishKey: EASY})
  page.offer.end()
  strictEqual(page.watchers.size, 0, "a session that ends watches no more")
}

console.log("finish offer: all cases pass")

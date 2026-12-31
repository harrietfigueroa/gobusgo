// The second button of a finished game, which leads to the high scores, and the line
// about a score that waits for a connection. What both say can change for as long as
// the game stands finished: as the lists are read, as the connection comes and goes,
// and as another window settles the score.
//
// A press counts only for what the button read as the rider aimed at it. One that
// comes too soon after a change, or whose finger came down before it, is not heard.

import {button, element} from "./dom_element.js"
import {hearPress, writeText} from "./game_view_parts.js"
import {highScores, openHighScores} from "./high_scores_session.js"
import {NO_FINISH_SHOWN, PRESS_GUARD_MS} from "./high_scores_state.js"
import {NO_TEXT, TOP_TEN_TEXT, waitingText} from "./high_scores_text.js"

// The longest line about a score.
const NOTE_ROOM_TEXT = waitingText({isOffline: false, hasInitials: false, isStored: false})

const NO_GAME = Object.freeze({})

/**
 * What a finished game offers, over `scores`, the high scores of the page. `now`
 * reads the page's clock, `draw` takes what `finishShownOf` gives at each change of
 * the game or of the high scores, and `open` takes what `openHighScores` does.
 */
export function createFinishOffer({highScores: scores, open, now, draw}) {
  let {finishKey} = NO_GAME
  // What the button reads and the finish it is for, as one text.
  let aim = NO_TEXT
  let heldAim = NO_TEXT
  let aimedAtMs = now()

  function follow() {
    const aimBefore = aim
    let shown = NO_FINISH_SHOWN

    if (finishKey !== undefined) {
      shown = scores.finishShown(finishKey)
    }

    aim = NO_TEXT

    if (shown.buttonText !== NO_TEXT) {
      aim = `${shown.buttonText} ${finishKey.finishId}`
    }

    if (aim !== aimBefore) {
      aimedAtMs = now()
    }

    draw(shown)
  }

  const end = scores.watch(follow)

  return Object.freeze({
    /** Draws what `game` offers, a state of its session: nothing where it has no `finishKey`, or where the screen has no game. */
    show(game = NO_GAME) {
      ({finishKey} = game)
      follow()
    },

    /** Notes that a finger or a key came down on the button. */
    hold() {
      heldAim = aim
    },

    /** Opens the list of the game, where the button still reads what it did. A press that no `hold` came before, as a screen reader's, has the time alone to tell. */
    press() {
      const isHoldOver = heldAim !== NO_TEXT && heldAim !== aim
      const isTooSoon = now() - aimedAtMs < PRESS_GUARD_MS
      const isMissed = isHoldOver || isTooSoon
      const isUnheard = isMissed || aim === NO_TEXT
      heldAim = NO_TEXT

      if (isUnheard) {
        return
      }

      open({list: finishKey.list, isFromGame: true})
    },

    /** Draws no more. */
    end
  })
}

function pageNow() {
  return performance.now()
}

/**
 * The offer of the game `name` on the page: its `button`, its `note`, and the calls
 * `show` and `end` of `createFinishOffer`. `takeFocus` is called where the button
 * goes while it has focus, as one does whose server knows no high scores any more.
 */
export function finishOffer({name, takeFocus}) {
  const offerButton = button({className: "finish-offer"})
  const words = element({tag: "span", className: "finish-offer-text"})
  offerButton.dataset.room = TOP_TEN_TEXT
  offerButton.append(words)
  const note = element({tag: "p", className: "finish-offer-note"})
  const line = element({tag: "span", className: "finish-offer-text"})
  note.dataset.room = NOTE_ROOM_TEXT
  note.append(line)
  note.id = `finish-offer-note-${name}`
  offerButton.setAttribute("aria-describedby", note.id)

  function draw({buttonText, isTopTen, noteText}) {
    const hadFocus = document.activeElement === offerButton
    offerButton.hidden = buttonText === NO_TEXT
    offerButton.toggleAttribute("data-top-ten", isTopTen)
    note.hidden = offerButton.hidden
    writeText({target: words, text: buttonText})
    writeText({target: line, text: noteText})
    const isFocusLost = hadFocus && offerButton.hidden

    if (isFocusLost) {
      takeFocus()
    }
  }

  const {show, hold, press, end} = createFinishOffer({highScores, open: openHighScores, now: pageNow, draw})
  show()
  offerButton.addEventListener("pointerdown", hold)
  offerButton.addEventListener("keydown", hold)
  hearPress(offerButton, press)
  return {button: offerButton, note, show, end}
}

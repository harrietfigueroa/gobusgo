// The rule of the prompt that says games are available, which a rider sees
// once in each browser, through LAST_DATE by the rider's own calendar.
// Everything here is pure: what the page and storage hold is given as
// values, so whether the prompt is shown is a function of them alone.

import {assertCondition} from "#core/assert.js"

/**
 * What the page does with the prompt: shows it, or leaves it on the screen;
 * waits and judges again; or hides it for good.
 */
export const PromptStep = Object.freeze({show: "show", wait: "wait", never: "never"})

const LAST_DATE = "2027-01-04"
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/**
 * The step for one reading of the page: `isShowing`, the prompt is on the
 * screen; `wasShown`, storage says that this browser has shown it or opened
 * the Games tab; `date`, the rider's date as `YYYY-MM-DD`; `isPageVisible`;
 * `isOfferShown`, the offer to reload into a new release is on the screen;
 * `isMapCovered`, the panel sheet is over the part of the map the prompt
 * stands on; and `isGamesTabOpen`.
 *
 * A prompt on the screen stays there whatever comes over it, until the
 * Games tab opens or its last date has passed.
 */
export function promptStep({isShowing, wasShown, date, isPageVisible, isOfferShown, isMapCovered, isGamesTabOpen}) {
  assertCondition(DATE_PATTERN.test(date), `games prompt: a date is YYYY-MM-DD: ${date}`)
  // Dates of this form sort as text in the order of the calendar.
  const isPastLastDate = date > LAST_DATE
  const isOver = isPastLastDate || isGamesTabOpen

  if (isOver) {
    return PromptStep.never
  }

  if (isShowing) {
    return PromptStep.show
  }

  if (wasShown) {
    return PromptStep.never
  }

  const isUnderAnother = isOfferShown || isMapCovered
  const isInSight = isPageVisible && !isUnderAnother

  if (isInSight) {
    return PromptStep.show
  }

  return PromptStep.wait
}

// Checks when the prompt that says games are available is shown, waits, or
// never comes, against cases written out by hand, each a page with nothing
// in the way and one fact changed. Run it with
// `node test/scripts/games_prompt_state_check.mjs`; it exits non-zero on
// the first case that differs.

import {strictEqual, throws} from "node:assert/strict"
import {AssertionError} from "../../assets/js/core/assert.js"
import {PromptStep, promptStep} from "../../assets/js/games_prompt_state.js"

// A first use on a day within the prompt's time, with the map in sight.
const firstUse = Object.freeze({
  isShowing: false,
  wasShown: false,
  date: "2026-12-28",
  isPageVisible: true,
  isOfferShown: false,
  isMapCovered: false,
  isGamesTabOpen: false
})

// The prompt on the screen: its key was stored before it appeared.
const showing = Object.freeze({...firstUse, isShowing: true, wasShown: true})

const cases = [
  {name: "a first use", reading: firstUse, step: PromptStep.show},
  {name: "a second use", reading: {...firstUse, wasShown: true}, step: PromptStep.never},
  {name: "a first use on the last day", reading: {...firstUse, date: "2027-01-04"}, step: PromptStep.show},
  {name: "a first use the day after the last", reading: {...firstUse, date: "2027-01-05"}, step: PromptStep.never},
  {name: "a first use in a later year", reading: {...firstUse, date: "2028-01-01"}, step: PromptStep.never},
  {name: "a date before the release", reading: {...firstUse, date: "2026-11-30"}, step: PromptStep.show},
  {name: "a hidden page", reading: {...firstUse, isPageVisible: false}, step: PromptStep.wait},
  {name: "the release offer shown", reading: {...firstUse, isOfferShown: true}, step: PromptStep.wait},
  {name: "the sheet over the map", reading: {...firstUse, isMapCovered: true}, step: PromptStep.wait},
  {name: "the Games tab opened first", reading: {...firstUse, isGamesTabOpen: true}, step: PromptStep.never},
  {name: "a hidden page past the last day", reading: {...firstUse, isPageVisible: false, date: "2027-01-05"}, step: PromptStep.never},
  {name: "a second use under the release offer", reading: {...firstUse, wasShown: true, isOfferShown: true}, step: PromptStep.never},
  {name: "the prompt on the screen", reading: showing, step: PromptStep.show},
  {name: "the prompt on the screen of a hidden page", reading: {...showing, isPageVisible: false}, step: PromptStep.show},
  {name: "the release offer comes after the prompt", reading: {...showing, isOfferShown: true}, step: PromptStep.show},
  {name: "the sheet expands under the prompt", reading: {...showing, isMapCovered: true}, step: PromptStep.show},
  {name: "the prompt on the screen on the last day", reading: {...showing, date: "2027-01-04"}, step: PromptStep.show},
  {name: "the prompt on the screen past the last day", reading: {...showing, date: "2027-01-05"}, step: PromptStep.never},
  {name: "the Games tab opened under the prompt", reading: {...showing, isGamesTabOpen: true}, step: PromptStep.never}
]

for (const {name, reading, step} of cases) {
  strictEqual(promptStep(reading), step, name)
}

function stepOfNoDate() {
  promptStep({...firstUse, date: "January 4"})
}

throws(stepOfNoDate, AssertionError, "a date in another form is refused")

// Settles a search of the Trip tab that throws: the throw is logged, and the
// tab shows a failure in place of the wait. A search is long and allocates a
// lot, so what it throws is any class: the engine's assertion, a
// `WebAssembly.RuntimeError`, or a browser's `RangeError` for want of memory.

import {thrownReading} from "./thrown_reading.js"

const NUMBER_PATTERN = /\d+(?:\.\d+)?/g
const NUMBER_MASK = "#"

// What was thrown, for the log. An assertion's message carries the value it
// refused, which can be the rider's position, a stop, or a time, so each
// number in it is masked. Chromium's stack opens with the message, which is
// masked there too; the lines and columns under it stay.
function loggedError(thrown) {
  const reading = thrownReading(thrown)
  const message = reading.message.replaceAll(NUMBER_PATTERN, NUMBER_MASK)
  const stack = reading.stack.replace(reading.message, () => message)
  return {message, stack}
}

/**
 * Runs `search`, one query of the tab, to its end. Where it throws, whatever
 * it throws, `showFailed()` is called while `isCurrent()`, which says whether
 * no later query has started, holds, and the throw is then logged once, so a
 * throw that cannot be logged still shows the failure.
 */
export async function settleSearch({search, isCurrent, showFailed}) {
  try {
    await search()
  } catch (thrown) {
    if (isCurrent()) {
      showFailed()
    }

    const {message, stack} = loggedError(thrown)
    console.error("Trip search failed", {err: {message, stack}})
  }
}

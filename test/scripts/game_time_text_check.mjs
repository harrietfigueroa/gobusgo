// Checks how the games write a time played, from its first second to past an
// hour. Run it with `node test/scripts/game_time_text_check.mjs`; it exits
// non-zero on the first case that differs.

import {strictEqual} from "node:assert/strict"
import {timeText} from "../../assets/js/game_time_text.js"

const cases = [
  {elapsedMs: 0, text: "0:00"},
  {elapsedMs: 999, text: "0:00"},
  {elapsedMs: 61_000, text: "1:01"},
  {elapsedMs: 754_000, text: "12:34"},
  {elapsedMs: 3_599_999, text: "59:59"},
  {elapsedMs: 3_600_000, text: "1:00:00"},
  {elapsedMs: 36_061_000, text: "10:01:01"}
]

for (const {elapsedMs, text} of cases) {
  strictEqual(timeText(elapsedMs), text, `the time ${elapsedMs}`)
}

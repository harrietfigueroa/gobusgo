// How the games write a time played. Everything here is pure.

const SECOND_MS = 1000
const MINUTE_SECONDS = 60
const HOUR_MINUTES = 60
const CLOCK_PART_LENGTH = 2

function clockPart(count) {
  return String(count).padStart(CLOCK_PART_LENGTH, "0")
}

/** The time played as minutes and seconds, with hours before them from the first on. */
export function timeText(elapsedMs) {
  const secondCount = Math.floor(elapsedMs / SECOND_MS)
  const minuteCount = Math.floor(secondCount / MINUTE_SECONDS)
  const hourCount = Math.floor(minuteCount / HOUR_MINUTES)
  const seconds = clockPart(secondCount % MINUTE_SECONDS)

  if (hourCount === 0) {
    return `${minuteCount}:${seconds}`
  }

  const minutes = clockPart(minuteCount % HOUR_MINUTES)
  return `${hourCount}:${minutes}:${seconds}`
}

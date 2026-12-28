// Reads any thrown value as the message and the stack a log line carries.

const NO_STACK_TEXT = ""

/**
 * The `message` and the `stack` of `thrown`, any value a `throw` gave, the
 * stack "" where it holds none. An object that is no error can have no text
 * of its own, so it is named by its kind.
 */
export function thrownReading(thrown) {
  const isError = thrown instanceof Error
  // `stack` is no part of the language, so an error can come without one.
  const hasStack = isError && typeof thrown.stack === "string"

  if (hasStack) {
    return {message: thrown.message, stack: thrown.stack}
  } else if (isError) {
    return {message: thrown.message, stack: NO_STACK_TEXT}
  }

  const isObject = Object(thrown) === thrown

  if (isObject) {
    return {message: Object.prototype.toString.call(thrown), stack: NO_STACK_TEXT}
  }

  return {message: String(thrown), stack: NO_STACK_TEXT}
}

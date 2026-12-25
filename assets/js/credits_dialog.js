// The button that opens the credits popup, a native `<dialog>` the page
// renders closed and the button names in `aria-controls`. The browser closes
// it on Escape and on its close button, and returns the focus to the element
// that held it when it opened.
//
// The disclosures inside share a `name`, by which a browser keeps one open.
// Chrome before 120, Firefox before 130, and Safari before 17.2 ignore it,
// so an opened disclosure closes the others here as well.
// https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/details#name — checked 2026-12-25

import {assertCondition} from "#core/assert.js"

function closeOthers({dialog, opened}) {
  for (const details of dialog.querySelectorAll("details[open]")) {
    if (details !== opened) {
      details.open = false
    }
  }
}

// `toggle` does not bubble, so the popup hears its disclosures' as they are
// captured, beside its own. A disclosure that closes above the opened one
// moves it, out of view where the browser anchors no scroll position, so its
// name is brought back.
function toggled(event) {
  const {target, currentTarget} = event

  if (target instanceof HTMLDetailsElement) {
    if (target.open) {
      closeOthers({dialog: currentTarget, opened: target})
      target.querySelector("summary").scrollIntoView({block: "nearest"})
    }
  }
}

export const CreditsDialog = {
  mounted() {
    const dialog = document.getElementById(this.el.getAttribute("aria-controls"))
    assertCondition(dialog instanceof HTMLDialogElement, "the credits button names no dialog")
    this.listeners = new AbortController()
    const {signal} = this.listeners
    this.el.addEventListener("click", () => { this.open(dialog) }, {signal})
    dialog.addEventListener("toggle", toggled, {capture: true, signal})
  },

  // Safari leaves a clicked button without the focus, so the button takes it
  // for the popup to return.
  open(dialog) {
    this.el.focus()
    dialog.showModal()
  },

  destroyed() {
    this.listeners.abort()
  }
}

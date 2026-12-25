// The button that opens the credits popup, a native `<dialog>` the page
// renders closed and the button names in `aria-controls`. The browser closes
// it on Escape and on its close button, and returns the focus to the element
// that held it when it opened.
//
// The disclosures inside share a `name`, by which a browser keeps one open.
// Chrome before 120, Firefox before 130, and Safari before 17.2 ignore it,
// so an opened disclosure closes the others here as well.
// https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/details#name — checked 2026-12-25
//
// A patch that adds or removes an entry takes the entries after it out of
// the document and puts them back, which drops the focus of one that holds
// it, and LiveView's `restoreFocus` puts it back in a text field alone. So
// the element focused in the open popup is kept from a patch's start to its
// end.
// https://github.com/phoenixframework/phoenix_live_view/blob/v1.2.12/assets/js/phoenix_live_view/dom.ts — checked 2026-12-25

import {assertCondition} from "#core/assert.js"

let focusedAtPatchStart = null

// For LiveView's `onPatchStart`.
export function keepCreditsFocus() {
  const focused = document.activeElement
  const isInPopup = focused !== null && focused.closest("dialog.credits-dialog[open]") !== null
  focusedAtPatchStart = null

  if (isInPopup) {
    focusedAtPatchStart = focused
  }
}

// For LiveView's `onPatchEnd`. An element the patch removed for good is not
// connected, and the focus stays where the browser left it.
export function returnCreditsFocus() {
  const focused = focusedAtPatchStart
  focusedAtPatchStart = null

  if (focused !== null) {
    const isDropped = focused.isConnected && document.activeElement !== focused

    if (isDropped) {
      focused.focus({preventScroll: true})
    }
  }
}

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

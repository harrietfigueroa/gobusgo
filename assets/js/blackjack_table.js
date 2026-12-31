// The table of Blackjack as the page draws it: the dealer's cards with their
// title, the message, and the rider's one hand or two. No place and no word is
// worked out here: the places come from `layoutOf` and `slidesOf`, and the words
// from imported functions.
//
// A card keeps its element for as long as it lies at its place in its hand, so
// what an action leaves as it was is not made again. A card that lies face down is
// a back with no more to it, since a table says only that it is there.

import {RowKind, layoutOf, slidesOf} from "./blackjack_layout.js"
import {FACE_DOWN_CARD_TEXT, dealerTitle, handName, handNote, handTitle, messageOf} from "./blackjack_view_text.js"
import {element} from "./dom_element.js"
import {group, writeAttribute, writeStyle, writeText} from "./game_view_parts.js"
import {cardName} from "./playing_card.js"
import {backElement, faceElement, standAt, startSlide} from "./playing_card_elements.js"

// What stands in a list of cards for one that lies face down. It is no card's number.
const FACE_DOWN = -1

function cardView(card) {
  const root = element({tag: "div", className: "blackjack-card"})
  root.setAttribute("role", "img")
  let name = FACE_DOWN_CARD_TEXT
  let side = backElement()

  if (card !== FACE_DOWN) {
    name = cardName(card)
    side = faceElement(card)
  }

  root.setAttribute("aria-label", name)
  root.append(side)
  return {card, root, side}
}

// One hand and the words that go with it. `views` holds its cards, in order.
function handView() {
  const root = group({className: "blackjack-hand", label: ""})
  const cards = element({tag: "div", className: "blackjack-cards"})
  const title = element({tag: "p", className: "blackjack-title"})
  return {root, cards, title, views: []}
}

function riderHandView() {
  const hand = handView()
  const note = element({tag: "p", className: "blackjack-note"})
  hand.root.append(hand.cards, hand.title, note)
  return {...hand, note}
}

function dealerHandView() {
  const hand = handView()
  hand.root.append(hand.title, hand.cards)
  return hand
}

function placeCardView({hand, index, card}) {
  const {views, cards} = hand
  const view = cardView(card)

  if (index < views.length) {
    views[index].root.replaceWith(view.root)
  } else {
    cards.append(view.root)
  }

  views[index] = view
}

function removeCardsFrom({hand, count}) {
  const {views} = hand

  for (const {root} of views.splice(count)) {
    root.remove()
  }
}

// Draws `cards` in `hand`, whose room and places are `placed`, in a row `height`
// pixels high. The last card alone is not covered.
function drawCards({hand, cards, placed, height}) {
  const {views, cards: area} = hand
  const lastIndex = cards.length - 1
  writeStyle({target: area, name: "width", value: `${placed.width}px`})
  writeStyle({target: area, name: "height", value: `${height}px`})
  removeCardsFrom({hand, count: cards.length})

  for (const [index, card] of cards.entries()) {
    const isStanding = index < views.length && views[index].card === card

    if (!isStanding) {
      placeCardView({hand, index, card})
    }

    const {root} = views[index]
    const {x, y} = placed.cards[index]
    standAt({target: root, x: x - placed.x, y})
    root.toggleAttribute("data-covered", index < lastIndex)
  }
}

function dealerCardsOf({faceUpCards, hasFaceDownCard}) {
  if (hasFaceDownCard) {
    return [...faceUpCards, FACE_DOWN]
  }

  return faceUpCards
}

/** The table, with nothing on it and hidden: its `root`, and the calls that draw it. */
export function createTable() {
  const root = element({tag: "div", className: "blackjack-table playing-cards playing-cards-fanned"})
  // As wide as the room the cards have, and with no height.
  const room = element({tag: "div", className: "blackjack-room"})
  const dealer = dealerHandView()
  const message = element({tag: "div", className: "blackjack-message"})
  const headline = element({tag: "p", className: "blackjack-headline"})
  const detail = element({tag: "p", className: "blackjack-detail"})
  const notice = element({tag: "p", className: "blackjack-detail"})
  const rider = element({tag: "div", className: "blackjack-rider"})
  const riderHands = []
  // The drawings that the next one slides its cards from: the last, or none.
  let drawings = []

  message.append(headline, detail, notice)
  root.append(room, dealer.root, message, rider)
  root.hidden = true

  function drawDealer({table, layout}) {
    const {height, hands: [placed]} = layout.dealer
    const title = dealerTitle(table)
    dealer.root.hidden = table.riderHands.length === 0
    writeAttribute({target: dealer.root, name: "aria-label", value: title})
    writeText({target: dealer.title, text: title})
    drawCards({hand: dealer, cards: dealerCardsOf(table.dealer), placed, height})
  }

  function drawMessage({table, noticeText}) {
    const texts = messageOf(table)
    writeText({target: headline, text: texts.headline})
    writeText({target: detail, text: texts.detail})
    writeText({target: notice, text: noticeText})
  }

  function removeHandsFrom(count) {
    for (const hand of riderHands.splice(count)) {
      hand.root.remove()
    }
  }

  function drawRider({table, layout}) {
    const {height, hands} = layout.rider
    let end = 0
    rider.hidden = hands.length === 0
    removeHandsFrom(hands.length)

    for (const [index, placed] of hands.entries()) {
      if (index === riderHands.length) {
        const added = riderHandView()
        riderHands.push(added)
        rider.append(added.root)
      }

      const hand = riderHands[index]
      writeStyle({target: hand.root, name: "margin-left", value: `${placed.x - end}px`})
      writeStyle({target: hand.root, name: "width", value: `${placed.width}px`})
      hand.root.toggleAttribute("data-in-play", index === table.handInPlay)
      writeAttribute({target: hand.root, name: "aria-label", value: handName({table, index})})
      writeText({target: hand.title, text: handTitle({table, index})})
      writeText({target: hand.note, text: handNote({table, index})})
      drawCards({hand, cards: table.riderHands[index].cards, placed, height})
      end = placed.x + placed.width
    }
  }

  function handAt({row, handIndex}) {
    if (row === RowKind.dealer) {
      return dealer
    }

    return riderHands[handIndex]
  }

  function slideTo({after, isMotionReduced}) {
    if (isMotionReduced) {
      return
    }

    for (const before of drawings) {
      for (const {row, handIndex, cardIndex, x, y} of slidesOf({before, after})) {
        const {side} = handAt({row, handIndex}).views[cardIndex]
        startSlide({side, x, y})
      }
    }
  }

  function draw({table, noticeText, isMotionReduced}) {
    root.hidden = false
    drawMessage({table, noticeText})
    const {clientWidth: width} = room

    // A closed window has no room, and the cards are drawn once it has one again.
    if (width === 0) {
      return
    }

    const layout = layoutOf({table, width})
    const after = {table, layout}
    writeStyle({target: root, name: "--playing-card-width", value: `${layout.cardWidth}px`})
    writeStyle({target: root, name: "--playing-card-height", value: `${layout.cardHeight}px`})
    drawDealer(after)
    drawRider(after)
    slideTo({after, isMotionReduced})
    drawings = [after]
  }

  function hide() {
    root.hidden = true
    drawings = []
  }

  return Object.freeze({
    root,
    /** The element whose width is that of the cards' room. */
    room,
    /**
     * Draws `table`, a state of the worker's, with `noticeText` under its message.
     * A card that is new or stands elsewhere slides to its place, unless
     * `isMotionReduced`.
     */
    draw,
    /** Takes the table out of sight. The next draw slides no card. */
    hide
  })
}

// The games this script can play, in no order: the server names the ones a
// page offers and orders them, and a row of a game missing here is hidden.
// Each is `{name, start}`, and its `name` is the one the server registers it
// under.

import {blackjack} from "./blackjack_view.js"
import {solitaire} from "./solitaire_view.js"
import {sudoku} from "./sudoku_view.js"
import {trainSnake} from "./train_snake_view.js"

export const games = Object.freeze([sudoku, trainSnake, solitaire, blackjack])

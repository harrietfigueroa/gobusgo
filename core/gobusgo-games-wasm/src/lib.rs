//! The games' binding for the web, a module of its own so a page that opens no
//! game fetches none of it. Each export converts its arguments and result
//! across wasm-bindgen and holds no logic of its own, and is named after its
//! game and the core's function. The module needs no document, so a worker can
//! load it.
//!
//! A game crosses as a value: a call takes the game the call before it returned
//! and returns the next one. A failed assertion of the core, and any exception
//! JavaScript throws while the binding reads an argument, throws this module's
//! `AssertionError`, which `assertionErrorClass` returns.

mod blackjack;
mod columns;
mod solitaire;
mod sudoku;
mod train_snake;

use wasm_bindgen::prelude::{JsValue, wasm_bindgen};

/// The version of the core this module was built from.
#[wasm_bindgen(js_name = coreVersion)]
#[must_use]
pub fn core_version() -> String {
    gobusgo_core::core_version().to_owned()
}

#[wasm_bindgen(start)]
fn start() {
    gobusgo_wasm_values::throw_failures();
}

/// The class of the error every failed assertion of this module throws.
#[wasm_bindgen(js_name = assertionErrorClass)]
#[must_use]
pub fn assertion_error_class() -> JsValue {
    gobusgo_wasm_values::assertion_error_class()
}

#[cfg(test)]
mod tests {
    // The binding passes the core's value through unchanged.
    #[test]
    fn core_version_is_the_core_version() {
        assert_eq!(super::core_version(), gobusgo_core::core_version());
    }
}

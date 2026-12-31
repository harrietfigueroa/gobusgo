//! The columns of a game's state that comes back from JavaScript, each of which
//! must be the type it crossed as, and the fields of a stored game, which can be
//! anything.

use gobusgo_core::assert;
use gobusgo_wasm_values::{caught, type_name};
use wasm_bindgen::prelude::{JsValue, wasm_bindgen};

// A typed array as the numbers it holds, and a list as the text of each of its
// entries, an empty place included. A stored value comes from outside the
// application, so any of them has an answer: a value that is no number is NaN,
// and a column that is no array is one NaN, which the core refuses.
#[wasm_bindgen(inline_js = "
export function column(value) { return value }
export function texts(value) { return Array.from(value, String) }
function storedNumber(value) {
  if (typeof value === 'number') {
    return value
  }
  return Number.NaN
}
export function storedValueAt(stored, key) { return Object(stored)[key] }
export function storedNumberAt(stored, key) { return storedNumber(Object(stored)[key]) }
export function storedColumn(stored, key) {
  const value = Object(stored)[key]
  if (Array.isArray(value)) {
    return Float64Array.from(value, storedNumber)
  }
  return Float64Array.of(Number.NaN)
}
")]
extern "C" {
    #[wasm_bindgen(catch, js_name = column)]
    fn try_bytes(value: &JsValue) -> Result<Vec<u8>, JsValue>;

    #[wasm_bindgen(catch, js_name = column)]
    fn try_halves(value: &JsValue) -> Result<Vec<u16>, JsValue>;

    #[wasm_bindgen(catch, js_name = texts)]
    fn try_texts(value: &JsValue) -> Result<Vec<String>, JsValue>;

    #[wasm_bindgen(catch, js_name = storedNumberAt)]
    fn try_stored_number(stored: &JsValue, key: &str) -> Result<f64, JsValue>;

    #[wasm_bindgen(catch, js_name = storedValueAt)]
    fn try_stored_value(stored: &JsValue, key: &str) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = storedColumn)]
    fn try_stored_column(stored: &JsValue, key: &str) -> Result<Vec<f64>, JsValue>;
}

// The names `Object.prototype.toString` gives the types of a column.
const BYTES_TYPE_NAME: &str = "[object Uint8Array]";
const HALVES_TYPE_NAME: &str = "[object Uint16Array]";
const LIST_TYPE_NAME: &str = "[object Array]";

/// The numbers of a `Uint8Array`; `name` names them in a failure, as in every
/// function here.
pub fn byte_column(value: &JsValue, name: &str) -> Vec<u8> {
    assert_type(value, name, BYTES_TYPE_NAME);
    caught(try_bytes(value), "reading a column")
}

/// The numbers of a `Uint16Array`.
pub fn half_column(value: &JsValue, name: &str) -> Vec<u16> {
    assert_type(value, name, HALVES_TYPE_NAME);
    caught(try_halves(value), "reading a column")
}

/// The entries of a plain list, each read with `String`.
pub fn text_column(value: &JsValue, name: &str) -> Vec<String> {
    assert_type(value, name, LIST_TYPE_NAME);
    caught(try_texts(value), "reading a column")
}

/// Whatever a stored value holds under `key`, `undefined` where it holds nothing.
pub fn stored_value(stored: &JsValue, key: &str) -> JsValue {
    caught(try_stored_value(stored, key), "reading a stored value")
}

/// The number a stored value holds under `key`, NaN where it holds none.
pub fn stored_number(stored: &JsValue, key: &str) -> f64 {
    caught(try_stored_number(stored, key), "reading a stored number")
}

/// The numbers of the plain array a stored value holds under `key`, one NaN
/// where it holds none.
pub fn stored_column(stored: &JsValue, key: &str) -> Vec<f64> {
    caught(try_stored_column(stored, key), "reading a stored column")
}

fn assert_type(value: &JsValue, name: &str, expected: &str) {
    let actual = type_name(value, "naming a column's type");
    assert::condition(actual == expected, || {
        format!("binding: the {name} are an {actual}, not an {expected}")
    });
}

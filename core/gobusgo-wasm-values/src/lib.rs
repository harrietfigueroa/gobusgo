//! What the bindings for the web share: the reading of the JavaScript values a
//! call hands over, and the `AssertionError` a failure crosses as. It exports
//! nothing to JavaScript.
//!
//! Every argument of a binding's export is a `JsValue` read inside the call: a
//! number must be one, where wasm-bindgen's conversion would coerce a string or
//! `null` to a number, and text is read with `String`, so `undefined` reads as
//! `undefined`.
//!
//! Every function a binding imports from JavaScript is imported with `catch` and
//! called through `caught`, so a throw of JavaScript's becomes the core's
//! assertion failure and its panic hook renews the instance: an exception
//! unwinding through the module's frames otherwise skips the hook and leaves a
//! slot of the table of JavaScript values taken, and once the table is full
//! every export fails.
//!
//! The readers a binding calls at many sites are `inline(never)`, since a copy
//! at each site grows the module a page fetches.

use std::str::FromStr;

use gobusgo_core::assert::{self, AssertionError as CoreAssertionError, number_text};
use wasm_bindgen::prelude::{JsValue, wasm_bindgen};

// The failure every assertion throws, a property read as JavaScript reads
// `target[key]`, and the objects any binding's results take.
#[wasm_bindgen(inline_js = "
export class AssertionError extends Error {}
export function assertionError(message) { return new AssertionError(message) }
export function property(target, key) { return target[key] }
function selfEntry(name) { return [name, name] }
export function names(list) { return Object.freeze(Object.fromEntries(Array.from(list, selfEntry))) }
export function typeName(value) { return Object.prototype.toString.call(value) }
export function refusal(kind, reason) { return {kind, reason} }
")]
extern "C" {
    #[wasm_bindgen(thread_local_v2, js_name = AssertionError)]
    static ASSERTION_ERROR_CLASS: JsValue;

    #[wasm_bindgen(catch, js_name = assertionError)]
    fn try_assertion_error(message: &str) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = property)]
    fn try_property(target: &JsValue, key: &str) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = names)]
    fn try_names(list: Vec<String>) -> Result<JsValue, JsValue>;

    #[wasm_bindgen(catch, js_name = typeName)]
    fn try_type_name(value: &JsValue) -> Result<String, JsValue>;

    #[wasm_bindgen(catch, js_name = refusal)]
    fn try_refusal(kind: &str, reason: &str) -> Result<JsValue, JsValue>;
}

// JavaScript's `String(value)`, which throws for a value whose conversion to
// text throws.
#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(catch, js_name = String)]
    fn try_js_string(value: &JsValue) -> Result<JsValue, JsValue>;
}

/// Makes a panic of the core throw the `AssertionError` with its message. A
/// binding calls this once, when its module starts.
///
/// The instance is made anew before the call after a failure: the throw leaves
/// the panic unfinished, with the module's stack and its count of panics where
/// the panic left them.
///
/// An export takes no `&str`: the loader of wasm-bindgen 0.2.130 copies such an
/// argument into the module's memory ahead of the call guard that makes the
/// instance anew, so the first call after a failure would read the text from
/// the new instance's memory, where it is not.
/// <https://docs.rs/crate/wasm-bindgen-cli-support/0.2.130/source/src/js/binding.rs>
/// (`maybe_wrap_export_call`, which wraps the call alone) — checked 2026-11-14
pub fn throw_failures() {
    std::panic::set_hook(Box::new(throw_assertion_error));
}

fn throw_assertion_error(info: &std::panic::PanicHookInfo<'_>) {
    let message = match info.payload().downcast_ref::<CoreAssertionError>() {
        Some(failure) => failure.message().to_owned(),
        None => match info.payload_as_str() {
            Some(text) => text.to_owned(),
            None => format!("a panic with no message at {:?}", info.location()),
        },
    };
    // An error that cannot be built is thrown in its place, still with the
    // renewal scheduled.
    let error = match try_assertion_error(&message) {
        Ok(error) | Err(error) => error,
    };
    wasm_bindgen::handler::schedule_reinit();
    wasm_bindgen::throw_val(error);
}

/// The class of the error every failed assertion throws.
#[must_use]
pub fn assertion_error_class() -> JsValue {
    ASSERTION_ERROR_CLASS.with(JsValue::clone)
}

/// The value of a call that JavaScript may throw from, and an assertion's
/// failure where it throws; `name` names what was called.
#[inline(never)]
#[must_use]
pub fn caught<Value: Default>(read: Result<Value, JsValue>, name: &str) -> Value {
    let failure = read.as_ref().err().map(text);
    assert::condition(failure.is_none(), || {
        format!("binding: {name} threw {}", failure.unwrap_or_default())
    });
    read.unwrap_or_default()
}

/// A frozen object that holds each name of `list` under itself.
#[must_use]
pub fn names(list: Vec<String>) -> JsValue {
    caught(try_names(list), "building names")
}

/// The result that refuses for `reason`.
#[must_use]
pub fn refusal(kind: &str, reason: &str) -> JsValue {
    caught(try_refusal(kind, reason), "building a refusal")
}

/// The name `Object.prototype.toString` gives `value`; `what` names the value
/// in a failure.
#[must_use]
pub fn type_name(value: &JsValue, what: &str) -> String {
    caught(try_type_name(value), what)
}

/// A whole count as the integer type its caller reads, which its decimal text
/// reads back as; `name` names it in a failure.
#[must_use]
pub fn count<Count: FromStr + Default>(number: f64, name: &str) -> Count {
    let count = number_text(number).parse::<Count>();
    assert::condition(count.is_ok(), || {
        format!("binding: {name} {} is not a count", number_text(number))
    });
    count.unwrap_or_default()
}

/// The number the property `key` of `options` holds, which must be one.
#[must_use]
pub fn number_property(options: &JsValue, key: &str) -> f64 {
    let value = property(options, key);
    number(&value, key)
}

/// The number `value` is, which must be one; `name` names it in a failure.
#[inline(never)]
#[must_use]
pub fn number(value: &JsValue, name: &str) -> f64 {
    let number = value.as_f64();
    assert::condition(number.is_some(), || {
        format!("{name} {} is not a number", text(value))
    });
    number.unwrap_or_default()
}

/// `target[key]`, and an assertion's failure where reading it throws, as it
/// does for a `target` that is `null` or `undefined`.
#[inline(never)]
#[must_use]
pub fn property(target: &JsValue, key: &str) -> JsValue {
    let read = try_property(target, key);
    let failure = read.as_ref().err().map(text);
    assert::condition(failure.is_none(), || {
        format!(
            "binding: reading {key} threw {}",
            failure.unwrap_or_default()
        )
    });
    read.unwrap_or_default()
}

/// `String(value)`, and an assertion's failure where the conversion throws.
#[inline(never)]
#[must_use]
pub fn text(value: &JsValue) -> String {
    let converted = try_js_string(value);
    let written = converted.as_ref().ok().and_then(JsValue::as_string);
    assert::condition(written.is_some(), || {
        "binding: a value String cannot write".to_owned()
    });
    written.unwrap_or_default()
}

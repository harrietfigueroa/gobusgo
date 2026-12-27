//! uniffi's own command for Swift, which reads a built library and writes its
//! Swift source, C header, and module map. It is a crate of this workspace so
//! that the generator is compiled from the uniffi version `Cargo.lock` pins.
//! <https://mozilla.github.io/uniffi-rs/0.32/swift/uniffi-bindgen-swift.html> — checked 2026-12-25

fn main() {
    uniffi::uniffi_bindgen_swift();
}

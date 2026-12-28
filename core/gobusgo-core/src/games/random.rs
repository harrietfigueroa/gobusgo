//! Random numbers that follow from a 32-bit state alone, such as the hash of a
//! text, in integer arithmetic, so one state gives one sequence on every
//! platform.

use std::num::NonZeroUsize;

use crate::assert;

const FNV_OFFSET_BASIS: u32 = 0x811C_9DC5;
const FNV_PRIME: u32 = 0x0100_0193;
const MULBERRY_INCREMENT: u32 = 0x6D2B_79F5;

/// The state a sequence starts from for `text`, its 32-bit FNV-1a hash.
pub fn state_of(text: &str) -> u32 {
    text.bytes().fold(FNV_OFFSET_BASIS, |hash, byte| {
        let mixed = hash ^ u32::from(byte);
        mixed.wrapping_mul(FNV_PRIME)
    })
}

/// The mulberry32 generator, with its published shifts and factors, whose whole
/// state is one integer.
pub struct RandomNumbers {
    state: u32,
}

impl RandomNumbers {
    pub const fn new(state: u32) -> Self {
        Self { state }
    }

    /// The state that the numbers not yet drawn follow from.
    pub const fn state(&self) -> u32 {
        self.state
    }

    /// `items` in a random order, by a Fisher-Yates shuffle.
    pub fn shuffled<Item>(&mut self, mut items: Vec<Item>) -> Vec<Item> {
        for last in (1..items.len()).rev() {
            let other = self.draw_up_to(last);
            items.swap(last, other);
        }
        items
    }

    /// The next random integer from 0 to `last`, both included.
    pub fn draw_up_to(&mut self, last: usize) -> usize {
        let bound = NonZeroUsize::MIN.saturating_add(last);
        let number = self.draw();
        let Ok(drawn) = usize::try_from(number) else {
            assert::unreachable(&number, "random: a platform's index holds 32 bits");
        };
        drawn % bound
    }

    const fn draw(&mut self) -> u32 {
        self.state = self.state.wrapping_add(MULBERRY_INCREMENT);
        let mut mixed = self.state;
        mixed = (mixed ^ (mixed >> 15)).wrapping_mul(mixed | 1);
        let product = (mixed ^ (mixed >> 7)).wrapping_mul(mixed | 0x3D);
        mixed ^= mixed.wrapping_add(product);
        mixed ^ (mixed >> 14)
    }
}

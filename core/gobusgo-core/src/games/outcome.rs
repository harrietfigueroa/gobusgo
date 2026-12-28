//! What every game answers a change of its state with.

/// The kinds of the answer to a change of a game's state, or to a stored one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OutcomeKind {
    /// The answer is a state.
    Accepted,
    /// The answer is the reason there is none.
    Refused,
}

impl OutcomeKind {
    pub const ALL: [Self; 2] = [Self::Accepted, Self::Refused];

    /// The kind's name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Accepted => "accepted",
            Self::Refused => "refused",
        }
    }
}

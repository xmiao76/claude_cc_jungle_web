//! The score scale: `|evaluation| << |mate score| < INF`, all inside an `i16`.

/// Alpha/beta sentinel. Never a real score.
pub const INF: i32 = 32_000;
/// A win at ply 0. Real mate scores are `MATE - ply`.
pub const MATE: i32 = 30_000;
/// Deepest ply the search will visit.
pub const MAX_PLY: usize = 128;
/// Any score at least this large is a mate score rather than an evaluation.
/// Leaves room for the few plies den tactics add beyond the deepest node.
pub const MATE_BOUND: i32 = MATE - 2 * MAX_PLY as i32;
/// "No static evaluation is known here."
pub const EVAL_NONE: i32 = i16::MIN as i32;

/// We win, `ply` plies from the root.
#[inline(always)]
pub const fn mate_in(ply: i32) -> i32 {
    MATE - ply
}

/// We lose, `ply` plies from the root.
#[inline(always)]
pub const fn mated_in(ply: i32) -> i32 {
    -MATE + ply
}

#[inline(always)]
pub const fn is_mate_score(s: i32) -> bool {
    s >= MATE_BOUND || s <= -MATE_BOUND
}

/// Moves to mate, positive if the side to move wins. `None` for an ordinary score.
pub fn mate_distance(score: i32) -> Option<i32> {
    if score >= MATE_BOUND {
        Some((MATE - score + 1) / 2)
    } else if score <= -MATE_BOUND {
        Some(-((MATE + score + 1) / 2))
    } else {
        None
    }
}

/// Mate scores are stored in the table relative to the node, not the root.
#[inline(always)]
pub fn to_table(score: i32, ply: i32) -> i32 {
    if score >= MATE_BOUND {
        score + ply
    } else if score <= -MATE_BOUND {
        score - ply
    } else {
        score
    }
}

#[inline(always)]
pub fn from_table(score: i32, ply: i32) -> i32 {
    if score >= MATE_BOUND {
        score - ply
    } else if score <= -MATE_BOUND {
        score + ply
    } else {
        score
    }
}

const _: () = {
    assert!(MATE < INF);
    assert!(INF <= i16::MAX as i32);
    assert!(crate::nnue::EVAL_LIMIT < MATE_BOUND);
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mate_scores_survive_a_trip_through_the_table() {
        for ply in 0..MAX_PLY as i32 {
            for score in [mate_in(ply + 3), mated_in(ply + 2), 0, 512, -9_000] {
                assert_eq!(from_table(to_table(score, ply), ply), score);
            }
            assert!(is_mate_score(mate_in(ply)) && is_mate_score(mated_in(ply)));
        }
    }

    #[test]
    fn mate_distance_counts_moves() {
        assert_eq!(mate_distance(mate_in(1)), Some(1));
        assert_eq!(mate_distance(mate_in(3)), Some(2));
        assert_eq!(mate_distance(mated_in(2)), Some(-1));
        assert_eq!(mate_distance(120), None);
    }
}

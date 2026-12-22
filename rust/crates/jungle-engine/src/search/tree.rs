//! The tree below the root: the main search, its pruning, and quiescence.

use jungle_core::generate_into;
use jungle_core::position::Position;
use jungle_core::types::{Color, Move, MoveList, Square, MAX_MOVES};

use super::picker::{Picker, BAD_CAPTURE, GOOD_CAPTURE, KILLER, TABLE_MOVE};
use super::{Repeat, Searcher, PLY, TABLE_CUTOFF_CLOCK};
use crate::history::piece_to;
use crate::score::*;
use crate::see::see_ge;
use crate::tactics::{den_status, has_move, opponent_threatens, DenStatus};
use crate::tt::{Bound, Hit};

/// Moves already tried at a node, to be marked down if a later one refutes it.
struct Tried<T: Copy, const N: usize> {
    list: [T; N],
    len: usize,
}

impl<T: Copy, const N: usize> Tried<T, N> {
    fn new(blank: T) -> Self {
        Tried {
            list: [blank; N],
            len: 0,
        }
    }

    /// Remember `item`, or forget it when full: only the first few matter.
    #[inline(always)]
    fn push(&mut self, item: T) {
        if self.len < N {
            self.list[self.len] = item;
            self.len += 1;
        }
    }

    fn as_slice(&self) -> &[T] {
        &self.list[..self.len]
    }
}

/// What every move at one node is judged against.
#[derive(Clone, Copy)]
struct Node {
    depth: i32,
    ply: i32,
    eval: i32,
    pv: bool,
    cut_node: bool,
    improving: bool,
    /// The opponent would win the den race if we stood still.
    endangered: bool,
}

/// A verdict on a quiet move before it is searched.
#[derive(PartialEq, Eq)]
enum Quiet {
    Search,
    Skip,
    /// This one and every quiet move after it.
    SkipRest,
}

/// Does the stored score settle this window on its own?
#[inline(always)]
fn decides(h: &Hit, alpha: i32, beta: i32) -> bool {
    match h.bound {
        Bound::Exact => true,
        Bound::Lower => h.score >= beta,
        Bound::Upper => h.score <= alpha,
        Bound::None => false,
    }
}

/// `eval`, or the stored score where that says more.
#[inline(always)]
fn sharpened(eval: i32, h: &Hit) -> i32 {
    let sharper = match h.bound {
        Bound::Exact => true,
        Bound::Lower => h.score > eval,
        Bound::Upper => h.score < eval,
        Bound::None => false,
    };
    if sharper && !is_mate_score(h.score) {
        h.score
    } else {
        eval
    }
}

#[inline(always)]
fn bound_of(score: i32, floor: i32, beta: i32) -> Bound {
    if score >= beta {
        Bound::Lower
    } else if score > floor {
        Bound::Exact
    } else {
        Bound::Upper
    }
}

impl Searcher {
    /// Base late-move reduction, in 1/1024 ply.
    #[inline(always)]
    pub(super) fn reduction(&self, depth: i32, index: i32) -> i32 {
        let ln = self.logs[depth.clamp(1, 127) as usize] * self.logs[index.clamp(1, 127) as usize]
            / 1024;
        self.params.lmr_base + ln * self.params.lmr_mult / 1024
    }

    /// Score a position the rules or den tactics decide on sight. Shared by the
    /// main search and quiescence. `Err` carries the invader to capture, if any.
    #[inline(always)]
    fn settled(&self, pos: &Position, ply: i32) -> Result<i32, Option<Square>> {
        // Out of pieces or out of moves: lost, and that outranks every draw.
        if !has_move(pos) {
            return Ok(mated_in(ply));
        }
        if pos.is_fifty_move_draw() {
            return Ok(self.draw_score(ply));
        }
        let repeat = self.repeats(pos);
        if repeat == Repeat::Third {
            // The game ends here, so no den entry can follow.
            return Ok(self.draw_score(ply));
        }
        let invader = match den_status(pos) {
            DenStatus::WinIn(n) => return Ok(mate_in(ply + n)),
            DenStatus::LossIn(n) => return Ok(mated_in(ply + n)),
            DenStatus::MustCapture(square) => Some(square),
            DenStatus::Quiet => None,
        };
        if repeat == Repeat::InSearch {
            return Ok(self.draw_score(ply));
        }
        Err(invader)
    }

    fn context(&self, ply: i32) -> [Option<usize>; 2] {
        let at = |p: i32| {
            if p >= 0 {
                self.frames[p as usize].played
            } else {
                None
            }
        };
        [at(ply - 1), at(ply - 2)]
    }

    fn picker(
        &self,
        pos: &Position,
        moves: MoveList,
        table_move: Option<Move>,
        ply: i32,
    ) -> Picker {
        let side = pos.side_to_move();
        let context = self.context(ply);
        let killer = self.frames[ply as usize].killer;
        let mut scores = [0i32; MAX_MOVES];
        for (i, &m) in moves.as_slice().iter().enumerate() {
            let key = piece_to(pos, m);
            scores[i] = if Some(m) == table_move {
                TABLE_MOVE
            } else if let Some(victim) = pos.piece_at(m.to()) {
                let worth = self.values[victim.rank() as usize] * 32
                    + self.history.capture_score(key, victim.rank()) / 8;
                if see_ge(pos, m, &self.values, 0) {
                    GOOD_CAPTURE + worth
                } else {
                    BAD_CAPTURE + worth
                }
            } else if Some(m) == killer {
                KILLER
            } else {
                self.history
                    .quiet_score(side, key, m, context, self.params.cont_weight)
            };
        }
        Picker {
            moves,
            scores,
            next: 0,
        }
    }

    /// The evaluation from the table when it is there, else from the network.
    #[inline(always)]
    fn stored_eval(&mut self, pos: &Position, hit: &Option<Hit>) -> i32 {
        match hit {
            Some(h) if h.eval != EVAL_NONE => h.eval,
            _ => self.raw_eval(pos),
        }
    }

    // -- the main search ------------------------------------------------------

    pub(super) fn search(
        &mut self,
        pos: &mut Position,
        mut alpha: i32,
        mut beta: i32,
        mut depth: i32,
        ply: i32,
        cut_node: bool,
    ) -> i32 {
        let excluded = self.frames[ply as usize].excluded;
        // A leaf where the opponent would win the den race if we stood still is
        // no place to stop: look at every reply once.
        if depth <= 0 {
            if excluded.is_none() && ply < 2 * self.root_depth && opponent_threatens(pos) {
                depth = 1;
            } else {
                return self.quiesce(pos, alpha, beta, ply);
            }
        }
        // A verification search re-enters the same node and is charged again:
        // it is a repeat visit.
        if !self.visit(ply) {
            return 0;
        }
        let invader = match self.settled(pos, ply) {
            Ok(score) => return score,
            Err(invader) => invader,
        };
        if ply >= MAX_PLY as i32 - 2 {
            let raw = self.raw_eval(pos);
            return self.adjusted(pos, raw);
        }

        // Mate-distance pruning.
        alpha = alpha.max(mated_in(ply));
        beta = beta.min(mate_in(ply + 1));
        if alpha >= beta {
            return alpha;
        }

        let pv = beta - alpha > 1;
        let side = pos.side_to_move();
        let key = pos.key();
        let hit = if excluded.is_none() {
            self.tt.probe(key, ply)
        } else {
            None
        };
        let table_move = hit.as_ref().and_then(|h| h.mv);
        if let Some(h) = &hit {
            let fresh = h.depth >= depth && pos.halfmove_clock() < TABLE_CUTOFF_CLOCK;
            if !pv && fresh && decides(h, alpha, beta) {
                return h.score;
            }
        }

        let forced = invader.is_some();
        let raw = if forced {
            EVAL_NONE
        } else {
            self.stored_eval(pos, &hit)
        };
        let mut eval = if forced {
            EVAL_NONE
        } else {
            self.adjusted(pos, raw)
        };
        self.frames[ply as usize].eval = eval;
        self.frames[ply as usize + 1].killer = None;
        self.frames[ply as usize + 1].excluded = None;
        // Are we doing better than on our previous turn?
        let improving = !forced
            && ply >= 2
            && match self.frames[ply as usize - 2].eval {
                EVAL_NONE => true,
                earlier => eval > earlier,
            };
        if let (false, Some(h)) = (forced, &hit) {
            eval = sharpened(eval, h);
        }

        let calm = !pv && !forced && excluded.is_none();
        let endangered = calm && opponent_threatens(pos);
        let mut node = Node {
            depth,
            ply,
            eval,
            pv,
            cut_node,
            improving,
            endangered,
        };
        if calm && !endangered && !is_mate_score(beta) {
            if let Some(score) = self.cut_early(pos, alpha, beta, &node) {
                return score;
            }
            if self.stopped {
                return 0;
            }
        }

        // A deep node the table knows nothing about is searched shallower now
        // and revisited, with a move to try first, on the next iteration.
        if depth >= self.params.iir_depth && table_move.is_none() && excluded.is_none() && !forced {
            depth -= 1;
            node.depth = depth;
        }

        let moves = match candidates(pos, invader) {
            Some(moves) => moves,
            None => return mated_in(ply),
        };
        let mut picker = self.picker(pos, moves, table_move, ply);
        let floor = alpha;
        let mut best_score = -INF;
        let mut best_move: Option<Move> = None;
        let mut index = 0i32;
        let mut quiets: Tried<Move, 32> = Tried::new(Move(0));
        let mut captures: Tried<(Move, u8), 16> = Tried::new((Move(0), 0));
        let mut skip_quiets = false;

        while let Some((mv, order)) = picker.next() {
            if Some(mv) == excluded {
                continue;
            }
            let victim = pos.piece_at(mv.to()).map(|v| v.rank());

            // Shallow pruning, once one move has kept us from being mated.
            if !pv && best_score > -MATE_BOUND && !forced {
                if victim.is_none() {
                    if skip_quiets {
                        continue;
                    }
                    match self.judge_quiet(pos, mv, order, index, alpha, &node) {
                        Quiet::Search => {}
                        Quiet::Skip => continue,
                        Quiet::SkipRest => {
                            skip_quiets = true;
                            continue;
                        }
                    }
                } else if depth <= self.params.see_depth
                    && order < 0
                    && !see_ge(pos, mv, &self.values, -self.params.see_capture * depth)
                {
                    continue;
                }
            }

            // Extensions, in 1/1024 ply.
            let mut extension = if forced { self.params.threat_ext } else { 0 };
            if Some(mv) == table_move
                && excluded.is_none()
                && depth >= self.params.se_depth
                && ply < 2 * self.root_depth
            {
                let h = hit.as_ref().expect("a table move comes from a hit");
                match self.singularity(pos, mv, h, beta, &node) {
                    Ok(None) => {}
                    Ok(Some(e)) => extension = e,
                    Err(score) => return score,
                }
            }

            self.make(pos, mv, ply);
            let new_depth = depth - 1 + extension / PLY;
            let mut score;
            if index == 0 {
                score = -self.search(pos, -beta, -alpha, new_depth, ply + 1, !pv && !cut_node);
            } else {
                let reduced = self.reduced_depth(new_depth, index, order, victim.is_none(), &node);
                score = -self.search(pos, -alpha - 1, -alpha, reduced, ply + 1, true);
                if score > alpha && reduced < new_depth {
                    score = -self.search(pos, -alpha - 1, -alpha, new_depth, ply + 1, !cut_node);
                }
                if pv && score > alpha && score < beta {
                    score = -self.search(pos, -beta, -alpha, new_depth, ply + 1, false);
                }
            }
            self.unmake(pos);
            if self.stopped {
                return 0;
            }

            if score > best_score {
                best_score = score;
                if score > alpha {
                    best_move = Some(mv);
                    alpha = score;
                }
            }
            if alpha >= beta {
                self.reward(
                    pos,
                    side,
                    mv,
                    victim,
                    quiets.as_slice(),
                    captures.as_slice(),
                    &node,
                );
                break;
            }
            match victim {
                None => quiets.push(mv),
                Some(v) => captures.push((mv, v)),
            }
            index += 1;
        }

        if best_score == -INF {
            // Only the excluded move was there to play.
            return if excluded.is_some() {
                alpha
            } else {
                mated_in(ply)
            };
        }
        if excluded.is_none() {
            let bound = bound_of(best_score, floor, beta);
            self.tt
                .store(key, best_move, best_score, raw, depth, bound, ply);
            let quiet_best = best_move.is_none_or(|m| pos.piece_at(m.to()).is_none());
            if !forced && quiet_best && !is_mate_score(best_score) {
                self.learn_correction(pos, raw, best_score, bound, depth);
            }
        }
        best_score
    }

    /// Give up on a node before trying its moves: reverse futility, razoring
    /// and the null move. `None` with `stopped` set means the search is over.
    #[inline(always)]
    fn cut_early(&mut self, pos: &mut Position, alpha: i32, beta: i32, node: &Node) -> Option<i32> {
        let Node {
            depth, ply, eval, ..
        } = *node;
        let p = self.params;
        // Reverse futility: far enough above beta that a few plies will not
        // change the verdict.
        let margin = p.rfp_margin * depth - if node.improving { p.rfp_improving } else { 0 };
        if depth <= p.rfp_depth && eval - margin >= beta {
            return Some((eval + beta) / 2);
        }
        // Razoring: far enough below alpha that only captures could help.
        if depth <= p.razor_depth && eval + p.razor_margin * depth < alpha {
            let q = self.quiesce(pos, alpha, alpha + 1, ply);
            if self.stopped {
                return None;
            }
            if q <= alpha {
                return Some(q);
            }
        }
        // Null move: if passing still fails high, a real move will too.
        let had_move = self.frames[ply as usize - 1].played.is_some();
        let enough_pieces = pos.alive_count(pos.side_to_move()) >= p.nmp_pieces as u32;
        if had_move && depth >= p.nmp_depth && eval >= beta && enough_pieces {
            let r = p.nmp_base + depth / p.nmp_div + ((eval - beta) / p.nmp_eval_div).min(3);
            self.make_null(pos, ply);
            let s = -self.search(pos, -beta, -beta + 1, depth - r, ply + 1, !node.cut_node);
            self.unmake_null(pos);
            if self.stopped {
                return None;
            }
            if s >= beta {
                // A mate proved by passing is not a mate.
                return Some(if is_mate_score(s) { beta } else { s });
            }
        }
        None
    }

    /// Is a quiet move this late, this deep, worth a search at all?
    #[inline(always)]
    fn judge_quiet(
        &self,
        pos: &Position,
        mv: Move,
        order: i32,
        index: i32,
        alpha: i32,
        node: &Node,
    ) -> Quiet {
        let p = &self.params;
        let depth = node.depth;
        if !node.endangered {
            let mut limit = p.lmp_base + depth * depth * p.lmp_mult / 100;
            if !node.improving {
                limit /= 2;
            }
            let late = depth <= p.lmp_depth && index >= limit;
            let futile = depth <= p.fut_depth
                && node.eval + p.fut_base + p.fut_mult * depth <= alpha
                && !is_mate_score(alpha);
            let disliked = depth <= p.hist_prune_depth && order < -p.hist_prune * depth;
            if late || futile || disliked {
                return Quiet::SkipRest;
            }
        }
        if depth <= p.see_depth && !see_ge(pos, mv, &self.values, -p.see_quiet * depth) {
            return Quiet::Skip;
        }
        Quiet::Search
    }

    /// Is the table move much better than every alternative? `Ok` carries the
    /// extension it earns, in 1/1024 ply, if the question was asked at all;
    /// `Err` a score to return at once.
    #[inline(always)]
    fn singularity(
        &mut self,
        pos: &mut Position,
        mv: Move,
        h: &Hit,
        beta: i32,
        node: &Node,
    ) -> Result<Option<i32>, i32> {
        let Node { depth, ply, .. } = *node;
        let reliable = h.depth >= depth - 3 && matches!(h.bound, Bound::Lower | Bound::Exact);
        if !reliable || is_mate_score(h.score) {
            return Ok(None);
        }
        let target = h.score - self.params.se_margin * depth / 16;
        self.frames[ply as usize].excluded = Some(mv);
        let s = self.search(pos, target - 1, target, (depth - 1) / 2, ply, node.cut_node);
        self.frames[ply as usize].excluded = None;
        if self.stopped {
            return Err(0);
        }
        if s < target {
            let double = !node.pv && s < target - self.params.se_double;
            return Ok(Some(if double { 2 * PLY } else { PLY }));
        }
        if target >= beta {
            // Several moves beat beta: this node will too.
            return Err(target);
        }
        Ok((h.score >= beta).then_some(-PLY))
    }

    /// How deep to look at a move that is not the first.
    #[inline(always)]
    fn reduced_depth(
        &self,
        new_depth: i32,
        index: i32,
        order: i32,
        quiet: bool,
        node: &Node,
    ) -> i32 {
        let p = &self.params;
        if node.depth < p.lmr_depth || index < p.lmr_index {
            return new_depth;
        }
        let mut r = self.reduction(node.depth, index);
        if quiet {
            r -= order.clamp(-32_768, 32_768) * PLY / p.lmr_history;
        } else {
            r -= p.lmr_capture;
        }
        if node.pv {
            r -= p.lmr_pv;
        }
        if node.cut_node {
            r += p.lmr_cut;
        }
        if !node.improving {
            r += p.lmr_improving;
        }
        (new_depth - r / PLY).clamp(1.min(new_depth), new_depth)
    }

    /// `mv` refuted the node: remember it, and mark down what was tried first.
    #[allow(clippy::too_many_arguments)]
    fn reward(
        &mut self,
        pos: &Position,
        side: Color,
        mv: Move,
        victim: Option<u8>,
        quiets: &[Move],
        captures: &[(Move, u8)],
        node: &Node,
    ) {
        let bonus = (self.params.hist_mult * node.depth).min(self.params.hist_max);
        let context = self.context(node.ply);
        match victim {
            None => {
                self.frames[node.ply as usize].killer = Some(mv);
                self.history
                    .update_quiet(side, piece_to(pos, mv), mv, context, bonus);
                for &q in quiets {
                    self.history
                        .update_quiet(side, piece_to(pos, q), q, context, -bonus);
                }
            }
            Some(v) => self.history.update_capture(piece_to(pos, mv), v, bonus),
        }
        for &(c, v) in captures {
            self.history.update_capture(piece_to(pos, c), v, -bonus);
        }
    }

    /// Learn how far off the static evaluation was, where the search result
    /// actually contradicts it.
    #[inline(always)]
    fn learn_correction(&mut self, pos: &Position, raw: i32, score: i32, bound: Bound, depth: i32) {
        let base = raw - raw * pos.halfmove_clock() as i32 / 220;
        let informative = match bound {
            Bound::Lower => score > base,
            Bound::Upper => score < base,
            _ => true,
        };
        if informative {
            self.history
                .update_correction(pos, (score - base).clamp(-400, 400), depth);
        }
    }

    #[inline(always)]
    fn make_null(&mut self, pos: &mut Position, ply: i32) {
        self.frames[ply as usize].played = None;
        if let Some(acc) = &mut self.accumulators {
            acc.push_null();
        }
        pos.make_null();
    }

    #[inline(always)]
    fn unmake_null(&mut self, pos: &mut Position) {
        pos.unmake_null();
        if let Some(acc) = &mut self.accumulators {
            acc.pop();
        }
    }

    // -- quiescence -------------------------------------------------------------

    /// Resolve captures so the evaluation is only trusted in quiet positions.
    fn quiesce(&mut self, pos: &mut Position, mut alpha: i32, beta: i32, ply: i32) -> i32 {
        if !self.visit(ply) {
            return 0;
        }
        let invader = match self.settled(pos, ply) {
            Ok(score) => return score,
            Err(invader) => invader,
        };
        if ply >= MAX_PLY as i32 - 2 {
            let raw = self.raw_eval(pos);
            return self.adjusted(pos, raw);
        }

        let pv = beta - alpha > 1;
        let key = pos.key();
        let hit = self.tt.probe(key, ply);
        if let Some(h) = &hit {
            if !pv && pos.halfmove_clock() < TABLE_CUTOFF_CLOCK && decides(h, alpha, beta) {
                return h.score;
            }
        }

        let floor = alpha;
        let mut raw = EVAL_NONE;
        let mut stand = -INF;
        let mut best = mated_in(ply + 2);
        if invader.is_none() {
            raw = self.stored_eval(pos, &hit);
            stand = self.adjusted(pos, raw);
            if let Some(h) = &hit {
                stand = sharpened(stand, h);
            }
            best = stand;
            if stand >= beta {
                if hit.is_none() {
                    self.tt.store(key, None, stand, raw, -1, Bound::Lower, ply);
                }
                return stand;
            }
            alpha = alpha.max(stand);
        }

        let Some(noisy) = captures(pos, invader) else {
            return mated_in(ply);
        };
        let mut picker = self.picker(pos, noisy, hit.as_ref().and_then(|h| h.mv), ply);
        let mut best_move = None;
        self.frames[ply as usize + 1].killer = None;
        self.frames[ply as usize + 1].excluded = None;
        while let Some((mv, order)) = picker.next() {
            if invader.is_none() {
                if order < 0 {
                    break; // losing captures, and everything after them
                }
                let victim = pos.piece_at(mv.to()).expect("noisy moves capture").rank() as usize;
                let hope = stand + self.values[victim] + self.params.delta_margin;
                if hope <= alpha && !is_mate_score(alpha) {
                    best = best.max(hope);
                    continue;
                }
            }
            self.make(pos, mv, ply);
            let score = -self.quiesce(pos, -beta, -alpha, ply + 1);
            self.unmake(pos);
            if self.stopped {
                return 0;
            }
            if score > best {
                best = score;
                if score > alpha {
                    best_move = Some(mv);
                    alpha = score;
                }
            }
            if alpha >= beta {
                break;
            }
        }
        let bound = bound_of(best, floor, beta);
        self.tt.store(key, best_move, best, raw, 0, bound, ply);
        best
    }
}

/// The moves worth looking at: all of them, or only the captures of an invader,
/// since everything else loses to its den entry. `None` if there is no legal
/// move at all.
#[inline(always)]
fn candidates(pos: &Position, invader: Option<Square>) -> Option<MoveList> {
    let mut all = MoveList::new();
    generate_into(pos, &mut all);
    if all.is_empty() {
        return None;
    }
    let Some(square) = invader else {
        return Some(all);
    };
    let mut replies = MoveList::new();
    for &m in all.as_slice() {
        if m.to() == square {
            replies.push(m);
        }
    }
    Some(replies)
}

/// The captures among [`candidates`].
#[inline(always)]
fn captures(pos: &Position, invader: Option<Square>) -> Option<MoveList> {
    let mut noisy = MoveList::new();
    for &m in candidates(pos, invader)?.as_slice() {
        if pos.piece_at(m.to()).is_some() {
            noisy.push(m);
        }
    }
    Some(noisy)
}

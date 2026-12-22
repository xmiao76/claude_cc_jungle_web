//! Iterative-deepening principal-variation search.
//!
//! **Nodes.** Every position the search steps into is counted once, the root
//! included, in [`Searcher::visit`]. Nothing else calls the evaluation, so the
//! count is honest against the Arena's rule that every visited position counts.
//!
//! **Terminal positions** follow `desktop-jungle-v2`: den, elimination,
//! immobilization, repetition, no-capture. A den entry is never played out: the
//! den tactics ([`crate::tactics`]) score it exactly, plies before it happens.
//! A side with no pieces has no moves either, so "no legal move is a loss"
//! covers elimination and immobilization alike.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use jungle_core::bitboard::enemy_den;
use jungle_core::generate_into;
use jungle_core::position::Position;
use jungle_core::types::{Move, MoveList};

use crate::clock::now_ms;
use crate::history::{piece_to, History};
use crate::nnue::{AccumulatorStack, Network};
use crate::params::Params;
use crate::score::*;
use crate::see::Values;
use crate::tt::TranspositionTable;

mod picker;
mod tree;

/// How often to look at the clock, in nodes.
const CLOCK_INTERVAL: u64 = 1024;
/// Reductions and extensions are computed in this fraction of a ply.
const PLY: i32 = 1024;
/// A no-capture draw is due at 100 plies; see `Position::is_fifty_move_draw`.
const TABLE_CUTOFF_CLOCK: u16 = 88;

#[derive(Clone, Debug, Default)]
pub struct Limits {
    pub depth: Option<i32>,
    /// A hard ceiling on visited positions, root and repeats included.
    pub nodes: Option<u64>,
    pub movetime: Option<Duration>,
    /// Keep deepening until `movetime` is spent, rather than declining to start
    /// an iteration that would probably not finish. The site's Hard level.
    pub full_movetime: bool,
    /// Restrict the root to these moves, tried in this order among equals: the
    /// Arena referee's legal list, shuffled by the match seed.
    pub root_moves: Option<Vec<Move>>,
    /// Added to the score of each of `root_moves`, in the same order: how the
    /// site's easier levels stray from the best move. Absent, play is honest.
    pub root_bias: Option<Vec<i32>>,
}

impl Limits {
    fn bias_of(&self, mv: Move) -> i32 {
        let (Some(moves), Some(bias)) = (&self.root_moves, &self.root_bias) else {
            return 0;
        };
        moves
            .iter()
            .zip(bias)
            .find(|(m, _)| **m == mv)
            .map_or(0, |(_, b)| *b)
    }

    pub fn depth(d: i32) -> Limits {
        Limits {
            depth: Some(d),
            ..Default::default()
        }
    }
    pub fn nodes(n: u64) -> Limits {
        Limits {
            nodes: Some(n),
            ..Default::default()
        }
    }
    pub fn movetime(ms: u64) -> Limits {
        Limits {
            movetime: Some(Duration::from_millis(ms)),
            ..Default::default()
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct SearchResult {
    pub best_move: Option<Move>,
    pub score: i32,
    /// The deepest iteration the move comes from.
    pub depth: i32,
    pub seldepth: usize,
    pub nodes: u64,
    pub elapsed: Duration,
}

/// Where static evaluations come from.
#[derive(Clone)]
pub enum Evaluator {
    Network(Arc<Network>),
    /// The hand-written evaluation the first training games were played with.
    #[cfg(feature = "hce")]
    Handcrafted,
}

/// What the search remembers about each ply of the current line.
#[derive(Clone, Copy)]
struct Frame {
    eval: i32,
    /// History key of the move made from this ply; `None` after a null move.
    played: Option<usize>,
    excluded: Option<Move>,
    killer: Option<Move>,
}

const EMPTY_FRAME: Frame = Frame {
    eval: EVAL_NONE,
    played: None,
    excluded: None,
    killer: None,
};

/// Whether the position on the board has stood there before.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Repeat {
    No,
    /// Once before, below the root: a draw by the search's own judgement.
    InSearch,
    /// Twice before: the game is over, whatever threatens.
    Third,
}

struct RootMove {
    mv: Move,
    /// Added to every score this move is given, unless it is a proven result.
    bias: i32,
    score: i32,
}

pub struct Searcher {
    tt: TranspositionTable,
    history: History,
    params: Params,
    values: Values,
    evaluator: Evaluator,
    accumulators: Option<AccumulatorStack>,
    /// `ln(i)` in 1/1024, for the reduction formula.
    logs: [i32; 128],
    frames: Vec<Frame>,
    nodes: u64,
    seldepth: usize,
    stopped: bool,
    stop_flag: Arc<AtomicBool>,
    start_ms: f64,
    deadline_ms: Option<f64>,
    node_limit: u64,
    root_depth: i32,
    /// Positions known before the root, for the repetition rule.
    root_history: usize,
}

impl Searcher {
    /// `log2_entries`: table size, `2^n` entries of 16 bytes.
    pub fn new(evaluator: Evaluator, params: Params, log2_entries: u32) -> Searcher {
        let mut logs = [0i32; 128];
        for (i, v) in logs.iter_mut().enumerate().skip(1) {
            // Fixed-point logarithm by integer squaring: no libm, so every
            // target reduces by exactly the same amount.
            *v = fixed_ln(i as u32);
        }
        let accumulators = match &evaluator {
            Evaluator::Network(net) => Some(AccumulatorStack::new(net, MAX_PLY + 8)),
            #[cfg(feature = "hce")]
            Evaluator::Handcrafted => None,
        };
        Searcher {
            tt: TranspositionTable::new(log2_entries),
            history: History::new(),
            values: params.piece_values(),
            params,
            evaluator,
            accumulators,
            logs,
            frames: vec![EMPTY_FRAME; MAX_PLY + 8],
            nodes: 0,
            seldepth: 0,
            stopped: false,
            stop_flag: Arc::new(AtomicBool::new(false)),
            start_ms: 0.0,
            deadline_ms: None,
            node_limit: u64::MAX,
            root_depth: 0,
            root_history: 0,
        }
    }

    /// A handle another thread can set to end the search promptly.
    pub fn stop_handle(&self) -> Arc<AtomicBool> {
        Arc::clone(&self.stop_flag)
    }

    pub fn params(&self) -> &Params {
        &self.params
    }

    /// Use a table of `2^log2_entries` entries from now on (and empty).
    pub fn resize(&mut self, log2_entries: u32) {
        if self.tt.log2_entries() != log2_entries {
            self.tt = TranspositionTable::new(log2_entries);
        }
    }

    /// Forget everything learned from earlier positions.
    pub fn reset(&mut self) {
        self.tt.clear();
        self.history.clear();
    }

    pub fn hashfull(&self) -> usize {
        self.tt.hashfull()
    }

    fn elapsed(&self) -> Duration {
        Duration::from_secs_f64(((now_ms() - self.start_ms) / 1000.0).max(0.0))
    }

    /// Count one visited position, or refuse it: false once the search is over.
    #[inline(always)]
    fn visit(&mut self, ply: i32) -> bool {
        if self.stopped || self.nodes >= self.node_limit {
            self.stopped = true;
            return false;
        }
        self.nodes += 1;
        self.seldepth = self.seldepth.max(ply as usize);
        if self.nodes % CLOCK_INTERVAL == 0 {
            let late = self.deadline_ms.is_some_and(|d| now_ms() >= d);
            if late || self.stop_flag.load(Ordering::Relaxed) {
                self.stopped = true;
                return false;
            }
        }
        true
    }

    // -- moving on the board and in the accumulators together ---------------

    #[inline(always)]
    fn make(&mut self, pos: &mut Position, mv: Move, ply: i32) {
        self.frames[ply as usize].played = Some(piece_to(pos, mv));
        if let Some(acc) = &mut self.accumulators {
            acc.push(pos, mv.from(), mv.to());
        }
        pos.make(mv);
    }

    #[inline(always)]
    fn unmake(&mut self, pos: &mut Position) {
        pos.unmake();
        if let Some(acc) = &mut self.accumulators {
            acc.pop();
        }
    }

    /// The evaluator's raw opinion, for the side to move.
    #[inline(always)]
    fn raw_eval(&mut self, pos: &Position) -> i32 {
        match &self.evaluator {
            Evaluator::Network(net) => {
                let acc = self
                    .accumulators
                    .as_mut()
                    .expect("networks come with accumulators");
                acc.evaluate(net, pos)
            }
            #[cfg(feature = "hce")]
            Evaluator::Handcrafted => jungle_eval::evaluate(pos, pos.side_to_move()),
        }
    }

    /// The raw evaluation, nudged by what the search has learned about this
    /// material and faded as the no-capture draw approaches.
    #[inline(always)]
    fn adjusted(&self, pos: &Position, raw: i32) -> i32 {
        let clock = pos.halfmove_clock() as i32;
        let v =
            raw - raw * clock / 220 + self.history.correction(pos) * self.params.corr_weight / 128;
        v.clamp(-crate::nnue::EVAL_LIMIT, crate::nnue::EVAL_LIMIT)
    }

    /// A draw, as the root side sees it: slightly bad under positive contempt.
    #[inline(always)]
    fn draw_score(&self, ply: i32) -> i32 {
        if ply & 1 == 0 {
            -self.params.contempt
        } else {
            self.params.contempt
        }
    }

    /// How often this position has stood before. A position repeated inside the
    /// search is scored as the draw it can be steered into; one from the game
    /// before the root must already have occurred twice.
    #[inline(always)]
    fn repeats(&self, pos: &Position) -> Repeat {
        let clock = pos.halfmove_clock() as usize;
        if clock < 4 {
            return Repeat::No;
        }
        let keys = pos.history();
        let n = keys.len();
        let oldest = n - clock.min(n);
        let key = pos.key();
        let mut verdict = Repeat::No;
        let mut seen = 0;
        // The same side is to move only every second ply, and no position can
        // recur sooner than four plies later.
        let mut i = n as isize - 4;
        while i >= oldest as isize {
            if keys[i as usize] == key {
                seen += 1;
                if seen == 2 {
                    return Repeat::Third;
                }
                if i as usize >= self.root_history {
                    verdict = Repeat::InSearch;
                }
            }
            i -= 2;
        }
        verdict
    }

    // -- iterative deepening --------------------------------------------------

    fn root_list(&self, pos: &Position, limits: &Limits) -> Vec<Move> {
        let mut generated = MoveList::new();
        generate_into(pos, &mut generated);
        match &limits.root_moves {
            None => generated.as_slice().to_vec(),
            Some(order) => {
                let mut out: Vec<Move> = Vec::with_capacity(order.len());
                for &m in order {
                    if generated.as_slice().contains(&m) && !out.contains(&m) {
                        out.push(m);
                    }
                }
                out
            }
        }
    }

    pub fn think(&mut self, pos: &mut Position, limits: &Limits) -> SearchResult {
        self.nodes = 0;
        self.seldepth = 0;
        self.stopped = false;
        self.stop_flag.store(false, Ordering::Relaxed);
        self.frames.fill(EMPTY_FRAME);
        self.root_history = pos.history_len();
        self.start_ms = now_ms();
        self.deadline_ms = limits
            .movetime
            .map(|d| self.start_ms + d.as_secs_f64() * 1000.0);
        self.node_limit = limits.nodes.unwrap_or(u64::MAX);
        self.tt.new_generation();
        if let (Evaluator::Network(net), Some(acc)) = (&self.evaluator, &mut self.accumulators) {
            acc.reset(net, pos);
        }

        let mut root: Vec<RootMove> = self
            .root_list(pos, limits)
            .into_iter()
            .map(|mv| RootMove {
                mv,
                bias: limits.bias_of(mv),
                score: -INF,
            })
            .collect();
        if root.is_empty() {
            return SearchResult {
                score: mated_in(0),
                elapsed: self.elapsed(),
                ..Default::default()
            };
        }
        if root.len() == 1 {
            // Nothing to decide.
            self.visit(0);
            return SearchResult {
                best_move: Some(root[0].mv),
                depth: 1,
                nodes: self.nodes,
                elapsed: self.elapsed(),
                ..Default::default()
            };
        }

        // Entering the den wins on the spot: never let a tiny budget run out
        // before the move is looked at.
        let den = enemy_den(pos.side_to_move().index());
        root.sort_by_key(|r| r.mv.to() != den);

        let max_depth = limits
            .depth
            .unwrap_or(MAX_PLY as i32 - 8)
            .clamp(1, MAX_PLY as i32 - 8);
        let mut best = root[0].mv;
        let mut score = 0;
        let mut completed = 0;
        let mut last_iteration_ms = 0.0f64;

        for depth in 1..=max_depth {
            if depth > 1 && !limits.full_movetime {
                if let Some(d) = self.deadline_ms {
                    if now_ms() + last_iteration_ms * 1.5 > d {
                        break;
                    }
                }
            }
            let started = now_ms();
            self.root_depth = depth;
            let found = self.aspiration(pos, &mut root, depth, (completed > 0).then_some(score));
            // An interrupted iteration still counts if it settled on a move: the
            // previous best is searched first, so a change means an improvement.
            if let Some((mv, s)) = found {
                best = mv;
                score = s;
                completed = depth;
            }
            if self.stopped {
                break;
            }
            last_iteration_ms = now_ms() - started;
            // A proven result shorter than the depth searched cannot change.
            if is_mate_score(score) && depth >= MATE - score.abs() {
                break;
            }
        }

        SearchResult {
            best_move: Some(best),
            score,
            depth: completed,
            seldepth: self.seldepth,
            nodes: self.nodes,
            elapsed: self.elapsed(),
        }
    }

    /// One depth with a window around the last score, widened on a miss.
    fn aspiration(
        &mut self,
        pos: &mut Position,
        root: &mut [RootMove],
        depth: i32,
        previous: Option<i32>,
    ) -> Option<(Move, i32)> {
        let mut delta = self.params.asp_delta;
        let (mut alpha, mut beta) = match previous {
            Some(p) if depth >= self.params.asp_min_depth && !is_mate_score(p) => {
                (p - delta, p + delta)
            }
            _ => (-INF, INF),
        };
        let mut found = None;
        loop {
            let r = self.search_root(pos, root, depth, alpha, beta);
            if r.is_some() {
                found = r;
            }
            if self.stopped {
                return found;
            }
            let score = root[0].score;
            if score <= alpha && alpha > -INF {
                beta = (alpha + beta) / 2;
                alpha = (score - delta).max(-INF);
            } else if score >= beta && beta < INF {
                beta = (score + delta).min(INF);
            } else {
                return Some((root[0].mv, score));
            }
            delta += delta;
            if delta > 800 {
                alpha = -INF;
                beta = INF;
            }
        }
    }

    /// Search every root move and sort them, best first. Returns the best move
    /// only if its score is real, i.e. above alpha.
    fn search_root(
        &mut self,
        pos: &mut Position,
        root: &mut [RootMove],
        depth: i32,
        mut alpha: i32,
        beta: i32,
    ) -> Option<(Move, i32)> {
        if !self.visit(0) {
            return None;
        }
        let den = enemy_den(pos.side_to_move().index());
        let floor = alpha;
        let mut best: Option<(Move, i32)> = None;
        let mut best_score = -INF;
        self.frames[0].eval = EVAL_NONE;

        let mut searched = 0;
        for (i, r) in root.iter_mut().enumerate() {
            let score = if r.mv.to() == den {
                mate_in(1)
            } else {
                self.search_root_move(pos, r, i as i32, depth, alpha, beta)
            };
            if self.stopped {
                break;
            }
            searched = i + 1;
            r.score = if i == 0 || score > alpha { score } else { -INF };
            if score > best_score {
                best_score = score;
                if score > floor {
                    best = Some((r.mv, score));
                }
            }
            alpha = alpha.max(score);
            if alpha >= beta {
                break;
            }
        }
        if self.stopped && searched < root.len() {
            // Leave the order for nobody: the search is over.
            return best;
        }
        for r in root[searched..].iter_mut() {
            r.score = -INF;
        }
        // Stable, so equal moves keep the caller's (seeded) order.
        root.sort_by(|a, b| b.score.cmp(&a.score));
        best
    }

    /// The score of one root move, the `index`th tried: the first in the full
    /// window, the rest only as far as it takes to show they are no better.
    fn search_root_move(
        &mut self,
        pos: &mut Position,
        r: &RootMove,
        index: i32,
        depth: i32,
        alpha: i32,
        beta: i32,
    ) -> i32 {
        let quiet = pos.piece_at(r.mv.to()).is_none();
        // The child is asked about the unbiased score.
        let (alpha, beta) = (alpha - r.bias, beta - r.bias);
        self.make(pos, r.mv, 0);
        let mut s;
        if index == 0 {
            s = -self.search(pos, -beta, -alpha, depth - 1, 1, false);
        } else {
            let mut d = depth - 1;
            if quiet && depth >= 3 && index >= 4 {
                d -= (self.reduction(depth, index) / PLY - 1).clamp(0, depth - 2);
            }
            s = -self.search(pos, -alpha - 1, -alpha, d, 1, true);
            if s > alpha && d < depth - 1 {
                s = -self.search(pos, -alpha - 1, -alpha, depth - 1, 1, true);
            }
            if s > alpha && s < beta {
                s = -self.search(pos, -beta, -alpha, depth - 1, 1, false);
            }
        }
        self.unmake(pos);
        if is_mate_score(s) {
            s
        } else {
            s + r.bias
        }
    }
}

/// `ln(n)` in 1/1024, by integer arithmetic only.
fn fixed_ln(n: u32) -> i32 {
    // log2 by repeated squaring of a 1.31 fixed-point mantissa.
    let exponent = 31 - n.leading_zeros();
    let mut mantissa = (n as u64) << (31 - exponent);
    let mut fraction = 0u64;
    for _ in 0..16 {
        mantissa = (mantissa * mantissa) >> 31;
        fraction <<= 1;
        if mantissa >= 1 << 32 {
            mantissa >>= 1;
            fraction |= 1;
        }
    }
    let log2_16 = ((exponent as u64) << 16) | fraction;
    // ln 2 = 0.693147..., as 45426 / 65536.
    ((log2_16 * 45_426) >> 22) as i32
}

#[cfg(test)]
mod tests;

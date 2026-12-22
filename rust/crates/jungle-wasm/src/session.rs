//! The single game session behind the site's browser bridge.
//!
//! Protocol v3 (the `desktop-jungle-v2` vocabulary). `engine-python/web_api.py`
//! implements the same shapes, and both are asserted -- here by
//! `tests/bridge.rs`, there by `tests/python/test_web_api.py`. Change both, or
//! neither.
//!
//! * Sides are `"red"` (the bottom player, den 59, moves first by default) and
//!   `"blue"` (the top player, den 3). Piece ids are signed: `+rank` red,
//!   `-rank` blue, `0` empty; `board[row][col]` with row 0 at the top.
//! * Results are `{side, reason}` with the brief's reasons: `den`,
//!   `elimination`, `immobilization`, and the two draws (`side: null`)
//!   `repetition` and `no-capture`. The position carries its own repetition
//!   keys (`make` records them, `unmake` drops them), so undo and replay
//!   restore the count exactly.
//! * `moves` is the history in the Arena's pair notation, `[[src, dst], ...]`
//!   with `square = row * 7 + col`.
//!
//! Deliberately host-agnostic: no `wasm_bindgen`, no JS types, everything in and
//! out as `String`, so `cargo test` covers the whole protocol on the host.

use jungle_core::movegen::generate;
use jungle_core::position::Position;
use jungle_core::types::{col_of, row_of, sq, Move, Piece, COLS, ROWS};
use jungle_engine::{Limits, Searcher};
use jungle_game::metadata::{metadata, Runtime};
use jungle_game::rng::SplitMix64;
use jungle_game::wire::{board_of, PlyMove, Snapshot};
use jungle_game::{brain, legal_moves, outcome, Level, Phase, Policy, Side};

use crate::json;

/// The AI's thinking time per move, in milliseconds, at every level: the
/// brief's one second (jungle_prompt.md, "AI thinking time").
///
/// The shell measures it from the moment it asks for the move and passes the
/// time that is left (`ai_move(Some(ms))`), so worker messaging is inside the
/// second; a larger value is capped here. Hard spends all of it
/// ([`Limits::full_movetime`]) unless the move is forced or a mate is proven.
/// Easy and Medium are depth-limited ([`Level::depth_limit`]), answer in
/// milliseconds, and meet this only as a ceiling.
pub const MOVE_TIME_LIMIT_MS: u64 = 1000;

/// How much worse than it is the easier levels think a move that repeats a
/// position, in evaluation units. They are company for a person, who would
/// rather lose or win than watch pieces step to and fro.
const REPEAT_DISLIKE: i32 = 300;

/// How eager the easier levels grow to advance: a step towards the enemy den
/// gains one unit for every this many plies since the last capture, a step back
/// loses it. Without it seven games in ten end undecided after a hundred quiet
/// plies; with it one in forty does (`rust/STRENGTH.md`).
const QUIET_PLIES_PER_UNIT: i32 = 2;

/// Transposition table per side: 2^21 entries of 16 bytes, 32 MiB each.
const TT_LOG2_ENTRIES: u32 = 21;

const ANIMAL_NAMES: [&str; 9] = [
    "", "Rat", "Cat", "Dog", "Wolf", "Leopard", "Tiger", "Lion", "Elephant",
];

/// What the Rust `Move` deliberately does not carry: the bridge reports
/// captures and renders a history line, so it journals them beside the
/// position.
#[derive(Clone, Copy)]
struct MoveRecord {
    mv: Move,
    /// Signed piece id of the victim, 0 for a quiet move.
    captured: i32,
    /// Signed piece id of the piece that moved.
    mover: i32,
}

pub struct Session {
    pos: Position,
    first_side: Side,
    difficulty: usize,
    /// Drawn afresh for each game, so the easier levels vary theirs.
    game_seed: u64,
    /// One searcher per side, long-lived: the table and history heuristics are
    /// worth carrying across the moves of one game.
    searchers: [Searcher; 2],
    /// The Arena policy, for the node-budget path only. Allocated on first use.
    policy: Option<Policy>,
    history: Vec<MoveRecord>,
}

impl Default for Session {
    fn default() -> Session {
        Session::new()
    }
}

impl Session {
    pub fn new() -> Session {
        Session {
            pos: Position::startpos(),
            first_side: Side::Red,
            difficulty: 1,
            game_seed: 0,
            searchers: [
                brain::searcher(TT_LOG2_ENTRIES),
                brain::searcher(TT_LOG2_ENTRIES),
            ],
            policy: None,
            history: Vec::new(),
        }
    }

    // -- the bridge entry points ---------------------------------------

    /// Identity and versions. The same strings the Arena entrant's `info()`
    /// reports, except `runtime`, which says what this build is (the page
    /// appends whether the engine runs in a worker or on the main thread).
    pub fn engine_info(&self) -> String {
        let m = metadata(Runtime::Site);
        let mut data = String::from("{");
        for (i, (key, value)) in [
            ("title", m.title.as_str()),
            ("gameVersion", &m.game_version),
            ("model", &m.model),
            ("codeAgent", &m.code_agent),
            ("modelPlatform", &m.model_platform),
            ("githubUrl", &m.github_url),
            ("engineVersion", &m.engine_version),
            ("runtime", &m.runtime),
            ("rulesId", &m.rules_id),
            ("rulesDigest", &m.rules_digest),
            ("backend", "rust-wasm"),
        ]
        .into_iter()
        .enumerate()
        {
            if i > 0 {
                data.push(',');
            }
            json::push_string(&mut data, key);
            data.push(':');
            json::push_string(&mut data, value);
        }
        data.push('}');
        json::ok(&data)
    }

    /// A new game: `difficulty` 0-2, `first_side` `"red"` or `"blue"`.
    /// Choosing who moves first changes only who moves first.
    pub fn new_game(&mut self, difficulty: i32, first_side: &str) -> String {
        if !(0..=2).contains(&difficulty) {
            return json::err(&format!("invalid difficulty: {difficulty}"));
        }
        let Some(first) = Side::parse(first_side) else {
            return json::err(&format!("invalid first side: {first_side}"));
        };
        self.difficulty = difficulty as usize;
        self.first_side = first;
        self.pos = Position::startpos_with(first.color());
        self.history.clear();
        self.game_seed = jungle_engine::clock::now_ms().to_bits();
        // A new game is an unrelated position: what the tables learned about the
        // last one is worth nothing here and its deep entries would hold slots.
        for s in self.searchers.iter_mut() {
            s.reset();
        }
        self.ok_state()
    }

    pub fn get_state(&self) -> String {
        self.ok_state()
    }

    /// Install a hand-built position from its 63-character board string, with
    /// `to_play` `"red"` or `"blue"`.
    ///
    /// Test and harness support, and deliberately **not** exported through
    /// `wasm_bindgen`: a "put any position on the board" entry point in a
    /// shipped game is a liability, not a feature.
    pub fn set_position(
        &mut self,
        board: &str,
        to_play: &str,
        halfmove: u16,
    ) -> Result<(), String> {
        let side = Side::parse(to_play).ok_or_else(|| format!("bad side {to_play}"))?;
        let mut pos = Position::from_board_string(board)?;
        pos.set_side_to_move(side.color());
        pos.set_halfmove_clock(halfmove);
        self.pos = pos;
        self.first_side = side;
        self.history.clear();
        Ok(())
    }

    /// Fix what the easier levels draw their whims from, so a test can repeat a
    /// game. Like [`Session::set_position`], not exported to the page.
    pub fn set_game_seed(&mut self, seed: u64) {
        self.game_seed = seed;
    }

    pub fn apply_move(&mut self, fc: i32, fr: i32, tc: i32, tr: i32) -> String {
        if self.winner_json().is_some() {
            return json::err("game is over");
        }
        let Some(mv) = self.find_legal(fc, fr, tc, tr) else {
            return json::err(&format!("illegal move: ({fc},{fr}) -> ({tc},{tr})"));
        };
        let mover = self.make_recorded(mv);
        self.ok_move(mv, mover, None)
    }

    /// Search and play a move for the side to move, on the clock: at most
    /// `time_budget_ms` (default and cap [`MOVE_TIME_LIMIT_MS`]).
    pub fn ai_move(&mut self, time_budget_ms: Option<u64>) -> String {
        if self.winner_json().is_some() {
            return json::err("game is over");
        }
        let side = Side::from_color(self.pos.side_to_move());
        let budget = time_budget_ms
            .unwrap_or(MOVE_TIME_LIMIT_MS)
            .min(MOVE_TIME_LIMIT_MS);
        let level = self.level();
        let limits = Limits {
            depth: level.depth_limit(),
            movetime: Some(core::time::Duration::from_millis(budget)),
            full_movetime: level == Level::Hard,
            ..self.whims(level)
        };

        // Search a copy. `think` needs `&mut Position` and the searcher needs
        // `&mut self`; both live in this struct, and the clone is a hundred bytes.
        let mut scratch = self.pos.clone();
        let index = match side {
            Side::Red => 0,
            Side::Blue => 1,
        };
        let result = self.searchers[index].think(&mut scratch, &limits);

        let Some(mv) = result.best_move else {
            return json::err("AI found no legal move");
        };
        // A move outside the legal list would corrupt the position rather than
        // merely lose the game, so it is checked at the boundary.
        if !self.legal_moves().contains(&mv) {
            return json::err("AI returned an illegal move");
        }
        let mover = self.make_recorded(mv);
        let search = format!(
            "{{\"depth\":{},\"seldepth\":{},\"nodes\":{},\"timeMs\":{},\"score\":{},\"mate\":{}}}",
            result.depth,
            result.seldepth,
            result.nodes,
            result.elapsed.as_millis(),
            result.score,
            match jungle_engine::mate_distance(result.score) {
                Some(n) => n.to_string(),
                None => "null".to_string(),
            },
        );
        self.ok_move(mv, mover, Some(&search))
    }

    /// The root moves in a random order, each with a random bonus as large as
    /// the level allows ([`Level::whim`]) and its [`Session::temper`]. Hard gets
    /// neither.
    ///
    /// The bonuses are drawn anew each ply, not once per position: an AI that
    /// strays the same way whenever a position returns goes round in circles.
    fn whims(&self, level: Level) -> Limits {
        let spread = level.whim();
        if spread == 0 {
            return Limits::default();
        }
        let ply = self.history.len() as u64;
        let mut rng = SplitMix64::new(self.game_seed ^ self.pos.key() ^ ply.rotate_right(16));
        let mut moves = self.legal_moves();
        rng.shuffle(&mut moves);
        let bias = moves
            .iter()
            .map(|&mv| (rng.next_u64() % (spread as u64 + 1)) as i32 + self.temper(mv))
            .collect();
        Limits {
            root_moves: Some(moves),
            root_bias: Some(bias),
            ..Default::default()
        }
    }

    /// What keeps an easier level's game moving: eagerness to advance as quiet
    /// plies pass ([`QUIET_PLIES_PER_UNIT`]), and [`REPEAT_DISLIKE`] of a move
    /// that brings back a position of this game.
    fn temper(&self, mv: Move) -> i32 {
        let up = row_of(mv.from()) as i32 - row_of(mv.to()) as i32;
        let forward = match Side::from_color(self.pos.side_to_move()) {
            Side::Red => up,
            Side::Blue => -up,
        };
        let eager = forward * self.pos.halfmove_clock() as i32 / QUIET_PLIES_PER_UNIT;
        let mut after = self.pos.clone();
        after.make(mv);
        if after.is_repetition() {
            eager - REPEAT_DISLIKE
        } else {
            eager
        }
    }

    /// Play the move the **Arena entrant** would choose: `jungle_game::Policy`
    /// on this game's snapshot, the referee-sorted legal list, a node budget
    /// and a seed. Deterministic and clock-free, so the end-to-end suite gets
    /// reproducible games and the cross-build tests can compare this build's
    /// decisions with the component's. Not used by the UI.
    pub fn ai_move_nodes(&mut self, node_budget: u32, seed: u32) -> String {
        if self.winner_json().is_some() {
            return json::err("game is over");
        }
        let snap = self.snapshot();
        let legal = legal_moves(&self.pos);
        let decision =
            self.policy
                .get_or_insert_with(Policy::new)
                .decide(&snap, &legal, node_budget, seed);
        let Some(choice) = legal.get(decision.index as usize) else {
            return json::err("AI returned an index outside the legal list");
        };
        let mv = choice.to_engine();
        let mover = self.make_recorded(mv);
        let search = format!(
            "{{\"index\":{},\"depth\":{},\"nodes\":{},\"searched\":{}}}",
            decision.index, decision.depth, decision.nodes, decision.searched
        );
        self.ok_move(mv, mover, Some(&search))
    }

    /// Take back moves until it is `human_side`'s turn again: the AI's reply
    /// and the human's move, or one ply when rolling back from a finished game.
    pub fn undo_for_human(&mut self, human_side: &str) -> String {
        if self.history.is_empty() {
            return json::err("nothing to undo");
        }
        let Some(human) = Side::parse(human_side) else {
            return json::err(&format!("invalid side: {human_side}"));
        };
        let human = human.color();

        if self.pos.side_to_move() == human && self.history.len() >= 2 {
            self.unmake_recorded();
            self.unmake_recorded();
        } else {
            self.unmake_recorded();
            if !self.history.is_empty() && self.pos.side_to_move() != human {
                self.unmake_recorded();
            }
        }
        self.ok_state()
    }

    /// Apply `[[fc, fr, tc, tr], ...]` from the current position. Used to
    /// restore a game into a fresh worker (undo while the AI is thinking) and
    /// by the tests.
    pub fn replay_moves(&mut self, moves_json: &str) -> String {
        let moves = match json::parse_move_array(moves_json) {
            Ok(m) => m,
            Err(e) => return json::err(&format!("bad moves payload: {e}")),
        };
        let mut applied = 0usize;
        for entry in moves {
            if self.winner_json().is_some() {
                break;
            }
            let [fc, fr, tc, tr] = entry;
            let Some(mv) = self.find_legal(fc, fr, tc, tr) else {
                return json::err(&format!(
                    "illegal move at ply {applied}: ({fc},{fr}) -> ({tc},{tr})"
                ));
            };
            self.make_recorded(mv);
            applied += 1;
        }
        let mut data = format!("{{\"applied\":{applied},\"state\":");
        self.push_state(&mut data);
        data.push('}');
        json::ok(&data)
    }

    // -- position plumbing ---------------------------------------------

    fn level(&self) -> Level {
        Level::from_index(self.difficulty as u32).unwrap_or(Level::Medium)
    }

    /// This game as an Arena snapshot.
    pub fn snapshot(&self) -> Snapshot {
        let result = outcome(&self.pos);
        Snapshot {
            rev: self.history.len() as u32,
            board: board_of(&self.pos),
            first_side: self.first_side,
            to_play: Side::from_color(self.pos.side_to_move()),
            history: self
                .history
                .iter()
                .map(|r| PlyMove::from_engine(r.mv))
                .collect(),
            no_capture_plies: self.pos.halfmove_clock() as u32,
            status: result.status,
            winner: result.winner,
            reason: result.reason.to_string(),
        }
    }

    fn legal_moves(&self) -> Vec<Move> {
        generate(&self.pos).as_slice().to_vec()
    }

    fn find_legal(&self, fc: i32, fr: i32, tc: i32, tr: i32) -> Option<Move> {
        if !in_bounds(fc, fr) || !in_bounds(tc, tr) {
            return None;
        }
        let from = sq(fc as usize, fr as usize);
        let to = sq(tc as usize, tr as usize);
        self.legal_moves()
            .into_iter()
            .find(|m| m.from() == from && m.to() == to)
    }

    /// Apply `mv` and journal what the protocol needs but `Move` does not hold.
    fn make_recorded(&mut self, mv: Move) -> i32 {
        let mover = signed_pid(self.pos.piece_at(mv.from()));
        let captured = signed_pid(self.pos.piece_at(mv.to()));
        self.pos.make(mv);
        self.history.push(MoveRecord {
            mv,
            captured,
            mover,
        });
        mover
    }

    fn unmake_recorded(&mut self) {
        self.pos.unmake();
        self.history.pop();
    }

    // -- serialisation -------------------------------------------------

    fn ok_state(&self) -> String {
        let mut data = String::from("{\"state\":");
        self.push_state(&mut data);
        data.push('}');
        json::ok(&data)
    }

    /// The `apply_move` / `ai_move` reply. `search` is present only for the AI.
    fn ok_move(&self, mv: Move, mover: i32, search: Option<&str>) -> String {
        let captured = self.history.last().map_or(0, |r| r.captured);
        let mut data = String::from("{\"move\":");
        push_move(&mut data, mv, captured);
        let _ = write_i32(&mut data, ",\"moverPid\":", mover);
        if let Some(s) = search {
            data.push_str(",\"search\":");
            data.push_str(s);
        }
        data.push_str(",\"state\":");
        self.push_state(&mut data);
        data.push('}');
        json::ok(&data)
    }

    /// `None` while the game continues; otherwise the `winner` object's body,
    /// in the `desktop-jungle-v2` order: den, elimination, immobilization,
    /// then the repetition and no-capture draws.
    fn winner_json(&self) -> Option<String> {
        let o = outcome(&self.pos);
        if o.status == Phase::Playing {
            return None;
        }
        Some(match o.winner {
            Some(side) => format!(
                "{{\"side\":\"{}\",\"reason\":\"{}\"}}",
                side.name(),
                o.reason
            ),
            None => format!("{{\"side\":null,\"reason\":\"{}\"}}", o.reason),
        })
    }

    fn push_state(&self, out: &mut String) {
        let winner = self.winner_json();

        out.push_str("{\"board\":[");
        for r in 0..ROWS {
            if r > 0 {
                out.push(',');
            }
            out.push('[');
            for c in 0..COLS {
                if c > 0 {
                    out.push(',');
                }
                let _ = write_i32(out, "", signed_pid(self.pos.piece_at(sq(c, r))));
            }
            out.push(']');
        }
        out.push(']');

        out.push_str(",\"turn\":");
        json::push_string(out, Side::from_color(self.pos.side_to_move()).name());
        out.push_str(",\"firstSide\":");
        json::push_string(out, self.first_side.name());
        let _ = write_i32(out, ",\"plyCount\":", self.history.len() as i32);
        let _ = write_i32(
            out,
            ",\"noCapturePlies\":",
            self.pos.halfmove_clock() as i32,
        );

        // An over game offers no moves: the UI reads an empty list as "nothing to
        // click", which is what keeps a finished board inert.
        out.push_str(",\"legalMoves\":[");
        if winner.is_none() {
            for (i, mv) in self.legal_moves().into_iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                push_move(out, mv, signed_pid(self.pos.piece_at(mv.to())));
            }
        }
        out.push(']');

        out.push_str(",\"history\":[");
        for (i, rec) in self.history.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            json::push_string(out, &format_move(rec, i + 1));
        }
        out.push(']');

        out.push_str(",\"moves\":[");
        for (i, rec) in self.history.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            let _ = write_i32(out, "[", rec.mv.from() as i32);
            let _ = write_i32(out, ",", rec.mv.to() as i32);
            out.push(']');
        }
        out.push(']');

        out.push_str(",\"lastMove\":");
        match self.history.last() {
            Some(rec) => push_move(out, rec.mv, rec.captured),
            None => out.push_str("null"),
        }

        out.push_str(",\"winner\":");
        match &winner {
            Some(w) => out.push_str(w),
            None => out.push_str("null"),
        }
        out.push_str(",\"terminal\":");
        out.push_str(if winner.is_some() { "true" } else { "false" });

        // Animals each side has *lost*, in capture order, for the side panel.
        out.push_str(",\"captured\":{\"red\":[");
        self.push_losses(out, true);
        out.push_str("],\"blue\":[");
        self.push_losses(out, false);
        out.push_str("]}}");
    }

    fn push_losses(&self, out: &mut String, red: bool) {
        let mut first = true;
        for rec in &self.history {
            if rec.captured == 0 || (rec.captured > 0) != red {
                continue;
            }
            if !first {
                out.push(',');
            }
            first = false;
            json::push_string(out, ANIMAL_NAMES[rec.captured.unsigned_abs() as usize]);
        }
    }
}

// -- free helpers -------------------------------------------------------

fn in_bounds(c: i32, r: i32) -> bool {
    (0..COLS as i32).contains(&c) && (0..ROWS as i32).contains(&r)
}

/// The protocol's piece encoding: `+rank` red, `-rank` blue, 0 empty.
fn signed_pid(piece: Option<Piece>) -> i32 {
    match piece {
        None => 0,
        Some(p) => {
            let rank = p.rank() as i32;
            match Side::from_color(p.color()) {
                Side::Red => rank,
                Side::Blue => -rank,
            }
        }
    }
}

fn write_i32(out: &mut String, prefix: &str, v: i32) -> core::fmt::Result {
    use core::fmt::Write;
    write!(out, "{prefix}{v}")
}

fn push_move(out: &mut String, mv: Move, captured: i32) {
    use core::fmt::Write;
    let _ = write!(
        out,
        "{{\"fc\":{},\"fr\":{},\"tc\":{},\"tr\":{},\"captured\":{}}}",
        col_of(mv.from()),
        row_of(mv.from()),
        col_of(mv.to()),
        row_of(mv.to()),
        captured
    );
}

/// `"12. R Lion A1->A2 xDog"`, the history-panel format (R red, B blue).
fn format_move(rec: &MoveRecord, number: usize) -> String {
    let side_tag = if rec.mover > 0 { 'R' } else { 'B' };
    let animal = ANIMAL_NAMES[rec.mover.unsigned_abs() as usize];
    let src = square_name(rec.mv.from());
    let dst = square_name(rec.mv.to());
    let mut s = format!("{number}. {side_tag} {animal} {src}->{dst}");
    if rec.captured != 0 {
        s.push_str(" x");
        s.push_str(ANIMAL_NAMES[rec.captured.unsigned_abs() as usize]);
    }
    s
}

/// `(3, 0) -> "D1"`.
fn square_name(s: jungle_core::types::Square) -> String {
    format!("{}{}", (b'A' + col_of(s) as u8) as char, row_of(s) + 1)
}

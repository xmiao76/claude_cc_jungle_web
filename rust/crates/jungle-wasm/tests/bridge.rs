//! The bridge protocol, asserted against the Rust implementation.
//!
//! A port of `tests/python/test_web_api.py`, test for test. That file is the
//! written-down contract the UI, the coordinate helpers and the Playwright suite
//! are all built on; reproducing its assertions here is what makes "the engine
//! changed but the protocol did not" a checked claim rather than a hope.
//!
//! Where a test's Python form asserted something Python-specific, the Rust form
//! says so at the point of divergence. There is exactly one such place.
//!
//! Protocol v3: sides are "red" (bottom, +ids) and "blue" (top, -ids); results
//! carry the desktop-jungle-v2 reasons.

use jungle_wasm::session::Session;
use serde_json::Value;

fn call(s: String) -> Value {
    serde_json::from_str(&s).expect("bridge replies must be valid JSON")
}

/// Every test starts from a clean Easy game, as the Python fixture did.
fn fresh() -> Session {
    let mut s = Session::new();
    s.new_game(0, "red");
    s
}

/// `pieces` is `[(col, row, is_red, rank)]`; everything else is empty. Red is
/// to move. (The board string is the engine's: uppercase is its Blue, which
/// plays red.)
fn custom_state(s: &mut Session, pieces: &[(usize, usize, bool, u8)]) {
    let mut board = vec![b'.'; 63];
    for &(col, row, is_red, rank) in pieces {
        let base = if is_red { b'A' } else { b'a' };
        board[row * 7 + col] = base + rank - 1;
    }
    let text = String::from_utf8(board).unwrap();
    s.set_position(&text, "red", 0)
        .expect("hand-built position must be valid");
}

fn state(v: &Value) -> &Value {
    &v["data"]["state"]
}

// ---------------------------------------------------------------------------
// new_game / get_state
// ---------------------------------------------------------------------------

#[test]
fn new_game_returns_starting_state() {
    let mut s = Session::new();
    let res = call(s.new_game(1, "red"));
    assert_eq!(res["ok"], true);
    let st = state(&res);

    let board = st["board"].as_array().unwrap();
    assert_eq!(board.len(), 9);
    assert!(board.iter().all(|row| row.as_array().unwrap().len() == 7));
    let pieces = board
        .iter()
        .flat_map(|row| row.as_array().unwrap())
        .filter(|pid| pid.as_i64() != Some(0))
        .count();
    assert_eq!(pieces, 16);

    assert_eq!(st["turn"], "red");
    assert_eq!(st["firstSide"], "red");
    assert_eq!(st["terminal"], false);
    assert_eq!(st["winner"], Value::Null);
    assert_eq!(st["plyCount"], 0);
    assert_eq!(st["noCapturePlies"], 0);
    assert_eq!(st["moves"], serde_json::json!([]));
    assert_eq!(st["legalMoves"].as_array().unwrap().len(), 24);
    assert_eq!(st["captured"]["red"].as_array().unwrap().len(), 0);
    assert_eq!(st["captured"]["blue"].as_array().unwrap().len(), 0);
    // desktop-jungle-v2 layout: red elephant on 42 = (0,6), blue lion on 0.
    assert_eq!(st["board"][6][0], 8);
    assert_eq!(st["board"][0][0], -7);
}

#[test]
fn blue_first_changes_only_who_moves_first() {
    let mut s = Session::new();
    let red = call(s.new_game(1, "red"))["data"]["state"].clone();
    let blue = call(s.new_game(1, "blue"))["data"]["state"].clone();
    assert_eq!(red["board"], blue["board"]);
    assert_eq!(blue["turn"], "blue");
    assert_eq!(blue["firstSide"], "blue");
    // Index 0 of the referee's sorted list for Blue first is 0 -> 1.
    assert_eq!(call(s.apply_move(0, 0, 1, 0))["ok"], true);
    assert_eq!(call(s.new_game(1, "black"))["ok"], false);
}

#[test]
fn new_game_rejects_bad_difficulty() {
    let mut s = Session::new();
    let res = call(s.new_game(5, "red"));
    assert_eq!(res["ok"], false);
    assert!(res["error"].as_str().unwrap().contains("difficulty"));
}

#[test]
fn get_state_matches_new_game() {
    let mut s = Session::new();
    let first = call(s.new_game(0, "red"))["data"]["state"].clone();
    let again = call(s.get_state())["data"]["state"].clone();
    assert_eq!(first, again);
}

#[test]
fn engine_info_reports_version_and_backend() {
    let s = Session::new();
    let res = call(s.engine_info());
    assert_eq!(res["ok"], true);
    assert!(!res["data"]["engineVersion"].as_str().unwrap().is_empty());
    // The Python bridge reported the interpreter version here. There is no
    // interpreter now, so the field names the engine behind the protocol.
    assert_eq!(res["data"]["backend"], "rust-wasm");
    // The identity the Arena entrant's info() reports, constant for constant.
    assert_eq!(res["data"]["title"], "Claude-Opus-5.5 · ClaudeCode");
    assert_eq!(res["data"]["model"], "Claude-Opus-5.5");
    assert_eq!(res["data"]["codeAgent"], "ClaudeCode");
    assert_eq!(res["data"]["modelPlatform"], "official");
    assert_eq!(res["data"]["rulesId"], "desktop-jungle-v2");
    assert_eq!(
        res["data"]["rulesDigest"],
        "a457bbc009e975a9eafe5ff1f8fa40ca2548f2a689b121c8c4ed99dd0f3fdc57"
    );
    assert_eq!(
        res["data"]["githubUrl"],
        "https://github.com/xmiao76/claude_cc_jungle_web"
    );
    for key in ["gameVersion", "model", "codeAgent", "runtime"] {
        assert!(!res["data"][key].as_str().unwrap().is_empty(), "{key}");
    }
}

// ---------------------------------------------------------------------------
// apply_move
// ---------------------------------------------------------------------------

#[test]
fn apply_legal_move_advances_turn() {
    let mut s = fresh();
    // Red Rat at (6,6) = square 48 stepping north to (6,5) is legal at once.
    let res = call(s.apply_move(6, 6, 6, 5));
    assert_eq!(res["ok"], true);
    let st = state(&res);
    assert_eq!(st["turn"], "blue");
    assert_eq!(st["noCapturePlies"], 1);
    assert_eq!(st["moves"], serde_json::json!([[48, 41]]));
    assert_eq!(st["plyCount"], 1);
    assert_eq!(
        st["lastMove"],
        serde_json::json!({"fc": 6, "fr": 6, "tc": 6, "tr": 5, "captured": 0})
    );
    assert_ne!(st["board"][5][6], 0);
    assert_eq!(st["board"][6][6], 0);
    assert_eq!(st["history"].as_array().unwrap().len(), 1);
    assert_eq!(st["history"][0], "1. R Rat G7->G6");
}

#[test]
fn apply_illegal_move_is_rejected_and_state_unchanged() {
    let mut s = fresh();
    let before = call(s.get_state())["data"]["state"].clone();
    let res = call(s.apply_move(0, 8, 3, 3));
    assert_eq!(res["ok"], false);
    assert!(res["error"].as_str().unwrap().contains("illegal"));
    let after = call(s.get_state())["data"]["state"].clone();
    assert_eq!(before, after);
}

#[test]
fn out_of_bounds_coordinates_are_rejected_not_panicked() {
    // Not in the Python suite: there, out-of-range indices raised inside the
    // engine. Here they would index a fixed-size table, so the boundary check
    // has to be explicit and is worth pinning.
    let mut s = fresh();
    for (fc, fr, tc, tr) in [(-1, 0, 0, 0), (0, 0, 99, 0), (0, -5, 0, 0), (7, 9, 0, 0)] {
        let res = call(s.apply_move(fc, fr, tc, tr));
        assert_eq!(
            res["ok"], false,
            "({fc},{fr})->({tc},{tr}) should be rejected"
        );
    }
}

// ---------------------------------------------------------------------------
// ai_move
// ---------------------------------------------------------------------------

#[test]
fn ai_move_plays_a_legal_move_and_flips_turn() {
    let mut s = fresh();
    let res = call(s.ai_move(None));
    assert_eq!(res["ok"], true);
    assert!(!res["data"]["move"].is_null());
    let st = state(&res);
    assert_eq!(st["turn"], "blue");
    assert_eq!(st["plyCount"], 1);
}

#[test]
fn ai_move_respects_an_explicit_budget() {
    let mut s = fresh();
    assert_eq!(call(s.ai_move(Some(200)))["ok"], true);
}

fn search_of(res: &Value) -> (u64, u64) {
    let search = &res["data"]["search"];
    (
        search["timeMs"].as_u64().unwrap(),
        search["depth"].as_u64().unwrap(),
    )
}

/// jungle_prompt.md, "AI thinking time": Hard thinks for the time it is given
/// -- the shell passes what is left of its one second -- and no longer.
#[test]
fn hard_spends_the_whole_budget_it_is_given() {
    let mut s = Session::new();
    s.new_game(2, "red");
    let res = call(s.ai_move(Some(300)));
    assert_eq!(res["ok"], true, "{res}");
    let (ms, depth) = search_of(&res);
    assert!(
        (290..=550).contains(&ms),
        "Hard answered after {ms} ms of 300"
    );
    assert!(depth >= 6, "Hard reached only depth {depth}");
}

#[test]
fn no_move_thinks_past_one_second() {
    for budget in [None, Some(5_000)] {
        let mut s = Session::new();
        s.new_game(2, "red");
        let res = call(s.ai_move(budget));
        let (ms, _) = search_of(&res);
        assert!(
            (990..=1_300).contains(&ms),
            "Hard with {budget:?} thought for {ms} ms, not one second"
        );
    }
}

#[test]
fn easy_and_medium_stay_depth_limited() {
    for (difficulty, depth) in [(0, 2), (1, 5)] {
        let mut s = Session::new();
        s.new_game(difficulty, "red");
        let res = call(s.ai_move(None));
        let (ms, reached) = search_of(&res);
        assert_eq!(reached, depth, "difficulty {difficulty}");
        assert!(ms < 1_000, "difficulty {difficulty} took {ms} ms");
    }
}

#[test]
fn ai_move_alternates_sides_and_stays_legal() {
    // The searchers are per-colour and long-lived; walking a few plies proves
    // both are wired and that neither corrupts the position it shares.
    let mut s = fresh();
    for ply in 0..12 {
        let res = call(s.ai_move(Some(50)));
        assert_eq!(res["ok"], true, "ply {ply}: {res}");
        assert_eq!(
            state(&res)["turn"],
            if ply % 2 == 0 { "blue" } else { "red" }
        );
    }
    assert_eq!(call(s.get_state())["data"]["state"]["plyCount"], 12);
}

// ---------------------------------------------------------------------------
// undo
// ---------------------------------------------------------------------------

#[test]
fn undo_pops_human_and_ai_plies() {
    let mut s = fresh();
    s.apply_move(6, 6, 6, 5); // human (Red)
    s.ai_move(Some(100)); // AI (Blue)
    let res = call(s.undo_for_human("red"));
    assert_eq!(res["ok"], true);
    let st = state(&res);
    assert_eq!(st["plyCount"], 0);
    assert_eq!(st["turn"], "red");
}

#[test]
fn undo_for_a_human_playing_blue_second() {
    let mut s = fresh();
    s.ai_move(Some(50)); // AI (Red) opens
    s.apply_move(0, 0, 1, 0); // human (Blue)
    s.ai_move(Some(50)); // AI (Red)
    let res = call(s.undo_for_human("blue"));
    let st = state(&res);
    assert_eq!(st["plyCount"], 1);
    assert_eq!(st["turn"], "blue");
    assert_eq!(call(s.undo_for_human("purple"))["ok"], false);
}

#[test]
fn undo_with_no_history_errors() {
    let mut s = fresh();
    assert_eq!(call(s.undo_for_human("red"))["ok"], false);
}

// ---------------------------------------------------------------------------
// terminal positions
// ---------------------------------------------------------------------------

#[test]
fn den_entry_wins_the_game() {
    let mut s = fresh();
    custom_state(
        &mut s,
        &[(3, 1, true, 7), (0, 5, false, 1), (6, 5, false, 2)],
    );
    let res = call(s.apply_move(3, 1, 3, 0)); // into Blue's den (square 3)
    assert_eq!(res["ok"], true);
    let st = state(&res);
    assert_eq!(st["terminal"], true);
    assert_eq!(
        st["winner"],
        serde_json::json!({"side": "red", "reason": "den"})
    );
    assert_eq!(st["legalMoves"].as_array().unwrap().len(), 0);
}

#[test]
fn capturing_the_last_piece_wins_by_elimination() {
    let mut s = fresh();
    custom_state(&mut s, &[(2, 2, true, 7), (2, 1, false, 2)]);
    let res = call(s.apply_move(2, 2, 2, 1));
    assert_eq!(res["ok"], true);
    let st = state(&res);
    assert_eq!(
        st["winner"],
        serde_json::json!({"side": "red", "reason": "elimination"})
    );
    assert_eq!(st["captured"]["blue"], serde_json::json!(["Cat"]));
    assert_eq!(st["history"][0], "1. R Lion C3->C2 xCat");
    assert_eq!(st["noCapturePlies"], 0);
}

#[test]
fn moves_are_rejected_after_game_over() {
    let mut s = fresh();
    custom_state(&mut s, &[(3, 1, true, 7), (0, 5, false, 1)]);
    s.apply_move(3, 1, 3, 0);
    let res = call(s.apply_move(0, 5, 0, 4));
    assert_eq!(res["ok"], false);
    assert!(res["error"].as_str().unwrap().contains("over"));
    assert_eq!(call(s.ai_move(None))["ok"], false);
}

// ---------------------------------------------------------------------------
// replay (E2E support)
// ---------------------------------------------------------------------------

#[test]
fn replay_applies_a_move_sequence() {
    let mut s = fresh();
    let res = call(s.replay_moves("[[6,6,6,5],[0,2,0,3]]"));
    assert_eq!(res["ok"], true);
    assert_eq!(res["data"]["applied"], 2);
    assert_eq!(res["data"]["state"]["plyCount"], 2);
}

#[test]
fn replay_rejects_an_illegal_sequence() {
    let mut s = fresh();
    let res = call(s.replay_moves("[[6,6,6,5],[6,6,6,5]]"));
    assert_eq!(res["ok"], false);
    assert!(res["error"].as_str().unwrap().contains("ply 1"));
}

#[test]
fn replay_rejects_a_malformed_payload() {
    let mut s = fresh();
    assert_eq!(call(s.replay_moves("not json"))["ok"], false);
}

// ---------------------------------------------------------------------------
// desktop-jungle-v2 results and the Arena policy path
// ---------------------------------------------------------------------------

#[test]
fn immobilization_outranks_the_no_capture_draw() {
    // Brief adjudication row 3: R.dog@2, R.cat@7, B.rat@0; 2 -> 1 at 99 quiet.
    let mut s = fresh();
    let mut board = vec![b'.'; 63];
    board[2] = b'C'; // red dog
    board[7] = b'B'; // red cat
    board[0] = b'a'; // blue rat
    s.set_position(std::str::from_utf8(&board).unwrap(), "red", 99)
        .unwrap();
    let st = state(&call(s.apply_move(2, 0, 1, 0))).clone();
    assert_eq!(st["noCapturePlies"], 100);
    assert_eq!(
        st["winner"],
        serde_json::json!({"side": "red", "reason": "immobilization"})
    );
}

#[test]
fn the_hundredth_quiet_ply_draws() {
    let mut s = fresh();
    let mut board = vec![b'.'; 63];
    board[42] = b'B'; // red cat
    board[6] = b'c'; // blue dog
    s.set_position(std::str::from_utf8(&board).unwrap(), "red", 99)
        .unwrap();
    let st = state(&call(s.apply_move(0, 6, 1, 6))).clone();
    assert_eq!(
        st["winner"],
        serde_json::json!({"side": null, "reason": "no-capture"})
    );
    assert_eq!(st["terminal"], true);
}

#[test]
fn the_third_occurrence_draws_and_undo_steps_back_out() {
    // The brief's repetition rows: red cat 42, blue dog 6, red to move, 92
    // quiet plies before. The eighth ply repeats the start a third time, which
    // is checked before the hundredth quiet ply it also reaches.
    let mut s = fresh();
    let mut board = vec![b'.'; 63];
    board[42] = b'B'; // red cat
    board[6] = b'c'; // blue dog
    s.set_position(std::str::from_utf8(&board).unwrap(), "red", 92)
        .unwrap();
    // 42->43, 6->5, 43->42, 5->6, twice over, as (col, row) pairs.
    let shuffle = [(0, 6, 1, 6), (6, 0, 5, 0), (1, 6, 0, 6), (5, 0, 6, 0)];
    let plies: Vec<_> = shuffle.iter().chain(shuffle.iter()).collect();
    for (i, &&(fc, fr, tc, tr)) in plies.iter().enumerate() {
        let st = state(&call(s.apply_move(fc, fr, tc, tr))).clone();
        if i < 7 {
            assert_eq!(st["winner"], Value::Null, "ply {i}");
        } else {
            assert_eq!(
                st["winner"],
                serde_json::json!({"side": null, "reason": "repetition"})
            );
            assert_eq!(st["noCapturePlies"], 100);
            assert_eq!(st["terminal"], true);
            assert_eq!(st["legalMoves"], serde_json::json!([]));
        }
    }
    assert_eq!(
        call(s.apply_move(0, 6, 1, 6))["ok"],
        false,
        "drawn is final"
    );

    // Red (the human) is to move in the drawn position: undo takes back the
    // last two plies, and the position's repetition keys go with them.
    let st = state(&call(s.undo_for_human("red"))).clone();
    assert_eq!(st["plyCount"], 6);
    assert_eq!(st["winner"], Value::Null);
    assert_eq!(st["turn"], "red");
    // Playing the same two plies again draws again: the keys came back.
    assert_eq!(
        state(&call(s.apply_move(1, 6, 0, 6)))["winner"],
        Value::Null
    );
    assert_eq!(
        state(&call(s.apply_move(5, 0, 6, 0)))["winner"],
        serde_json::json!({"side": null, "reason": "repetition"})
    );
}

#[test]
fn the_node_budget_path_is_the_arena_policy() {
    use jungle_game::{legal_moves, Policy};
    let mut s = Session::new();
    s.new_game(1, "red");
    for _ in 0..6 {
        let snap = s.snapshot();
        let legal = legal_moves(&snap.position().unwrap());
        let want = Policy::new().choose(&snap, &legal, 5_000, 42);
        let res = call(s.ai_move_nodes(5_000, 42));
        assert_eq!(res["ok"], true);
        assert_eq!(res["data"]["search"]["index"], want);
        let m = &res["data"]["move"];
        let pair = [
            m["fr"].as_u64().unwrap() * 7 + m["fc"].as_u64().unwrap(),
            m["tr"].as_u64().unwrap() * 7 + m["tc"].as_u64().unwrap(),
        ];
        assert_eq!(
            pair,
            [
                legal[want as usize].src as u64,
                legal[want as usize].dst as u64
            ]
        );
    }
}

/// Games of a level against itself that somebody wins, out of `games`.
fn won_games(difficulty: i32, games: u64) -> usize {
    (0..games)
        .filter(|&seed| {
            let mut s = Session::new();
            s.new_game(difficulty, "red");
            s.set_game_seed(seed);
            loop {
                let reply = s.ai_move(None);
                assert!(reply.contains("\"ok\":true"), "{reply}");
                if reply.contains("\"terminal\":true") {
                    return reply.contains("\"side\":\"");
                }
            }
        })
        .count()
}

#[test]
fn easier_levels_play_games_somebody_wins() {
    // Shuffling to and fro until the third repetition is no game to watch.
    let (easy, medium) = (won_games(0, 20), won_games(1, 20));
    assert!(
        easy >= 16 && medium >= 16,
        "won: easy {easy}/20, medium {medium}/20"
    );
}

/// Medium's points (two for a win, one for a draw) in `games` against Easy,
/// changing colours every game.
fn medium_points_against_easy(games: u64) -> u32 {
    let mut points = 0;
    for seed in 0..games {
        let medium_side = if seed % 2 == 0 { "red" } else { "blue" };
        let mut players = [Session::new(), Session::new()]; // Red, Blue
        for (player, side) in players.iter_mut().zip(["red", "blue"]) {
            player.new_game(i32::from(side == medium_side), "red");
            player.set_game_seed(seed);
        }
        for ply in 0.. {
            let reply: Value = serde_json::from_str(&players[ply % 2].ai_move(None)).unwrap();
            let state = &reply["data"]["state"];
            if state["terminal"] == true {
                points += match state["winner"]["side"].as_str() {
                    Some(side) => 2 * u32::from(side == medium_side),
                    None => 1,
                };
                break;
            }
            let mv = &reply["data"]["move"];
            let at = |key: &str| mv[key].as_i64().unwrap() as i32;
            let echoed = players[1 - ply % 2].apply_move(at("fc"), at("fr"), at("tc"), at("tr"));
            assert!(echoed.contains("\"ok\":true"), "{echoed}");
        }
    }
    points
}

#[test]
fn medium_is_stronger_than_easy() {
    let points = medium_points_against_easy(20);
    println!("medium scored {points} of 40 against easy");
    assert!(points >= 28, "medium scored only {points} of 40");
}
